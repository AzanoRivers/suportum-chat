"""
REST endpoint para historial de mensajes.

GET /api/v1/messages/{room_id}
  - Requiere JWT valido (Bearer token)
  - Filtra siempre por project_id extraido del JWT
  - Valida acceso al room igual que en Socket.IO (un directo solo lo lee su participante, feature 18)
  - Mismo contrato que el historial por Socket.IO (core/history.py): user_id, username, role,
    adjuntos, e identidad simulada de /test y /testadmin
"""
import logging
from typing import Optional

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException

from app.core.errors import error_response
from app.core.guards import get_scoped_project
from app.core.history import HISTORY_PAGE_SIZE, fetch_history
from app.database import get_db
from app.sockets.rooms import room_denial_code, validate_room_access

logger = logging.getLogger("suportum")

router = APIRouter()

MAX_PAGE_SIZE = 100


@router.get("/{room_id}")
async def get_messages(
    room_id: str,
    before_id: Optional[str] = None,
    before: Optional[str] = None,
    limit: int = HISTORY_PAGE_SIZE,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
):
    """
    Retorna una pagina del historial de un room, en orden cronologico ascendente.

    Params:
      - room_id   : identificador del room (path)
      - before_id : id del mensaje mas viejo que ya tenes; retorna los anteriores
      - limit     : cantidad maxima de mensajes (1 a 100, por defecto 50)

    Respuesta: { room_id, messages[], has_more }. has_more indica que hay mensajes mas viejos.
    """
    # `before` (timestamp ISO) se reemplazo por before_id: con timestamps de segundos se
    # saltaban mensajes del mismo segundo. Se rechaza en vez de ignorarlo en silencio.
    if before is not None:
        return error_response("VALIDATION_ERROR", 400)

    limit = max(1, min(limit, MAX_PAGE_SIZE))

    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    role: str = scoped["role"]

    has_access = await validate_room_access(project_id, user_id, role, room_id, db)
    if not has_access:
        # DIRECT_HIDDEN si es un directo propio que el usuario oculto; FORBIDDEN_ROOM en cualquier otro caso
        raise HTTPException(status_code=403, detail=await room_denial_code(project_id, user_id, room_id, db))

    messages, has_more = await fetch_history(project_id, room_id, db, limit=limit, before_id=before_id)
    return {"room_id": room_id, "messages": messages, "has_more": has_more}
