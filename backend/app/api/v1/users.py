"""
REST endpoints para gestion de usuarios.

GET    /users              : lista usuarios del proyecto (admin/agent; client -> 403)
GET    /users/{user_id}    : perfil individual con IDOR por rol
POST   /users              : crea usuario (solo admin); hashea password
PATCH  /users/{user_id}    : actualiza usuario; admin puede todo; usuario solo username/password
DELETE /users/{user_id}    : soft delete (is_active=0); solo admin; admin no puede borrarse a si mismo
POST   /users/{user_id}/ban    : bloquea para enviar mensajes (days opcional, sin days es permanente); solo admin
GET    /users/{user_id}/bans   : historial de bloqueos y desbloqueos de la persona; solo admin
DELETE /users/{user_id}/ban    : quita el bloqueo; solo admin
"""
import asyncio
import logging
from typing import Optional, List
from uuid import uuid4

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlite3 import IntegrityError

from app.core.bans import (
    BAN_SELECT_SQL, MAX_BAN_DAYS, MAX_REASON_LENGTH, PROMOTION_REASON, ban_history, ban_target, clean_reason,
    unban_target,
)
from app.core.guards import get_scoped_project
from app.core.auth import hash_password
from app.core.errors import error_response
from app.core.notifications import emit_ban_state
from app.core.utils import now_iso
from app.database import get_db
from app.services.email import send_user_welcome
from app.sockets.connections import evict_from_rooms
from app.sockets.server import sio

logger = logging.getLogger("suportum")

router = APIRouter()

VALID_ROLES = {"client", "agent", "admin"}

# Campos publicos de usuario (nunca incluir password)
_USER_FIELDS = (
    "id, project_id, email, username, role, is_active, created_at, updated_at, " + BAN_SELECT_SQL
)


def _row_to_user(row: aiosqlite.Row, viewer_role: str) -> dict:
    """
    Usuario publico. El detalle del bloqueo (motivo, quien lo aplico, cuando y cuantas veces) es solo para admin:
    un agente que lista usuarios o el propio bloqueado que consulta su perfil reciben esos campos en None. Que esta
    bloqueado y hasta cuando (`banned`, `banned_until`) lo puede ver cualquiera que pueda ver el usuario.
    """
    is_admin = viewer_role == "admin"
    banned = bool(row["is_banned"])
    return {
        "id":         row["id"],
        "project_id": row["project_id"],
        "email":      row["email"],
        "username":   row["username"],
        "role":       row["role"],
        "is_active":  bool(row["is_active"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        # Bloqueo (/ban): el detalle solo se informa mientras esta vigente y solo al admin
        "banned":     banned,
        "banned_until":       row["banned_until"] if banned else None,
        "banned_at":          row["banned_at"] if banned and is_admin else None,
        "banned_by_username": row["banned_by_username"] if banned and is_admin else None,
        "banned_reason":      row["banned_reason"] if banned and is_admin else None,
        # Veces que se la ha bloqueado (aunque ya no lo este): la interfaz ofrece el historial si es mayor a 0
        "ban_count":  row["ban_count"] if is_admin else None,
    }


# ---------------------------------------------------------------------------
# Modelos de request
# ---------------------------------------------------------------------------

class CreateUserRequest(BaseModel):
    email: str
    username: str
    password: str
    role: Optional[str] = "client"


class PatchUserRequest(BaseModel):
    username: Optional[str] = None
    password: Optional[str] = None
    email: Optional[str] = None
    role: Optional[str] = None
    is_active: Optional[bool] = None


# ---------------------------------------------------------------------------
# GET /users
# ---------------------------------------------------------------------------

@router.get("")
async def list_users(
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    role: str = scoped["role"]

    if role == "client":
        return error_response("FORBIDDEN", 403)

    project_id: str = scoped["project"]["id"]

    async with db.execute(
        "SELECT " + _USER_FIELDS + " FROM users WHERE project_id = ? ORDER BY created_at DESC",
        (project_id,),
    ) as cursor:
        rows = await cursor.fetchall()

    users: List[dict] = [_row_to_user(row, role) for row in rows]
    return {"users": users}


# ---------------------------------------------------------------------------
# GET /users/{user_id}
# ---------------------------------------------------------------------------

@router.get("/{user_id}")
async def get_user(
    user_id: str,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    role: str = scoped["role"]
    current_user_id: str = scoped["user_id"]
    project_id: str = scoped["project"]["id"]

    # agent y client solo pueden ver su propio perfil
    if role in ("agent", "client") and user_id != current_user_id:
        return error_response("FORBIDDEN", 403)

    async with db.execute(
        "SELECT " + _USER_FIELDS + " FROM users WHERE id = ? AND project_id = ?",
        (user_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()

    if row is None:
        return error_response("USER_NOT_FOUND", 404)

    return {"user": _row_to_user(row, role)}


# ---------------------------------------------------------------------------
# POST /users
# ---------------------------------------------------------------------------

@router.post("", status_code=201)
async def create_user(
    body: CreateUserRequest,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    role: str = scoped["role"]

    if role != "admin":
        return error_response("FORBIDDEN", 403)

    project_id: str = scoped["project"]["id"]

    if not body.email or not body.email.strip():
        return error_response("VALIDATION_ERROR", 400)
    if not body.username or not body.username.strip():
        return error_response("VALIDATION_ERROR", 400)
    if not body.password or not body.password.strip():
        return error_response("VALIDATION_ERROR", 400)

    user_role = body.role if body.role in VALID_ROLES else "client"

    user_id = str(uuid4())
    hashed = await asyncio.to_thread(hash_password, body.password)
    ts = now_iso()

    try:
        await db.execute(
            "INSERT INTO users (id, project_id, email, username, password, role, is_active, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)",
            (user_id, project_id, body.email.strip(), body.username.strip(), hashed, user_role, ts, ts),
        )
        await db.commit()
    except IntegrityError as exc:
        msg = str(exc).lower()
        if "email" in msg:
            return error_response("EMAIL_TAKEN", 409)
        if "username" in msg:
            return error_response("USERNAME_TAKEN", 409)
        return error_response("EMAIL_TAKEN", 409)

    async with db.execute(
        "SELECT " + _USER_FIELDS + " FROM users WHERE id = ? AND project_id = ?",
        (user_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()

    if row is None:
        return error_response("INTERNAL_ERROR", 500)

    created_user = _row_to_user(row, role)

    # Envía correo de bienvenida con credenciales: fire-and-forget, nunca bloquea la respuesta
    asyncio.create_task(
        send_user_welcome(
            email=created_user["email"],
            username=created_user["username"],
            password=body.password,
            project_name=scoped["project"].get("name", ""),
        )
    )

    return {"user": created_user}


# ---------------------------------------------------------------------------
# PATCH /users/{user_id}
# ---------------------------------------------------------------------------

@router.patch("/{user_id}")
async def patch_user(
    user_id: str,
    body: PatchUserRequest,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    role: str = scoped["role"]
    current_user_id: str = scoped["user_id"]
    project_id: str = scoped["project"]["id"]

    # Verificar que el usuario objetivo existe en el proyecto
    async with db.execute(
        "SELECT " + _USER_FIELDS + " FROM users WHERE id = ? AND project_id = ?",
        (user_id, project_id),
    ) as cursor:
        target_row = await cursor.fetchone()

    if target_row is None:
        return error_response("USER_NOT_FOUND", 404)

    # Permisos: admin puede editar a cualquiera; agent/client solo a si mismos
    if role != "admin" and user_id != current_user_id:
        return error_response("FORBIDDEN", 403)

    # agent/client solo pueden cambiar username y password
    if role in ("agent", "client"):
        if body.email is not None or body.role is not None or body.is_active is not None:
            return error_response("FORBIDDEN", 403)

    # Proteger al admin de bloquearse a si mismo
    if user_id == current_user_id and role == "admin":
        if body.role is not None and body.role != "admin":
            return error_response("FORBIDDEN", 403)
        if body.is_active is not None and not body.is_active:
            return error_response("FORBIDDEN", 403)

    # Construir UPDATE dinamico
    set_clauses: List[str] = []
    update_params: List[object] = []

    if body.username is not None:
        if not body.username.strip():
            return error_response("VALIDATION_ERROR", 400)
        set_clauses.append("username = ?")
        update_params.append(body.username.strip())

    if body.password is not None:
        if not body.password.strip():
            return error_response("VALIDATION_ERROR", 400)
        set_clauses.append("password = ?")
        update_params.append(await asyncio.to_thread(hash_password, body.password))

    if body.email is not None:
        if not body.email.strip():
            return error_response("VALIDATION_ERROR", 400)
        set_clauses.append("email = ?")
        update_params.append(body.email.strip())

    if body.role is not None:
        if body.role not in VALID_ROLES:
            return error_response("VALIDATION_ERROR", 400)
        set_clauses.append("role = ?")
        update_params.append(body.role)

    if body.is_active is not None:
        set_clauses.append("is_active = ?")
        update_params.append(1 if body.is_active else 0)

    if not set_clauses:
        return error_response("VALIDATION_ERROR", 400)

    set_clauses.append("updated_at = ?")
    update_params.append(now_iso())

    update_params.append(user_id)
    update_params.append(project_id)

    try:
        await db.execute(
            "UPDATE users SET " + ", ".join(set_clauses) + " WHERE id = ? AND project_id = ?",
            tuple(update_params),
        )
        await db.commit()
    except IntegrityError as exc:
        msg = str(exc).lower()
        if "email" in msg:
            return error_response("EMAIL_TAKEN", 409)
        if "username" in msg:
            return error_response("USERNAME_TAKEN", 409)
        return error_response("EMAIL_TAKEN", 409)

    # Quien pasa a admin deja de estar bloqueado: un admin no se puede bloquear, y ascenderlo con el bloqueo puesto lo
    # dejaria sin poder escribir ni ejecutar /unban sobre si mismo. Queda en el historial como un desbloqueo.
    if body.role == "admin" and target_row["role"] != "admin":
        lifted = await unban_target(
            db, project_id, current_user_id,
            (user_id, target_row["username"], "admin", target_row["email"]),
            "users_screen", PROMOTION_REASON,
        )
        if lifted.ok:
            namespace = await _project_namespace(db, project_id)
            if namespace:
                await emit_ban_state(sio, namespace, False, None, room="user:" + user_id)

    async with db.execute(
        "SELECT " + _USER_FIELDS + " FROM users WHERE id = ? AND project_id = ?",
        (user_id, project_id),
    ) as cursor:
        updated_row = await cursor.fetchone()

    if updated_row is None:
        return error_response("INTERNAL_ERROR", 500)

    return {"user": _row_to_user(updated_row, role)}


# ---------------------------------------------------------------------------
# DELETE /users/{user_id}
# ---------------------------------------------------------------------------

@router.delete("/{user_id}", status_code=204)
async def delete_user(
    user_id: str,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> Response:
    role: str = scoped["role"]

    if role != "admin":
        return error_response("FORBIDDEN", 403)

    current_user_id: str = scoped["user_id"]
    project_id: str = scoped["project"]["id"]

    # Admin no puede desactivarse a si mismo
    if user_id == current_user_id:
        return error_response("FORBIDDEN", 403)

    async with db.execute(
        "SELECT id FROM users WHERE id = ? AND project_id = ?",
        (user_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()

    if row is None:
        return error_response("USER_NOT_FOUND", 404)

    await db.execute(
        "UPDATE users SET is_active = 0, updated_at = ? WHERE id = ? AND project_id = ?",
        (now_iso(), user_id, project_id),
    )
    await db.commit()

    return Response(status_code=204)


# ---------------------------------------------------------------------------
# POST /users/{user_id}/ban  y  DELETE /users/{user_id}/ban
# ---------------------------------------------------------------------------

class BanRequest(BaseModel):
    # Dias de bloqueo (1 a MAX_BAN_DAYS). Sin dias el bloqueo es permanente.
    days: Optional[int] = None
    # Motivo OBLIGATORIO (max MAX_REASON_LENGTH caracteres): queda en el historial de bloqueos.
    reason: Optional[str] = None


async def _fetch_public_user(db: aiosqlite.Connection, project_id: str, user_id: str) -> Optional[aiosqlite.Row]:
    async with db.execute(
        "SELECT " + _USER_FIELDS + " FROM users WHERE id = ? AND project_id = ?",
        (user_id, project_id),
    ) as cursor:
        return await cursor.fetchone()


async def _project_namespace(db: aiosqlite.Connection, project_id: str) -> Optional[str]:
    """Namespace de Socket.IO del proyecto ("/" + api_key), o None si no se puede resolver."""
    async with db.execute("SELECT api_key FROM projects WHERE id = ?", (project_id,)) as cursor:
        row = await cursor.fetchone()
    return "/" + row[0] if row and row[0] else None


@router.post("/{user_id}/ban")
async def ban_user_endpoint(
    user_id: str,
    body: BanRequest,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    if scoped["role"] != "admin":
        return error_response("FORBIDDEN", 403)
    if body.days is not None and not 1 <= body.days <= MAX_BAN_DAYS:
        return error_response("VALIDATION_ERROR", 400)
    reason = clean_reason(body.reason)
    if reason is None:
        return error_response("REASON_REQUIRED", 400)
    if len(reason) > MAX_REASON_LENGTH:
        return error_response("REASON_TOO_LONG", 400)

    project_id: str = scoped["project"]["id"]
    target = await _fetch_public_user(db, project_id, user_id)
    if target is None:
        return error_response("USER_NOT_FOUND", 404)

    # Misma logica que /ban (un admin no puede bloquear a otro admin), pero sobre esta cuenta exacta: ya se conoce
    # el id, asi no se resuelve por nombre (que puede ser ambiguo entre "Ana" y "ana").
    outcome = await ban_target(
        db, project_id, scoped["user_id"], (target["id"], target["username"], target["role"], target["email"]),
        body.days, "users_screen", reason,
    )
    if not outcome.ok:
        return error_response(outcome.code, 403 if outcome.code == "CANNOT_BAN_ADMIN" else 404)

    namespace = await _project_namespace(db, project_id)
    if namespace:
        await emit_ban_state(sio, namespace, True, outcome.until, room="user:" + user_id)
        # Un agente bloqueado no puede hacer nada: deja de recibir mensajes de sus salas al instante
        if outcome.role == "agent":
            await evict_from_rooms(sio, namespace, user_id)
    logger.info("ban admin=%s project=%s user=%s until=%s", scoped["user_id"], project_id, user_id, outcome.until or "permanent")

    updated = await _fetch_public_user(db, project_id, user_id)
    return {"user": _row_to_user(updated, "admin")} if updated else error_response("USER_NOT_FOUND", 404)


@router.delete("/{user_id}/ban")
async def unban_user_endpoint(
    user_id: str,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    if scoped["role"] != "admin":
        return error_response("FORBIDDEN", 403)

    project_id: str = scoped["project"]["id"]
    target = await _fetch_public_user(db, project_id, user_id)
    if target is None:
        return error_response("USER_NOT_FOUND", 404)

    outcome = await unban_target(
        db, project_id, scoped["user_id"], (target["id"], target["username"], target["role"], target["email"]),
        "users_screen",
    )
    if not outcome.ok:
        return error_response(outcome.code, 409 if outcome.code == "NOT_BANNED" else 404)

    namespace = await _project_namespace(db, project_id)
    if namespace:
        await emit_ban_state(sio, namespace, False, None, room="user:" + user_id)
    logger.info("unban admin=%s project=%s user=%s", scoped["user_id"], project_id, user_id)

    updated = await _fetch_public_user(db, project_id, user_id)
    return {"user": _row_to_user(updated, "admin")} if updated else error_response("USER_NOT_FOUND", 404)


@router.get("/{user_id}/bans")
async def user_ban_history(
    user_id: str,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """Historial de bloqueos de una persona (del mas reciente al mas antiguo), solo admin."""
    if scoped["role"] != "admin":
        return error_response("FORBIDDEN", 403)

    project_id: str = scoped["project"]["id"]
    if await _fetch_public_user(db, project_id, user_id) is None:
        return error_response("USER_NOT_FOUND", 404)
    return {"bans": await ban_history(db, project_id, user_id)}
