"""
Logica compartida de los chats de Soporte (tickets).

Cada chat de Soporte es un ticket con su sala "ticket:{id}". El dueno (client_id) y
cualquier agent/admin acceden a la sala (ver sockets/rooms.py); los mensajes e imagenes
viven en las tablas messages/attachments como en cualquier otra sala.

Estados:
  pending     automatico al crear: soporte aun no contesta
  open        automatico cuando contesta un agent/admin
  processing, priority, error, refund, resolved, closed: los marca el staff
Chat activo = cualquier estado que no sea resolved/closed/refund (los finales). Un usuario puede tener como
maximo settings.SUPPORT_MAX_ACTIVE_CHATS chats activos.
"""
import logging
from typing import Optional

import aiosqlite

from app.core.ids import new_message_id
from app.sockets.server import sio

logger = logging.getLogger("suportum")

STATUSES = frozenset({
    "pending", "open", "processing", "priority", "error", "refund", "resolved", "closed",
})
# Estados finales: el dueno ya no puede escribir y el chat libera su cupo de chats activos.
FINAL_STATUSES = frozenset({"resolved", "closed", "refund"})
ACTIVE_STATUSES = STATUSES - FINAL_STATUSES
# "pending" solo se asigna automaticamente al crear.
STAFF_SETTABLE_STATUSES = STATUSES - {"pending"}

TICKET_ROOM_PREFIX = "ticket:"

# Marca de cambio de estado dentro del chat ("Chat Cerrado"): un mensaje con este content_type cuyo
# content es el codigo del estado. No tiene autor visible ni cuenta como mensaje del chat.
SYSTEM_CONTENT_TYPE = "system"
SYSTEM_IDENTITY = {"user_id": "sys:status", "username": "System", "role": "system"}

TICKET_SELECT = (
    "SELECT t.id, t.project_id, t.title, t.status,"
    "       t.client_id, c.username AS client_name,"
    "       t.agent_id,  a.username AS agent_name,"
    "       t.created_at, t.updated_at, t.staff_replied_at,"
    "       COALESCE((SELECT MAX(m.created_at) FROM messages m"
    "                 WHERE m.project_id = t.project_id AND m.room_id = 'ticket:' || t.id"
    "                   AND m.content_type != 'system'),"
    "                t.created_at) AS last_message_at"
    " FROM tickets t"
    " JOIN users c ON t.client_id = c.id"
    " LEFT JOIN users a ON t.agent_id = a.id"
)


def ticket_to_dict(row: aiosqlite.Row) -> dict:
    return {
        "id":               row["id"],
        "project_id":       row["project_id"],
        "title":            row["title"],
        "status":           row["status"],
        "client_id":        row["client_id"],
        "client_name":      row["client_name"],
        "agent_id":         row["agent_id"],
        "agent_name":       row["agent_name"],
        "created_at":       row["created_at"],
        "updated_at":       row["updated_at"],
        "staff_replied_at": row["staff_replied_at"],
        # Fecha del ultimo mensaje enviado en el chat (no cambia con los cambios de estado).
        "last_message_at":  row["last_message_at"],
    }


def ticket_id_from_room(room_id: str) -> Optional[str]:
    if not room_id.startswith(TICKET_ROOM_PREFIX):
        return None
    ticket_id = room_id[len(TICKET_ROOM_PREFIX):]
    return ticket_id or None


async def fetch_ticket(db: aiosqlite.Connection, project_id: str, ticket_id: str) -> Optional[dict]:
    async with db.execute(
        TICKET_SELECT + " WHERE t.id = ? AND t.project_id = ?",
        (ticket_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()
    return ticket_to_dict(row) if row is not None else None


# Orden en que se muestran los estados que el staff puede asignar (ayuda de /changestatus).
STAFF_STATUS_ORDER = ("open", "processing", "priority", "error", "refund", "resolved", "closed")


async def add_status_marker(
    db: aiosqlite.Connection, project_id: str, ticket_id: str, status: str, actor_id: str
) -> None:
    """
    Deja en el chat la marca "Chat <estado>": guarda un mensaje de sistema (queda en el historial,
    en su orden) y lo emite a la sala. El actor solo se guarda para trazabilidad: a los demas se les
    muestra una identidad de sistema, nunca quien cambio el estado. Nunca propaga errores.
    """
    try:
        room_id = TICKET_ROOM_PREFIX + ticket_id
        msg_id = new_message_id()
        await db.execute(
            "INSERT INTO messages (id, project_id, room_id, sender_id, content, content_type)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (msg_id, project_id, room_id, actor_id, status, SYSTEM_CONTENT_TYPE),
        )
        await db.commit()
        async with db.execute("SELECT created_at FROM messages WHERE id = ?", (msg_id,)) as cursor:
            row = await cursor.fetchone()
        async with db.execute(
            "SELECT api_key FROM projects WHERE id = ? AND is_active = 1", (project_id,)
        ) as cursor:
            project_row = await cursor.fetchone()
        if project_row is None:
            return
        await sio.emit(
            "message:new",
            {
                "id": msg_id,
                "room_id": room_id,
                **SYSTEM_IDENTITY,
                "content": status,
                "content_type": SYSTEM_CONTENT_TYPE,
                "created_at": row[0] if row else "",
            },
            room=room_id,
            namespace="/" + project_row["api_key"],
        )
    except Exception:
        logger.exception("Error adding status marker for ticket %s", ticket_id)


async def set_ticket_status(
    db: aiosqlite.Connection, project_id: str, ticket_id: str, status: str, actor_id: str
) -> Optional[dict]:
    """
    Cambia el estado de un chat de Soporte, deja la marca "Chat <estado>" en el chat y lo notifica
    (ticket:updated). Si el estado ya era ese, no cambia nada ni deja marca. Devuelve el ticket,
    o None si el estado no es asignable por el staff o el chat no existe.
    """
    if status not in STAFF_SETTABLE_STATUSES:
        return None
    current = await fetch_ticket(db, project_id, ticket_id)
    if current is None:
        return None
    if current["status"] == status:
        return current
    await db.execute(
        "UPDATE tickets SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
        " WHERE id = ? AND project_id = ?",
        (status, ticket_id, project_id),
    )
    await db.commit()
    await add_status_marker(db, project_id, ticket_id, status, actor_id)
    ticket = await fetch_ticket(db, project_id, ticket_id)
    if ticket is not None:
        await emit_ticket_updated(db, project_id, ticket)
    return ticket


async def count_active_chats(db: aiosqlite.Connection, project_id: str, user_id: str) -> int:
    placeholders = ",".join("?" for _ in FINAL_STATUSES)
    async with db.execute(
        "SELECT COUNT(*) FROM tickets"
        " WHERE project_id = ? AND client_id = ? AND status NOT IN (" + placeholders + ")",
        (project_id, user_id, *sorted(FINAL_STATUSES)),
    ) as cursor:
        row = await cursor.fetchone()
    return int(row[0]) if row else 0


async def emit_ticket_updated(db: aiosqlite.Connection, project_id: str, ticket: dict) -> None:
    """
    Emite ticket:updated a la sala del ticket, a la sala personal del dueno
    (user:{client_id}, para refrescar su lista de Soporte) y al tablero.
    Nunca propaga errores: es una notificacion best-effort.
    """
    try:
        async with db.execute(
            "SELECT api_key FROM projects WHERE id = ? AND is_active = 1",
            (project_id,),
        ) as cursor:
            project_row = await cursor.fetchone()
        if project_row is None:
            return
        namespace = "/" + project_row["api_key"]
        payload = {"ticket": ticket}
        for room in (TICKET_ROOM_PREFIX + ticket["id"], "user:" + ticket["client_id"], "orders:board"):
            await sio.emit("ticket:updated", payload, room=room, namespace=namespace)
    except Exception:
        logger.exception("Error emitting ticket:updated for ticket %s", ticket.get("id"))


async def is_room_closed_for_sender(
    db: aiosqlite.Connection, project_id: str, room_id: str, sender_id: str,
) -> bool:
    """
    True si room_id es un chat de Soporte finalizado (resolved/closed) y quien intenta
    escribir es su dueno. El staff puede seguir escribiendo (p. ej. para reabrirlo).
    """
    ticket_id = ticket_id_from_room(room_id)
    if ticket_id is None:
        return False
    async with db.execute(
        "SELECT client_id, status FROM tickets WHERE id = ? AND project_id = ?",
        (ticket_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return False
    return row["client_id"] == sender_id and row["status"] in FINAL_STATUSES


async def register_room_message(
    db: aiosqlite.Connection,
    project_id: str,
    room_id: str,
    sender_id: str,
    sender_role: str,
    simulated_as: Optional[str] = None,
) -> None:
    """
    Llamar despues de guardar un mensaje. Si la sala es un chat de Soporte:
    - actualiza updated_at (la lista se ordena por actividad reciente)
    - si lo escribe el staff (agent/admin distinto del dueno, o un mensaje simulado
      como admin con /testadmin), registra la primera respuesta y pasa pending a open.
    Notifica con ticket:updated. No hace nada para otras salas.
    """
    ticket_id = ticket_id_from_room(room_id)
    if ticket_id is None:
        return

    try:
        async with db.execute(
            "SELECT client_id, status, staff_replied_at FROM tickets WHERE id = ? AND project_id = ?",
            (ticket_id, project_id),
        ) as cursor:
            row = await cursor.fetchone()
        if row is None:
            return

        is_staff_reply = (
            (sender_role in ("agent", "admin") and sender_id != row["client_id"])
            or simulated_as == "admin"
        )

        set_clauses = ["updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"]
        if is_staff_reply and row["staff_replied_at"] is None:
            set_clauses.append("staff_replied_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')")
        if is_staff_reply and row["status"] == "pending":
            set_clauses.append("status = 'open'")

        await db.execute(
            "UPDATE tickets SET " + ", ".join(set_clauses) + " WHERE id = ? AND project_id = ?",
            (ticket_id, project_id),
        )
        await db.commit()

        ticket = await fetch_ticket(db, project_id, ticket_id)
        if ticket is not None:
            await emit_ticket_updated(db, project_id, ticket)
    except Exception:
        logger.exception("Error registering message on ticket room %s", room_id)
