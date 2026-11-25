"""
REST del Buzon (chats directos, feature 18). Todo requiere JWT y filtra por el project_id del token.

GET    /direct-chats                   lista del usuario (sin las que oculto), de la mas reciente a la mas vieja. Sin paginar
POST   /direct-chats                   { target_user_id }: abre u obtiene. Solo admin y agent. 201 si crea, 200 si ya existia
GET    /direct-chats/search-users?q=   hasta 10 usuarios para iniciar un chat. Solo admin y agent
POST   /direct-chats/{id}/close        cierra (solo staff participante)
POST   /direct-chats/{id}/reopen       reabre (solo staff participante)
DELETE /direct-chats/{id}              "borrar para mi": la oculta solo para quien la borra. 204
POST   /direct-chats/{id}/read         marca leido (no leidos a 0)

IDOR: quien no es participante (o el id no existe, o es de otro proyecto, o no tiene forma de id) recibe 404 NOT_FOUND,
igual que si no existiera. Las reglas son de la maquina app/core/machines/direct_machine.py: aqui solo se traducen sus
codigos a HTTP. Respuestas de error: `{ "error": { "code": "..." } }`, sin mensaje.
"""
import logging
import re
from typing import Optional

import aiosqlite
from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import JSONResponse

from app.core import direct_chats as service
from app.core.errors import error_response
from app.core.guards import get_scoped_project
from app.core.machines import direct_machine as dm
from app.core.machines.facts import current_role
from app.core.machines.engine import Denied
from app.core.rate_limit import check_rate_limit
from app.database import get_db
from app.models.direct import (
    ID_PATTERN, DirectChatList, DirectChatResponse, OpenDirectRequest, SearchUsersResponse,
)

logger = logging.getLogger("suportum")

router = APIRouter()

_ID_RE = re.compile(ID_PATTERN)

# Limites por usuario (cuantas peticiones por ventana en segundos).
LIST_RATE = (60, 60)
OPEN_RATE = (20, 60)
SEARCH_RATE = (30, 10)
ACTION_RATE = (60, 60)

# Codigo de la maquina a estado HTTP. Lo que no esta aqui es 400.
_STATUS_BY_CODE = {
    "NOT_FOUND": 404,
    "NOT_A_MEMBER": 404,
    "USER_NOT_FOUND": 404,
    "FORBIDDEN": 403,
    "USER_BANNED": 403,
    "USER_INACTIVE": 403,
    "DIRECT_CLOSED": 409,
    "DIRECT_NOT_CLOSED": 409,
    "DIRECT_HIDDEN": 409,
    "TARGET_INACTIVE": 409,
    "TARGET_BANNED": 409,
    "CANNOT_CHAT_SELF": 400,
    "INTERNAL_ERROR": 500,
}


async def get_direct_scope(
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    """
    `get_scoped_project` (proyecto y usuario activos, sin bloqueo) con el rol VIGENTE de la base en lugar del del token.
    El rol vigente manda en ambos sentidos: un agente degradado pierde el poder con su token viejo y un cliente
    promovido lo gana sin volver a iniciar sesion. Un usuario desactivado ya lo rechaza `get_scoped_project` (403).
    """
    role = await current_role(db, scoped["project"]["id"], scoped["user_id"])
    return {**scoped, "role": role}


def _fail(code: str) -> JSONResponse:
    """Respuesta de error para un codigo de la maquina. Un no-participante se ve como un 404 NOT_FOUND."""
    if code == "NOT_A_MEMBER":
        return error_response("NOT_FOUND", 404)
    return error_response(code, _STATUS_BY_CODE.get(code, 400))


def _limited(key: str, rate: tuple, user_id: str) -> bool:
    return not check_rate_limit(key + ":" + user_id, rate[0], rate[1])


# El literal "search-users" va antes que "/{chat_id}/..." en el orden de rutas (son metodos y formas distintas, pero
# se declara primero para que nunca se confunda con un id).
@router.get("/search-users", response_model=SearchUsersResponse)
async def search_users(
    q: str = Query(min_length=1, max_length=service.SEARCH_MAX_LENGTH),
    scoped: dict = Depends(get_direct_scope),
    db: aiosqlite.Connection = Depends(get_db),
):
    """Hasta 10 usuarios activos del proyecto que coinciden con `q` (sin el propio usuario). Solo admin y agent."""
    if scoped["role"] not in dm.STAFF_ROLES:
        return _fail("FORBIDDEN")
    if _limited("dsearch", SEARCH_RATE, scoped["user_id"]):
        return error_response("RATE_LIMITED", 429)
    if not q.strip():
        return error_response("VALIDATION_ERROR", 400)
    users = await service.search_users(db, scoped["project"]["id"], scoped["user_id"], q)
    return {"users": users}


@router.get("", response_model=DirectChatList)
async def list_direct_chats(
    scoped: dict = Depends(get_direct_scope),
    db: aiosqlite.Connection = Depends(get_db),
):
    """Las conversaciones del usuario (sin las ocultas), con la contraparte, el ultimo mensaje y los no leidos."""
    if _limited("dlist", LIST_RATE, scoped["user_id"]):
        return error_response("RATE_LIMITED", 429)
    chats = await service.list_chats(db, scoped["project"]["id"], scoped["user_id"])
    return {"chats": chats}


@router.post("", response_model=DirectChatResponse)
async def open_direct_chat(
    body: OpenDirectRequest,
    response: Response,
    scoped: dict = Depends(get_direct_scope),
    db: aiosqlite.Connection = Depends(get_db),
):
    """Abre u obtiene la conversacion con `target_user_id` (idempotente): 201 si la crea, 200 si ya existia."""
    if _limited("dopen", OPEN_RATE, scoped["user_id"]):
        return error_response("RATE_LIMITED", 429)
    outcome = await service.open_chat(
        db, scoped["project"]["id"], scoped["user_id"], scoped["role"], body.target_user_id,
    )
    if not outcome.ok or outcome.chat is None:
        return _fail(outcome.code or "INTERNAL_ERROR")
    response.status_code = 201 if outcome.created else 200
    return {"chat": outcome.chat}


async def _member_or_404(
    db: aiosqlite.Connection, scoped: dict, chat_id: str,
) -> Optional[service.MemberChat]:
    """La conversacion si el usuario participa, o None (id invalido, inexistente, de otro proyecto o ajena)."""
    if not _ID_RE.match(chat_id):
        return None
    return await service.get_member_chat_by_id(db, scoped["project"]["id"], chat_id, scoped["user_id"])


async def _change_status(chat_id: str, event: str, scoped: dict, db: aiosqlite.Connection):
    if _limited("daction", ACTION_RATE, scoped["user_id"]):
        return error_response("RATE_LIMITED", 429)
    chat = await _member_or_404(db, scoped, chat_id)
    if chat is None:
        return _fail("NOT_FOUND")
    outcome = await service.change_status(db, scoped["project"]["id"], chat.room_id, scoped["user_id"], scoped["role"], event)
    if not outcome.ok or outcome.chat is None:
        return _fail(outcome.code or "INTERNAL_ERROR")
    return {"chat": outcome.chat}


@router.post("/{chat_id}/close", response_model=DirectChatResponse)
async def close_direct_chat(
    chat_id: str,
    scoped: dict = Depends(get_direct_scope),
    db: aiosqlite.Connection = Depends(get_db),
):
    """Cierra la conversacion (solo lectura). Solo staff participante."""
    return await _change_status(chat_id, "close", scoped, db)


@router.post("/{chat_id}/reopen", response_model=DirectChatResponse)
async def reopen_direct_chat(
    chat_id: str,
    scoped: dict = Depends(get_direct_scope),
    db: aiosqlite.Connection = Depends(get_db),
):
    """Reabre una conversacion cerrada. Solo staff participante."""
    return await _change_status(chat_id, "reopen", scoped, db)


@router.delete("/{chat_id}", status_code=204)
async def delete_direct_chat(
    chat_id: str,
    scoped: dict = Depends(get_direct_scope),
    db: aiosqlite.Connection = Depends(get_db),
):
    """"Borrar para mi": la oculta solo para quien la borra. Reaparece si el otro escribe o el staff la reabre."""
    if _limited("daction", ACTION_RATE, scoped["user_id"]):
        return error_response("RATE_LIMITED", 429)
    chat = await _member_or_404(db, scoped, chat_id)
    if chat is None:
        return _fail("NOT_FOUND")
    outcome = await service.hide_chat(db, scoped["project"]["id"], chat, scoped["user_id"])
    if not outcome.ok:
        return _fail(outcome.code or "INTERNAL_ERROR")
    return Response(status_code=204)


@router.post("/{chat_id}/read", response_model=DirectChatResponse)
async def read_direct_chat(
    chat_id: str,
    scoped: dict = Depends(get_direct_scope),
    db: aiosqlite.Connection = Depends(get_db),
):
    """Marca la conversacion como leida (no leidos a 0). Una oculta responde 409 DIRECT_HIDDEN."""
    if _limited("daction", ACTION_RATE, scoped["user_id"]):
        return error_response("RATE_LIMITED", 429)
    chat = await _member_or_404(db, scoped, chat_id)
    if chat is None:
        return _fail("NOT_FOUND")
    outcome = await service.mark_read(db, scoped["project"]["id"], chat, scoped["user_id"])
    if not outcome.ok or outcome.chat is None:
        return _fail(outcome.code or "INTERNAL_ERROR")
    return {"chat": outcome.chat}
