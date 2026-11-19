"""
REST endpoints de los chats de Soporte (tickets).

POST   /tickets              : crea un chat de Soporte con su primer mensaje (texto y/o imagen), multipart
GET    /tickets              : listado (?mine=true: solo los creados por el usuario)
GET    /tickets/assignees    : solo admin, a quien se puede asignar un ticket (/assign)
GET    /tickets/{ticket_id}  : get individual con IDOR
PATCH  /tickets/{ticket_id}  : staff cambia status / asigna (agent_id). No desasigna. Asignar aplica las reglas de /assign.
                               Errores de agent_id, en orden: FORBIDDEN 403, NOT_FOUND 404, USER_NOT_FOUND 404,
                               TARGET_BANNED 403, IS_TICKET_OWNER 409, TICKET_FINAL 409, ALREADY_ASSIGNED 409.
                               Con status y agent_id juntos se validan ambos antes de escribir (sin escritura parcial).
DELETE /tickets/{ticket_id}/agent : admin o el agente asignado quitan al agente (agent_id = NULL).
                               Errores: FORBIDDEN 403, NOT_FOUND 404, NOT_ASSIGNED 409, TICKET_FINAL 409.
DELETE /tickets/{ticket_id}  : solo admin, retorna 204

Cada chat es un ticket con su sala ticket:{id}. El dueno nunca cambia el estado:
lo hace el staff (agent/admin). pending/open son automaticos (ver core/tickets.py).
Las reglas y el orden de los codigos de error son los de la maquina de estados del ticket
(core/machines/ticket_machine.py): aqui solo se cargan los hechos, se consulta la maquina y se traduce el codigo
a HTTP (TICKET_DENIAL_STATUS).
Al hacer PATCH exitoso, emite ticket:updated via Socket.IO.
"""
import logging
from dataclasses import replace
from typing import Optional, List
from uuid import uuid4

import aiosqlite
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel

from app.config import settings
from app.core.chat_images import ImageProblem, insert_image_message, remove_saved_image, save_chat_image
from app.core.guards import get_scoped_project
from app.core.errors import error_response
from app.core.ids import new_message_id
from app.core.machines.engine import Denied
from app.core.machines.facts import context_from_ticket, load_create_context, load_target_by_id
from app.core.machines.ticket_machine import NEW, TICKET_MACHINE
from app.core.tickets import (
    TICKET_SELECT,
    add_status_marker,
    count_active_chats,
    emit_ticket_updated,
    fetch_ticket,
    list_assignees,
    unassign_ticket,
    ticket_to_dict,
    update_ticket_fields,
)
from app.database import get_db

logger = logging.getLogger("suportum")

router = APIRouter()

TITLE_MAX_LENGTH = 100
FIRST_MESSAGE_MAX_LENGTH = 4000

# Codigo de rechazo de la maquina del ticket a estado HTTP. INVALID_STATUS se informa como VALIDATION_ERROR (400).
TICKET_DENIAL_STATUS = {
    "USER_BANNED": 403,
    "SUPPORT_LIMIT_REACHED": 409,
    "FORBIDDEN": 403,
    "NOT_FOUND": 404,
    "USER_NOT_FOUND": 404,
    "INVALID_STATUS": 400,
    # Asignar por PATCH (mismas reglas que /assign): bloqueado y dueno 409 como conflicto de estado, igual que
    # TICKET_FINAL y ALREADY_ASSIGNED. Un destino bloqueado se informa como 403 (como USER_BANNED).
    "TARGET_BANNED": 403,
    "IS_TICKET_OWNER": 409,
    "TICKET_FINAL": 409,
    "ALREADY_ASSIGNED": 409,
}


def _denial_response(code: str):
    """Respuesta de error para un Denied de la maquina del ticket."""
    if code == "INVALID_STATUS":
        return error_response("VALIDATION_ERROR", 400)
    return error_response(code, TICKET_DENIAL_STATUS.get(code, 400))


# ---------------------------------------------------------------------------
# Modelos de request
# ---------------------------------------------------------------------------

class PatchTicketRequest(BaseModel):
    status: Optional[str] = None
    agent_id: Optional[str] = None


# ---------------------------------------------------------------------------
# POST /tickets
# ---------------------------------------------------------------------------

@router.post("", status_code=201)
async def create_ticket(
    title: str = Form(...),
    first_message: str = Form(""),
    file: Optional[UploadFile] = File(None),
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """
    Crea el chat con su primer mensaje: texto, imagen, o imagen con texto (como en cualquier
    chat). Todo en un mismo commit: nunca queda un chat vacio.
    """
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]

    # Crear un chat es enviar su primer mensaje: un usuario bloqueado (/ban) tampoco puede.
    create_ctx = await load_create_context(db, project_id, user_id, scoped["role"], with_limit=False)
    precheck = TICKET_MACHINE.fire(NEW, "precheck_create", create_ctx)
    if isinstance(precheck, Denied):
        return _denial_response(precheck.code)

    title = title.strip()
    first_message = first_message.strip()
    has_image = file is not None and bool(file.filename)

    if not title or len(title) > TITLE_MAX_LENGTH:
        return error_response("VALIDATION_ERROR", 400)
    if len(first_message) > FIRST_MESSAGE_MAX_LENGTH:
        return error_response("MESSAGE_TOO_LONG", 400)
    # El primer mensaje necesita texto o imagen
    if not first_message and not has_image:
        return error_response("VALIDATION_ERROR", 400)

    create_ctx = replace(create_ctx, active_chats=await count_active_chats(db, project_id, user_id))
    created = TICKET_MACHINE.fire(NEW, "create", create_ctx)
    if isinstance(created, Denied):
        return _denial_response(created.code)
    initial_status = created.target

    ticket_id = str(uuid4())
    room_id = "ticket:" + ticket_id

    saved = None
    if has_image and file is not None:
        result = await save_chat_image(file, project_id, room_id)
        if isinstance(result, ImageProblem):
            return error_response(result.code, result.status)
        saved = result

    try:
        await db.execute(
            "INSERT INTO tickets (id, project_id, title, status, client_id)"
            " VALUES (?, ?, ?, ?, ?)",
            (ticket_id, project_id, title, initial_status, user_id),
        )
        if saved is not None:
            content_type = "text+image" if first_message else "image"
            await insert_image_message(db, project_id, room_id, user_id, first_message, content_type, saved)
        else:
            await db.execute(
                "INSERT INTO messages (id, project_id, room_id, sender_id, content, content_type)"
                " VALUES (?, ?, ?, ?, ?, 'text')",
                (new_message_id(), project_id, room_id, user_id, first_message),
            )
        await db.commit()
    except Exception:
        logger.exception("Error al crear el chat de Soporte %s", ticket_id)
        await db.rollback()
        if saved is not None:
            remove_saved_image(saved)
        return error_response("DB_ERROR", 500)

    ticket = await fetch_ticket(db, project_id, ticket_id)
    if ticket is None:
        return error_response("INTERNAL_ERROR", 500)

    await emit_ticket_updated(db, project_id, ticket)
    return {"ticket": ticket}


# ---------------------------------------------------------------------------
# GET /tickets
# ---------------------------------------------------------------------------

@router.get("")
async def list_tickets(
    mine: bool = False,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    role: str = scoped["role"]

    if mine or role not in ("admin", "agent"):
        # Solo los chats creados por el usuario (app Soporte, y siempre para clientes)
        query = TICKET_SELECT + " WHERE t.project_id = ? AND t.client_id = ? ORDER BY last_message_at DESC, t.created_at DESC"
        params: tuple = (project_id, user_id)
    elif role == "admin":
        query = TICKET_SELECT + " WHERE t.project_id = ? ORDER BY last_message_at DESC, t.created_at DESC"
        params = (project_id,)
    else:
        # Agente: los asignados a el y los sin asignar
        query = (
            TICKET_SELECT
            + " WHERE t.project_id = ? AND (t.agent_id = ? OR t.agent_id IS NULL)"
            + " ORDER BY last_message_at DESC, t.created_at DESC"
        )
        params = (project_id, user_id)

    async with db.execute(query, params) as cursor:
        rows = await cursor.fetchall()

    tickets: List[dict] = [ticket_to_dict(row) for row in rows]
    active = await count_active_chats(db, project_id, user_id)
    return {
        "tickets": tickets,
        "limits": {"active": active, "max_active": settings.SUPPORT_MAX_ACTIVE_CHATS},
    }


# ---------------------------------------------------------------------------
# GET /tickets/assignees (declarado antes de /{ticket_id} para que no lo capture)
# ---------------------------------------------------------------------------

@router.get("/assignees")
async def get_assignees(
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """Admins y agentes a quienes se puede asignar un ticket. Solo admin."""
    if scoped["role"] != "admin":
        return error_response("FORBIDDEN", 403)
    return {"assignees": await list_assignees(db, scoped["project"]["id"])}


# ---------------------------------------------------------------------------
# GET /tickets/{ticket_id}
# ---------------------------------------------------------------------------

@router.get("/{ticket_id}")
async def get_ticket(
    ticket_id: str,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    role: str = scoped["role"]

    ticket = await fetch_ticket(db, project_id, ticket_id)

    # Misma regla de acceso que la sala: el dueno o el staff. 404 (no 403) para no
    # revelar la existencia de chats ajenos (IDOR).
    if ticket is None or (role not in ("admin", "agent") and ticket["client_id"] != user_id):
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    if role == "agent" and ticket["client_id"] != user_id and ticket["agent_id"] not in (None, user_id):
        raise HTTPException(status_code=404, detail="NOT_FOUND")

    return {"ticket": ticket}


# ---------------------------------------------------------------------------
# PATCH /tickets/{ticket_id}
# ---------------------------------------------------------------------------

@router.patch("/{ticket_id}")
async def patch_ticket(
    ticket_id: str,
    body: PatchTicketRequest,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    role: str = scoped["role"]

    current = await fetch_ticket(db, project_id, ticket_id)
    ctx = context_from_ticket(current, user_id, role)

    # El dueno no cambia el estado de su chat (lo gestiona el staff) y un agente no ve el ticket de otro:
    # evento `manage` (FORBIDDEN, NOT_FOUND).
    access = TICKET_MACHINE.fire(ctx.state, "manage", ctx)
    if isinstance(access, Denied) or current is None:
        return _denial_response(access.code if isinstance(access, Denied) else "NOT_FOUND")

    new_status = body.status
    new_agent_id = body.agent_id

    if new_status is None and new_agent_id is None:
        return error_response("VALIDATION_ERROR", 400)

    if new_status is not None:
        status_decision = TICKET_MACHINE.fire(ctx.state, "set_status", ctx, {"status": new_status})
        if isinstance(status_decision, Denied):
            return _denial_response(status_decision.code)

    if new_agent_id is not None:
        # Un agente solo se asigna a si mismo, el destino debe ser staff activo del proyecto y valen las reglas de
        # /assign (bloqueado, dueno, ticket final, ya asignado). Se valida todo antes de escribir.
        assign_ctx = replace(ctx, target=await load_target_by_id(db, project_id, new_agent_id))
        assign_decision = TICKET_MACHINE.fire(ctx.state, "staff_assign", assign_ctx, {"agent_id": new_agent_id})
        if isinstance(assign_decision, Denied):
            return _denial_response(assign_decision.code)

    ticket = await update_ticket_fields(db, project_id, ticket_id, new_status, new_agent_id)
    if ticket is None:
        return error_response("INTERNAL_ERROR", 500)

    if new_status is not None and new_status != current["status"]:
        await add_status_marker(db, project_id, ticket_id, new_status, user_id)
    await emit_ticket_updated(db, project_id, ticket)
    return {"ticket": ticket}


# ---------------------------------------------------------------------------
# DELETE /tickets/{ticket_id}/agent (dos segmentos: no choca con DELETE /{ticket_id})
# ---------------------------------------------------------------------------

UNASSIGN_STATUS = {"FORBIDDEN": 403, "NOT_FOUND": 404, "NOT_ASSIGNED": 409, "TICKET_FINAL": 409,
                   "TICKET_CHANGED": 409}


@router.delete("/{ticket_id}/agent")
async def unassign_ticket_agent(
    ticket_id: str,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """Desasigna el ticket. Las reglas viven en core.tickets.unassign_ticket; aqui solo se traduce a HTTP."""
    outcome = await unassign_ticket(db, scoped["project"]["id"], ticket_id, scoped["user_id"], scoped["role"])
    if not outcome.ok:
        return error_response(outcome.code, UNASSIGN_STATUS.get(outcome.code, 400))
    return {"ticket": outcome.ticket}


# ---------------------------------------------------------------------------
# DELETE /tickets/{ticket_id}
# ---------------------------------------------------------------------------

@router.delete("/{ticket_id}", status_code=204)
async def delete_ticket(
    ticket_id: str,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> Response:
    role: str = scoped["role"]

    if role != "admin":
        raise HTTPException(status_code=403, detail="FORBIDDEN")

    project_id: str = scoped["project"]["id"]

    async with db.execute(
        "SELECT id FROM tickets WHERE id = ? AND project_id = ?",
        (ticket_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")

    await db.execute(
        "DELETE FROM tickets WHERE id = ? AND project_id = ?",
        (ticket_id, project_id),
    )
    await db.commit()

    return Response(status_code=204)
