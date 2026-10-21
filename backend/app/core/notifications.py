"""
Avisos de mensaje nuevo para quien NO tiene el chat abierto.

`message:new` solo llega a quienes estan unidos a la sala. Con el widget minimizado el
destinatario no esta en la sala, asi que se le envia ademas `message:notify` a su sala
personal `user:{id}` (se une al conectar). El payload es minimo a proposito: sin contenido,
el cliente solo lo usa para sonar y marcar la barra.

Destinatarios:
- `direct:{a}:{b}`: el otro participante.
- `ticket:{id}`: el dueno del chat, cuando escribe alguien distinto a el (staff).
"""
import logging
from typing import Optional

import aiosqlite

from app.core.tickets import TICKET_ROOM_PREFIX

logger = logging.getLogger("suportum")


async def notification_targets(
    db: aiosqlite.Connection, project_id: str, room_id: str, sender_id: str
) -> list:
    """Ids de usuario que deben recibir el aviso. Nunca incluye al remitente."""
    if room_id.startswith("direct:"):
        parts = room_id.split(":")
        if len(parts) != 3:
            return []
        return [p for p in parts[1:] if p and p != sender_id]

    if room_id.startswith(TICKET_ROOM_PREFIX):
        ticket_id = room_id[len(TICKET_ROOM_PREFIX):]
        try:
            async with db.execute(
                "SELECT client_id FROM tickets WHERE id = ? AND project_id = ?",
                (ticket_id, project_id),
            ) as cur:
                row = await cur.fetchone()
        except Exception:
            logger.exception("Error resolving notification targets for %s", room_id)
            return []
        owner: Optional[str] = row[0] if row else None
        if owner and owner != sender_id:
            return [owner]

    return []


async def emit_message_notify(
    sio,
    db: aiosqlite.Connection,
    namespace: str,
    project_id: str,
    room_id: str,
    sender_id: str,
) -> None:
    """Emite message:notify a la sala personal de cada destinatario. Nunca lanza."""
    try:
        for target in await notification_targets(db, project_id, room_id, sender_id):
            await sio.emit(
                "message:notify",
                {"room_id": room_id},
                room="user:" + target,
                namespace=namespace,
            )
    except Exception:
        logger.exception("Error emitting message:notify for room %s", room_id)
