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

Las reglas (estados, transiciones, permisos y el orden de los codigos de error) viven en la maquina de estados
app/core/machines/ticket_machine.py. Este modulo solo las consulta y ejecuta los efectos (SQL y emits): las
constantes STATUSES, FINAL_STATUSES, ACTIVE_STATUSES, STAFF_SETTABLE_STATUSES y STAFF_STATUS_ORDER son alias de
solo lectura derivados de la maquina.
"""
import logging
from dataclasses import dataclass
from typing import List, Optional

import aiosqlite

from app.core.ids import new_message_id
from app.core.machines import ticket_machine as machine
from app.core.machines.engine import Denied
from app.core.machines.facts import (  # noqa: F401  (reexportados: otros modulos los importan de aqui)
    TICKET_ROOM_PREFIX,
    context_from_ticket,
    count_active_chats,
    load_ticket_context,
    ticket_id_from_room,
)
from app.sockets.server import sio

logger = logging.getLogger("suportum")

# Alias de solo lectura derivados de la maquina de estados (ticket_machine.py), la unica fuente de verdad.
STATUSES = frozenset(machine.statuses())
# Estados finales: el dueno ya no puede escribir y el chat libera su cupo de chats activos.
FINAL_STATUSES = machine.final_statuses()
ACTIVE_STATUSES = machine.active_statuses()
# "pending" solo se asigna automaticamente al crear.
STAFF_SETTABLE_STATUSES = machine.settable_statuses()
# Orden en que se muestran los estados que el staff puede asignar (ayuda de /changestatus).
STAFF_STATUS_ORDER = machine.order()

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


async def fetch_ticket(db: aiosqlite.Connection, project_id: str, ticket_id: str) -> Optional[dict]:
    async with db.execute(
        TICKET_SELECT + " WHERE t.id = ? AND t.project_id = ?",
        (ticket_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()
    return ticket_to_dict(row) if row is not None else None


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
    db: aiosqlite.Connection, project_id: str, ticket_id: str, status: str, actor_id: str,
    actor_role: str = "admin",
) -> Optional[dict]:
    """
    Cambia el estado de un chat de Soporte, deja la marca "Chat <estado>" en el chat y lo notifica
    (ticket:updated). Si el estado ya era ese, no cambia nada ni deja marca. Devuelve el ticket,
    o None si la maquina del ticket no lo permite (estado no asignable por el staff, o el chat no existe).
    `actor_role` es el rol de quien lo pide (hoy solo /changestatus, que es de admin).
    """
    current = await fetch_ticket(db, project_id, ticket_id)
    ctx = context_from_ticket(current, actor_id, actor_role)
    decision = machine.TICKET_MACHINE.fire(ctx.state, "set_status", ctx, {"status": status})
    if isinstance(decision, Denied) or current is None:
        return None
    if current["status"] == decision.target:
        return current
    await db.execute(
        "UPDATE tickets SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
        " WHERE id = ? AND project_id = ?",
        (decision.target, ticket_id, project_id),
    )
    await db.commit()
    await add_status_marker(db, project_id, ticket_id, decision.target, actor_id)
    ticket = await fetch_ticket(db, project_id, ticket_id)
    if ticket is not None:
        await emit_ticket_updated(db, project_id, ticket)
    return ticket


async def update_ticket_fields(
    db: aiosqlite.Connection,
    project_id: str,
    ticket_id: str,
    status: Optional[str] = None,
    agent_id: Optional[str] = None,
    clear_agent: bool = False,
    expected_agent_id: Optional[str] = None,
) -> Optional[dict]:
    """
    Unico UPDATE de estado y/o agente asignado de un ticket (siempre refresca updated_at), con commit.
    Lo usan PATCH /tickets/{id}, /assign y la desasignacion. Quien llama ya valido los valores. Devuelve el
    ticket o None. `agent_id=None` significa "sin cambio"; para dejar el ticket sin agente se pasa
    `clear_agent=True` (si vienen ambos, gana `agent_id`).
    `expected_agent_id` agrega la guarda `AND agent_id = ?` (cierra la carrera entre validar y escribir): si
    el agente asignado ya no es ese, el UPDATE afecta 0 filas, no se escribe nada y se devuelve None.
    """
    set_clauses: List[str] = []
    params: List[object] = []
    if status is not None:
        set_clauses.append("status = ?")
        params.append(status)
    if agent_id is not None:
        set_clauses.append("agent_id = ?")
        params.append(agent_id)
    elif clear_agent:
        set_clauses.append("agent_id = NULL")
    set_clauses.append("updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')")
    params.extend([ticket_id, project_id])
    where = " WHERE id = ? AND project_id = ?"
    if expected_agent_id is not None:
        where += " AND agent_id = ?"
        params.append(expected_agent_id)
    cursor = await db.execute("UPDATE tickets SET " + ", ".join(set_clauses) + where, tuple(params))
    affected = cursor.rowcount
    await cursor.close()
    await db.commit()
    if expected_agent_id is not None and affected == 0:
        return None
    return await fetch_ticket(db, project_id, ticket_id)


async def assign_ticket(
    db: aiosqlite.Connection, project_id: str, ticket_id: str, agent_id: str
) -> Optional[dict]:
    """Asigna el ticket a `agent_id`, sin tocar el estado, y lo notifica (ticket:updated). Devuelve el ticket."""
    ticket = await update_ticket_fields(db, project_id, ticket_id, agent_id=agent_id)
    if ticket is not None:
        await emit_ticket_updated(db, project_id, ticket)
    return ticket


@dataclass(frozen=True)
class UnassignOutcome:
    """Resultado de desasignar. `code` explica el fallo cuando `ok` es False; `ticket` viene si ok es True."""
    ok: bool
    code: str = ""
    ticket: Optional[dict] = None


async def _unassign_conflict(
    db: aiosqlite.Connection, project_id: str, ticket_id: str, actor_id: str, actor_role: str
) -> UnassignOutcome:
    """
    El UPDATE guardado afecto 0 filas: el ticket cambio entre validar y escribir. Se reevalua con el estado
    fresco: si ya no se puede (borrado, sin agente, ahora de otro, final) se devuelve ese codigo; si la maquina
    aun lo permitiria (otro agente fue asignado en medio) es un conflicto: TICKET_CHANGED. Sin cambios ni evento.
    """
    fresh = await fetch_ticket(db, project_id, ticket_id)
    ctx = context_from_ticket(fresh, actor_id, actor_role)
    decision = machine.TICKET_MACHINE.fire(ctx.state, "unassign", ctx)
    if isinstance(decision, Denied):
        return UnassignOutcome(False, decision.code)
    return UnassignOutcome(False, "TICKET_CHANGED")


async def unassign_ticket(
    db: aiosqlite.Connection, project_id: str, ticket_id: str, actor_id: str, actor_role: str
) -> UnassignOutcome:
    """
    Quita al agente asignado (agent_id = NULL) sin tocar el estado ni dejar marca, y notifica (ticket:updated).
    Las reglas son el evento `unassign` de la maquina del ticket, en orden y el primer fallo gana (ver
    backend/features/16-feature-ticket-unassign.md): FORBIDDEN (no es staff), NOT_FOUND (no existe o un agente no
    lo ve), NOT_ASSIGNED, FORBIDDEN (agente y el asignado es otro), TICKET_FINAL. Un fallo se devuelve como
    codigo, nunca se lanza.
    """
    ticket = await fetch_ticket(db, project_id, ticket_id)
    ctx = context_from_ticket(ticket, actor_id, actor_role)
    decision = machine.TICKET_MACHINE.fire(ctx.state, "unassign", ctx)
    if isinstance(decision, Denied):
        return UnassignOutcome(False, decision.code)
    # Guarda contra la carrera: solo desasigna si el agente sigue siendo el validado (ctx.agent_id).
    updated = await update_ticket_fields(
        db, project_id, ticket_id, clear_agent=True, expected_agent_id=ticket["agent_id"]
    )
    if updated is None:
        return await _unassign_conflict(db, project_id, ticket_id, actor_id, actor_role)
    await emit_ticket_updated(db, project_id, updated)
    return UnassignOutcome(True, "", updated)


async def list_assignees(db: aiosqlite.Connection, project_id: str) -> List[dict]:
    """
    Admins y agentes activos del proyecto a quienes se puede asignar (sin agentes con bloqueo vigente), admin
    primero y luego por nombre sin distinguir mayusculas. Solo id, username y role.
    """
    async with db.execute(
        "SELECT id, username, role FROM users"
        " WHERE project_id = ? AND is_active = 1 AND role IN ('admin', 'agent')"
        " AND NOT (role = 'agent' AND banned = 1"
        "          AND (banned_until IS NULL OR banned_until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))"
        " ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, lower(username), username",
        (project_id,),
    ) as cur:
        rows = await cur.fetchall()
    return [{"id": r[0], "username": r[1], "role": r[2]} for r in rows]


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
    True si room_id es un chat de Soporte en estado final (resolved/closed/refund) y quien intenta
    escribir es su dueno (evento `owner_message` de la maquina). El staff puede seguir escribiendo (p. ej. para
    reabrirlo).
    """
    ticket_id = ticket_id_from_room(room_id)
    if ticket_id is None:
        return False
    ctx = await load_ticket_context(db, project_id, ticket_id, sender_id, "client")
    if not ctx.exists:
        return False
    return not machine.TICKET_MACHINE.fire(ctx.state, "owner_message", ctx).ok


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
      como admin con /testadmin), registra la primera respuesta y, segun la maquina del ticket
      (evento staff_reply), pasa pending a open.
    Notifica con ticket:updated. No hace nada para otras salas.
    """
    ticket_id = ticket_id_from_room(room_id)
    if ticket_id is None:
        return

    try:
        async with db.execute(
            "SELECT client_id, agent_id, status, staff_replied_at FROM tickets WHERE id = ? AND project_id = ?",
            (ticket_id, project_id),
        ) as cursor:
            row = await cursor.fetchone()
        if row is None:
            return

        is_staff_reply = (
            (sender_role in ("agent", "admin") and sender_id != row["client_id"])
            or simulated_as == "admin"
        )

        # La maquina decide el estado siguiente: pending pasa a open con la respuesta del staff.
        ctx = context_from_ticket(row, sender_id, sender_role, is_staff_reply)
        decision = machine.TICKET_MACHINE.fire(ctx.state, "staff_reply", ctx)

        set_clauses = ["updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"]
        params: List[object] = []
        if is_staff_reply and row["staff_replied_at"] is None:
            set_clauses.append("staff_replied_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')")
        if not isinstance(decision, Denied) and decision.target != row["status"]:
            set_clauses.append("status = ?")
            params.append(decision.target)

        await db.execute(
            "UPDATE tickets SET " + ", ".join(set_clauses) + " WHERE id = ? AND project_id = ?",
            tuple(params) + (ticket_id, project_id),
        )
        await db.commit()

        ticket = await fetch_ticket(db, project_id, ticket_id)
        if ticket is not None:
            await emit_ticket_updated(db, project_id, ticket)
    except Exception:
        logger.exception("Error registering message on ticket room %s", room_id)
