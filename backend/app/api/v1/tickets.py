"""
REST endpoints de los chats de Soporte (tickets).

POST   /tickets              : crea un chat de Soporte con su primer mensaje (texto y/o imagen), multipart
GET    /tickets              : listado (?mine=true: solo los creados por el usuario)
GET    /tickets/{ticket_id}  : get individual con IDOR
PATCH  /tickets/{ticket_id}  : staff cambia status / se asigna (agent_id)
DELETE /tickets/{ticket_id}  : solo admin, retorna 204

Cada chat es un ticket con su sala ticket:{id}. El dueno nunca cambia el estado:
lo hace el staff (agent/admin). pending/open son automaticos (ver core/tickets.py).
Al hacer PATCH exitoso, emite ticket:updated via Socket.IO.
"""
import logging
from typing import Optional, List
from uuid import uuid4

import aiosqlite
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel

from app.config import settings
from app.core.bans import active_ban
from app.core.chat_images import ImageProblem, insert_image_message, remove_saved_image, save_chat_image
from app.core.guards import get_scoped_project
from app.core.errors import error_response
from app.core.ids import new_message_id
from app.core.tickets import (
    STAFF_SETTABLE_STATUSES,
    TICKET_SELECT,
    add_status_marker,
    count_active_chats,
    emit_ticket_updated,
    fetch_ticket,
    ticket_to_dict,
)
from app.database import get_db

logger = logging.getLogger("suportum")

router = APIRouter()

TITLE_MAX_LENGTH = 100
FIRST_MESSAGE_MAX_LENGTH = 4000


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
    if await active_ban(db, project_id, user_id) is not None:
        return error_response("USER_BANNED", 403)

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

    if await count_active_chats(db, project_id, user_id) >= settings.SUPPORT_MAX_ACTIVE_CHATS:
        return error_response("SUPPORT_LIMIT_REACHED", 409)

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
            " VALUES (?, ?, ?, 'pending', ?)",
            (ticket_id, project_id, title, user_id),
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

    # El dueno no cambia el estado de su chat: lo gestiona el staff.
    if role not in ("admin", "agent"):
        return error_response("FORBIDDEN", 403)

    current = await fetch_ticket(db, project_id, ticket_id)
    if current is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    if role == "agent" and current["agent_id"] not in (None, user_id) and current["client_id"] != user_id:
        raise HTTPException(status_code=404, detail="NOT_FOUND")

    new_status = body.status
    new_agent_id = body.agent_id

    if new_status is None and new_agent_id is None:
        return error_response("VALIDATION_ERROR", 400)

    if new_status is not None and new_status not in STAFF_SETTABLE_STATUSES:
        return error_response("VALIDATION_ERROR", 400)

    if new_agent_id is not None:
        # Un agente solo puede asignarse a si mismo
        if role == "agent" and new_agent_id != user_id:
            return error_response("FORBIDDEN", 403)
        async with db.execute(
            "SELECT id FROM users WHERE id = ? AND project_id = ? AND role IN ('agent', 'admin') AND is_active = 1",
            (new_agent_id, project_id),
        ) as cursor:
            agent_row = await cursor.fetchone()
        if agent_row is None:
            return error_response("USER_NOT_FOUND", 404)

    set_clauses: List[str] = []
    update_params: List[object] = []
    if new_status is not None:
        set_clauses.append("status = ?")
        update_params.append(new_status)
    if new_agent_id is not None:
        set_clauses.append("agent_id = ?")
        update_params.append(new_agent_id)
    set_clauses.append("updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')")

    update_params.extend([ticket_id, project_id])
    await db.execute(
        "UPDATE tickets SET " + ", ".join(set_clauses) + " WHERE id = ? AND project_id = ?",
        tuple(update_params),
    )
    await db.commit()

    ticket = await fetch_ticket(db, project_id, ticket_id)
    if ticket is None:
        return error_response("INTERNAL_ERROR", 500)

    if new_status is not None and new_status != current["status"]:
        await add_status_marker(db, project_id, ticket_id, new_status, user_id)
    await emit_ticket_updated(db, project_id, ticket)
    return {"ticket": ticket}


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
