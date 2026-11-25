import logging
from typing import Optional

import aiosqlite

from app.core.direct_chats import get_member_chat

logger = logging.getLogger("suportum")


async def validate_room_access(
    project_id: str,
    user_id: str,
    role: str,
    room_id: str,
    db: aiosqlite.Connection,
) -> bool:
    """
    Determina si un usuario tiene acceso a un room dado su rol.

    Reglas:
    - "general"           : cualquier rol del proyecto
    - "direct:{a}:{b}"   : existe la conversacion en direct_chats del proyecto, el usuario es participante y no la tiene
                           oculta (feature 18). Ni agent ni admin entran a un directo ajeno
                           (ver `room_denial_code` para distinguir DIRECT_HIDDEN)
    - "ticket:{tid}"     : ticket existe en project_id y (client_id == user_id o role in agent/admin)
    - "orders:board"     : solo role in (agent, admin)
    - cualquier otro     : False
    """
    if room_id == "general":
        return True

    if room_id.startswith("direct:"):
        chat = await get_member_chat(db, project_id, room_id, user_id)
        return chat is not None and not chat.hidden

    if room_id.startswith("ticket:"):
        parts = room_id.split(":", 1)
        if len(parts) != 2:
            return False
        ticket_id = parts[1]
        try:
            async with db.execute(
                "SELECT client_id FROM tickets WHERE id = ? AND project_id = ?",
                (ticket_id, project_id),
            ) as cursor:
                row = await cursor.fetchone()
        except Exception:
            logger.exception("Error checking ticket access for room %s", room_id)
            return False
        if row is None:
            return False
        client_id: Optional[str] = row[0] if row else None
        if client_id == user_id:
            return True
        if role in ("agent", "admin"):
            return True
        return False

    if room_id == "orders:board":
        return role in ("agent", "admin")

    return False


async def room_denial_code(
    project_id: str, user_id: str, room_id: str, db: aiosqlite.Connection,
) -> str:
    """
    Codigo de error cuando `validate_room_access` dijo que no: `DIRECT_HIDDEN` si es un directo del que el usuario
    es participante pero lo tiene oculto, `FORBIDDEN_ROOM` en cualquier otro caso (no revela si el directo existe).
    """
    if room_id.startswith("direct:"):
        chat = await get_member_chat(db, project_id, room_id, user_id)
        if chat is not None and chat.hidden:
            return "DIRECT_HIDDEN"
    return "FORBIDDEN_ROOM"
