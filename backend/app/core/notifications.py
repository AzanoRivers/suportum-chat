"""
Avisos de mensaje nuevo para quien NO tiene el chat abierto.

`message:new` solo llega a quienes estan unidos a la sala. Con el widget minimizado el
destinatario no esta en la sala, asi que se le envia ademas `message:notify` a su sala
personal `user:{id}` (se une al conectar). El payload es minimo a proposito: sin contenido,
el cliente solo lo usa para sonar y marcar la barra.

Destinatarios:
- `direct:{a}:{b}`: el otro participante de la conversacion (tabla direct_chats), solo si su cuenta esta activa y no
  esta bloqueado. Sin conversacion no hay nadie a quien avisar (el string de la sala no basta).
- `ticket:{id}`: el dueno del chat, cuando escribe alguien distinto a el (staff). Si escribe el propio dueno,
  el staff conectado (admin y agentes activos, sin los agentes bloqueados) salvo el remitente.
- `general`: todos los usuarios conectados del proyecto salvo el remitente. No se puede confiar en
  `message:new`: el cliente sale de la sala `general` al cerrar el chat y solo conserva su sala personal.
"""
import logging
from typing import Optional

import aiosqlite

from app.core.bans import is_banned_agent
from app.core.direct_chats import direct_recipients
from app.core.tickets import TICKET_ROOM_PREFIX
from app.sockets.connections import connected_user_ids

logger = logging.getLogger("suportum")


async def notification_targets(
    db: aiosqlite.Connection, project_id: str, room_id: str, sender_id: str, namespace: str = ""
) -> list:
    """Ids de usuario que deben recibir el aviso. Nunca incluye al remitente."""
    if room_id == "general":
        return [uid for uid in connected_user_ids(namespace) if uid != sender_id]

    if room_id.startswith("direct:"):
        return await direct_recipients(db, project_id, room_id, sender_id)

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
        if owner:
            return await _connected_staff(db, project_id, namespace, sender_id)

    return []


async def _connected_staff(db: aiosqlite.Connection, project_id: str, namespace: str, sender_id: str) -> list:
    """Staff conectado que debe enterarse de un mensaje del cliente. Un agente bloqueado no recibe nada."""
    ids = [uid for uid in connected_user_ids(namespace) if uid != sender_id]
    if not ids:
        return []
    try:
        marks = ",".join("?" for _ in ids)
        async with db.execute(
            "SELECT id, role FROM users WHERE project_id = ? AND is_active = 1"
            " AND role IN ('agent', 'admin') AND id IN (" + marks + ")",
            [project_id] + ids,
        ) as cur:
            rows = await cur.fetchall()
        return [r[0] for r in rows if not await is_banned_agent(db, project_id, r[0], r[1])]
    except Exception:
        logger.exception("Error resolving connected staff for %s", project_id)
        return []


async def emit_ban_state(
    sio,
    namespace: str,
    banned: bool,
    until: Optional[str],
    room: Optional[str] = None,
    sid: Optional[str] = None,
) -> None:
    """
    Emite user:ban { banned, until } a una sala (la personal `user:{id}` del afectado) o a un socket.
    Nunca lanza: un fallo de emision no debe romper el comando ni el endpoint que lo origino.
    """
    target = {"room": room} if room is not None else {"to": sid}
    try:
        await sio.emit("user:ban", {"banned": banned, "until": until}, namespace=namespace, **target)
    except Exception:
        logger.exception("Error emitting user:ban")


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
        for target in await notification_targets(db, project_id, room_id, sender_id, namespace):
            await sio.emit(
                "message:notify",
                {"room_id": room_id},
                room="user:" + target,
                namespace=namespace,
            )
    except Exception:
        logger.exception("Error emitting message:notify for room %s", room_id)
