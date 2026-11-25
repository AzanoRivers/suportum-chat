"""
Servicio del Buzon (chats directos, feature 18).

Una conversacion directa es una fila de `direct_chats` (una por pareja, `room_id` = `direct:<min>:<max>`) con una
fila de `direct_chat_members` por participante (oculto, ultima lectura, no leidos). Los mensajes viven en `messages`
como en cualquier sala. Las REGLAS (quien abre, escribe, cierra, borra, lee) son de la maquina
app/core/machines/direct_machine.py; este modulo carga los hechos (facts.py), consulta la maquina y ejecuta los
efectos: SQL y emits. Toda consulta filtra por project_id.

Eventos que emite (al sala personal `user:<id>` de cada participante, nunca a la sala del chat):
  direct:updated  { chat }   resumen de la conversacion VISTO POR ESE usuario: mensaje nuevo, cierre, reapertura,
                             lectura (otras pestanas), reaparicion tras borrarla
  direct:removed  { id, room_id }   el usuario la borro para si (sus otras pestanas la quitan)
Todo emit es best-effort: nunca lanza.
"""
import logging
import unicodedata
import uuid
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence, Tuple

import aiosqlite

from app.core.bans import active_ban
from app.core.ids import new_message_id
from app.core.machines import direct_machine as dm
from app.core.machines.engine import Denied
from app.core.machines.facts import DIRECT_ROOM_PREFIX, load_direct_context
from app.core.tickets import SYSTEM_CONTENT_TYPE, SYSTEM_IDENTITY
from app.core.utils import now_iso
from app.sockets.connections import connected
from app.sockets.server import sio

logger = logging.getLogger("suportum")

# Bloqueo vigente de la otra cuenta (mismo criterio que BAN_SELECT_SQL de bans.py, sobre el alias `u`).
_OTHER_BANNED_SQL = (
    "CASE WHEN u.banned = 1 AND (u.banned_until IS NULL OR u.banned_until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
    " THEN 1 ELSE 0 END"
)

_SUMMARY_SELECT = (
    "SELECT c.id, c.room_id, c.status, c.opened_by, c.created_at, c.closed_by, c.closed_at,"
    " c.last_message_at, c.last_message_sender_id, c.last_message_preview, c.last_message_type,"
    " m.unread_count, m.hidden_at, u.id, u.username, u.role, u.is_active, " + _OTHER_BANNED_SQL +
    " FROM direct_chat_members m"
    " JOIN direct_chats c ON c.id = m.chat_id"
    " JOIN users u ON u.project_id = c.project_id"
    "  AND u.id = CASE WHEN c.user_a = m.user_id THEN c.user_b ELSE c.user_a END"
    " WHERE c.project_id = ? AND m.user_id = ?"
)
_ORDER_RECENT = " ORDER BY COALESCE(c.last_message_at, c.created_at) DESC, c.id"

# Largo maximo de la busqueda de usuarios y tope de resultados.
SEARCH_MAX_LENGTH = 40
SEARCH_MAX_RESULTS = 10


@dataclass(frozen=True)
class MemberChat:
    """Una conversacion vista por uno de sus participantes."""
    id: str
    room_id: str
    status: str
    user_a: str
    user_b: str
    opened_by: str
    hidden: bool
    unread_count: int

    def other_id(self, user_id: str) -> str:
        return self.user_b if user_id == self.user_a else self.user_a


@dataclass(frozen=True)
class DirectOutcome:
    """Resultado de una operacion. `code` explica el fallo cuando `ok` es False. `chat` es el resumen del actor."""
    ok: bool
    code: str = ""
    chat: Optional[Dict[str, Any]] = None
    created: bool = False


def room_id_for(user_x: str, user_y: str) -> str:
    """Sala canonica de la pareja: `direct:<min>:<max>` (orden de texto)."""
    first, second = sorted((user_x, user_y))
    return DIRECT_ROOM_PREFIX + first + ":" + second


def preview_of(content: str, content_type: str) -> Optional[str]:
    """Vista previa del ultimo mensaje (80 caracteres). NULL si es solo una imagen o no hay texto."""
    if content_type == "image":
        return None
    text = " ".join((content or "").split())
    return text[: dm.PREVIEW_MAX_LENGTH] if text else None


# ---------------------------------------------------------------------------
# Lecturas
# ---------------------------------------------------------------------------

def _member_chat(row: Any) -> MemberChat:
    return MemberChat(
        id=row[0], room_id=row[1], status=row[2], user_a=row[3], user_b=row[4], opened_by=row[5],
        hidden=row[6] is not None, unread_count=row[7],
    )


_MEMBER_SELECT = (
    "SELECT c.id, c.room_id, c.status, c.user_a, c.user_b, c.opened_by, m.hidden_at, m.unread_count"
    " FROM direct_chats c JOIN direct_chat_members m ON m.chat_id = c.id AND m.user_id = ?"
    " WHERE c.project_id = ? AND "
)


async def get_member_chat(
    db: aiosqlite.Connection, project_id: str, room_id: str, user_id: str,
) -> Optional[MemberChat]:
    """La conversacion de `room_id` si `user_id` es participante, o None (no existe, es de otro proyecto o ajena)."""
    try:
        async with db.execute(_MEMBER_SELECT + "c.room_id = ?", (user_id, project_id, room_id)) as cursor:
            row = await cursor.fetchone()
    except Exception:
        logger.exception("Error reading direct chat for room %s", room_id)
        return None
    return _member_chat(row) if row is not None else None


async def get_member_chat_by_id(
    db: aiosqlite.Connection, project_id: str, chat_id: str, user_id: str,
) -> Optional[MemberChat]:
    """Igual que `get_member_chat` pero por id de conversacion."""
    async with db.execute(_MEMBER_SELECT + "c.id = ?", (user_id, project_id, chat_id)) as cursor:
        row = await cursor.fetchone()
    return _member_chat(row) if row is not None else None


def _summary(row: Any) -> Dict[str, Any]:
    return {
        "id": row[0],
        "room_id": row[1],
        "status": row[2],
        "opened_by": row[3],
        "created_at": row[4],
        "closed_by": row[5],
        "closed_at": row[6],
        "last_message_at": row[7],
        "last_message_sender_id": row[8],
        "last_message_preview": row[9],
        "last_message_type": row[10],
        "unread_count": row[11],
        "other": {
            "id": row[13],
            "username": row[14],
            "role": row[15],
            "is_active": row[16] == 1,
            "banned": row[17] == 1,
        },
    }


async def list_chats(db: aiosqlite.Connection, project_id: str, user_id: str) -> List[Dict[str, Any]]:
    """Las conversaciones del usuario que no tiene ocultas, de la mas reciente a la mas vieja. Sin paginar."""
    async with db.execute(
        _SUMMARY_SELECT + " AND m.hidden_at IS NULL" + _ORDER_RECENT, (project_id, user_id),
    ) as cursor:
        rows = await cursor.fetchall()
    return [_summary(r) for r in rows]


async def chat_summary(
    db: aiosqlite.Connection, project_id: str, chat_id: str, user_id: str, include_hidden: bool = False,
) -> Optional[Dict[str, Any]]:
    """Resumen de una conversacion visto por `user_id`, o None si no es participante (o la tiene oculta)."""
    sql = _SUMMARY_SELECT + " AND c.id = ?" + ("" if include_hidden else " AND m.hidden_at IS NULL")
    async with db.execute(sql, (project_id, user_id, chat_id)) as cursor:
        row = await cursor.fetchone()
    return _summary(row) if row is not None else None


async def direct_recipients(db: aiosqlite.Connection, project_id: str, room_id: str, sender_id: str) -> List[str]:
    """
    Participantes que deben recibir el aviso de un mensaje: el otro miembro de la conversacion, solo si su cuenta
    esta activa y no tiene un bloqueo vigente. Sin conversacion no hay nadie. Nunca incluye al remitente.
    """
    try:
        async with db.execute(
            "SELECT m.user_id FROM direct_chat_members m"
            " JOIN direct_chats c ON c.id = m.chat_id"
            " JOIN users u ON u.project_id = c.project_id AND u.id = m.user_id"
            " WHERE c.project_id = ? AND c.room_id = ? AND m.user_id != ? AND u.is_active = 1",
            (project_id, room_id, sender_id),
        ) as cursor:
            rows = await cursor.fetchall()
        return [r[0] for r in rows if await active_ban(db, project_id, r[0], fail_closed=False) is None]
    except Exception:
        logger.exception("Error resolving direct recipients for %s", room_id)
        return []


# ---------------------------------------------------------------------------
# Emits (best-effort)
# ---------------------------------------------------------------------------

async def _namespace(db: aiosqlite.Connection, project_id: str) -> Optional[str]:
    async with db.execute("SELECT api_key FROM projects WHERE id = ? AND is_active = 1", (project_id,)) as cursor:
        row = await cursor.fetchone()
    return "/" + row[0] if row is not None else None


async def emit_direct_updated(
    db: aiosqlite.Connection,
    project_id: str,
    chat_id: str,
    only: Optional[Sequence[str]] = None,
    namespace: Optional[str] = None,
) -> None:
    """
    Emite `direct:updated { chat }` a la sala personal de cada participante (o solo de `only`), con el resumen visto
    por ese participante. A quien la tiene oculta no se le emite. Nunca lanza.
    """
    try:
        ns = namespace or await _namespace(db, project_id)
        if ns is None:
            return
        async with db.execute(
            "SELECT m.user_id FROM direct_chat_members m JOIN direct_chats c ON c.id = m.chat_id"
            " WHERE c.project_id = ? AND c.id = ?",
            (project_id, chat_id),
        ) as cursor:
            members = [r[0] for r in await cursor.fetchall()]
        for user_id in members:
            if only is not None and user_id not in only:
                continue
            summary = await chat_summary(db, project_id, chat_id, user_id)
            if summary is not None:
                await sio.emit("direct:updated", {"chat": summary}, room="user:" + user_id, namespace=ns)
    except Exception:
        logger.exception("Error emitting direct:updated for chat %s", chat_id)


async def _add_marker(
    db: aiosqlite.Connection, project_id: str, room_id: str, actor_id: str, marker: str, namespace: Optional[str],
) -> None:
    """
    Deja en el chat la marca de sistema (cerrado o reabierto): un mensaje content_type=system, con el actor solo
    para trazabilidad (a los demas se les muestra la identidad de sistema). No cuenta como ultimo mensaje ni como
    no leido. Nunca lanza.
    """
    try:
        msg_id = new_message_id()
        await db.execute(
            "INSERT INTO messages (id, project_id, room_id, sender_id, content, content_type)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (msg_id, project_id, room_id, actor_id, marker, SYSTEM_CONTENT_TYPE),
        )
        await db.commit()
        if namespace is None:
            return
        async with db.execute("SELECT created_at FROM messages WHERE id = ?", (msg_id,)) as cursor:
            row = await cursor.fetchone()
        await sio.emit(
            "message:new",
            {
                "id": msg_id, "room_id": room_id, **SYSTEM_IDENTITY, "content": marker,
                "content_type": SYSTEM_CONTENT_TYPE, "created_at": row[0] if row else "",
            },
            room=room_id,
            namespace=namespace,
        )
    except Exception:
        logger.exception("Error adding direct chat marker for room %s", room_id)


# ---------------------------------------------------------------------------
# Abrir u obtener
# ---------------------------------------------------------------------------

async def _find_chat_id(db: aiosqlite.Connection, project_id: str, room_id: str) -> Optional[Tuple[str, str]]:
    async with db.execute(
        "SELECT id, status FROM direct_chats WHERE project_id = ? AND room_id = ?", (project_id, room_id),
    ) as cursor:
        row = await cursor.fetchone()
    return (row[0], row[1]) if row is not None else None


async def open_chat(
    db: aiosqlite.Connection, project_id: str, opener_id: str, opener_role: str, target_id: str,
) -> DirectOutcome:
    """
    Abre u obtiene la conversacion de la pareja (idempotente). Las reglas son el evento `open` de la maquina:
    solo staff, la cuenta debe existir en el proyecto, no uno mismo, activa y sin bloqueo. Si ya existe se devuelve
    tal cual (sin importar si esta cerrada) y reaparece para quien la abre si la tenia oculta. Nunca lanza.
    """
    async with db.execute(
        "SELECT id, is_active FROM users WHERE project_id = ? AND id = ?", (project_id, target_id),
    ) as cursor:
        target = await cursor.fetchone()
    target_exists = target is not None
    banned = target_exists and await active_ban(db, project_id, target_id, fail_closed=False) is not None
    room_id = room_id_for(opener_id, target_id)
    existing = await _find_chat_id(db, project_id, room_id) if target_exists else None

    decision = dm.can_open(
        opener_role,
        target_exists=target_exists,
        same_project=target_exists,
        is_self=opener_id == target_id,
        target_active=target_exists and target[1] == 1,
        target_banned=banned,
        existing_status=existing[1] if existing is not None else None,
    )
    if isinstance(decision, Denied):
        return DirectOutcome(False, decision.code)

    created = existing is None
    if created:
        user_a, user_b = sorted((opener_id, target_id))
        await db.execute(
            "INSERT OR IGNORE INTO direct_chats (id, project_id, user_a, user_b, room_id, opened_by)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (str(uuid.uuid4()), project_id, user_a, user_b, room_id, opener_id),
        )
        existing = await _find_chat_id(db, project_id, room_id)
        if existing is None:
            return DirectOutcome(False, "INTERNAL_ERROR")
        for member in (opener_id, target_id):
            await db.execute(
                "INSERT OR IGNORE INTO direct_chat_members (chat_id, user_id) VALUES (?, ?)", (existing[0], member),
            )
    else:
        await db.execute(
            "UPDATE direct_chat_members SET hidden_at = NULL WHERE chat_id = ? AND user_id = ?",
            (existing[0], opener_id),
        )
    await db.commit()
    summary = await chat_summary(db, project_id, existing[0], opener_id)
    return DirectOutcome(summary is not None, "" if summary is not None else "INTERNAL_ERROR", summary, created)


# ---------------------------------------------------------------------------
# Cerrar y reabrir
# ---------------------------------------------------------------------------

async def change_status(
    db: aiosqlite.Connection, project_id: str, room_id: str, actor_id: str, actor_role: str, event: str,
) -> DirectOutcome:
    """
    Cierra (`event="close"`) o reabre (`event="reopen"`) la conversacion de `room_id`. La decision es de la maquina
    (solo staff participante, y la conversacion debe estar abierta o cerrada segun el caso). Deja la marca de
    sistema en el chat y emite `direct:updated` a quienes no la tienen oculta. Un fallo se devuelve como codigo.
    """
    if event not in ("close", "reopen"):
        return DirectOutcome(False, "VALIDATION_ERROR")
    ctx = await load_direct_context(db, project_id, room_id, actor_id, actor_role)
    decision = dm.DIRECT_MACHINE.fire(ctx.state, event, ctx)
    if isinstance(decision, Denied):
        return DirectOutcome(False, decision.code)

    closing = event == "close"
    cursor = await db.execute(
        "UPDATE direct_chats SET status = ?, closed_by = ?, closed_at = ? WHERE project_id = ? AND room_id = ?"
        " AND status = ?",
        (
            dm.CLOSED if closing else dm.OPEN, actor_id if closing else None, now_iso() if closing else None,
            project_id, room_id, dm.OPEN if closing else dm.CLOSED,
        ),
    )
    changed = cursor.rowcount
    await cursor.close()
    await db.commit()
    if changed == 0:
        return DirectOutcome(False, "DIRECT_CLOSED" if closing else "DIRECT_NOT_CLOSED")

    namespace = await _namespace(db, project_id)
    await _add_marker(db, project_id, room_id, actor_id, dm.MARKER_CLOSED if closing else dm.MARKER_REOPENED, namespace)
    found = await _find_chat_id(db, project_id, room_id)
    summary = None
    if found is not None:
        await emit_direct_updated(db, project_id, found[0], namespace=namespace)
        summary = await chat_summary(db, project_id, found[0], actor_id, include_hidden=True)
    return DirectOutcome(True, "", summary)


# ---------------------------------------------------------------------------
# Borrar para mi (ocultar) y leer
# ---------------------------------------------------------------------------

async def hide_chat(db: aiosqlite.Connection, project_id: str, chat: MemberChat, user_id: str) -> DirectOutcome:
    """
    "Borrar para mi": la oculta solo para `user_id` (el otro la sigue viendo) y deja sus no leidos en 0. Reaparece
    cuando el otro escribe de nuevo, o cuando el staff la vuelve a abrir. Idempotente. Saca a su socket de la sala.
    """
    decision = dm.can_delete(True, chat.status)
    if isinstance(decision, Denied):
        return DirectOutcome(False, decision.code)
    stamp = now_iso()
    await db.execute(
        "UPDATE direct_chat_members SET hidden_at = COALESCE(hidden_at, ?), unread_count = 0, last_read_at = ?"
        " WHERE chat_id = ? AND user_id = ?",
        (stamp, stamp, chat.id, user_id),
    )
    await db.commit()
    try:
        namespace = await _namespace(db, project_id)
        if namespace is not None:
            sid = connected.get(namespace, {}).get(user_id)
            if sid:
                await sio.leave_room(sid, chat.room_id, namespace=namespace)
            await sio.emit(
                "direct:removed", {"id": chat.id, "room_id": chat.room_id}, room="user:" + user_id, namespace=namespace,
            )
    except Exception:
        logger.exception("Error emitting direct:removed for chat %s", chat.id)
    return DirectOutcome(True)


async def mark_read(
    db: aiosqlite.Connection, project_id: str, chat: MemberChat, user_id: str, emit: bool = True,
) -> DirectOutcome:
    """Pone en 0 los no leidos de `user_id` y guarda la fecha de lectura. Con `emit` avisa a sus pestanas."""
    decision = dm.can_read(True, chat.hidden, chat.status)
    if isinstance(decision, Denied):
        return DirectOutcome(False, decision.code)
    await db.execute(
        "UPDATE direct_chat_members SET unread_count = 0, last_read_at = ? WHERE chat_id = ? AND user_id = ?",
        (now_iso(), chat.id, user_id),
    )
    await db.commit()
    if emit:
        await emit_direct_updated(db, project_id, chat.id, only=[user_id])
    summary = await chat_summary(db, project_id, chat.id, user_id)
    return DirectOutcome(True, "", summary)


# ---------------------------------------------------------------------------
# Mensajes
# ---------------------------------------------------------------------------

async def register_direct_message(
    db: aiosqlite.Connection,
    project_id: str,
    room_id: str,
    sender_id: str,
    content: str,
    content_type: str,
    created_at: Optional[str] = None,
    unread_skip: Optional[str] = None,
) -> Optional[str]:
    """
    Llamar despues de guardar un mensaje en una sala directa. Actualiza el ultimo mensaje de la conversacion, suma un
    no leido al otro participante y la des-oculta para ambos (reaparece). Las marcas de sistema no cuentan.
    `sender_id` es quien figura como autor del ultimo mensaje (puede ser una identidad simulada, `sim:user`).
    `unread_skip` es el participante que NO suma un no leido (por defecto el propio autor): con un mensaje simulado
    de /testnotify es una identidad que no es participante, asi que los dos lo reciben.
    Devuelve el id de la conversacion, o None si no hay (el mensaje queda en `messages` igual).
    """
    if content_type == SYSTEM_CONTENT_TYPE or not room_id.startswith(DIRECT_ROOM_PREFIX):
        return None
    try:
        found = await _find_chat_id(db, project_id, room_id)
        if found is None:
            return None
        chat_id = found[0]
        await db.execute(
            "UPDATE direct_chats SET last_message_at = COALESCE(?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),"
            " last_message_sender_id = ?, last_message_preview = ?, last_message_type = ?"
            " WHERE id = ? AND project_id = ?",
            (created_at, sender_id, preview_of(content, content_type), content_type, chat_id, project_id),
        )
        await db.execute(
            "UPDATE direct_chat_members SET unread_count = unread_count + 1 WHERE chat_id = ? AND user_id != ?",
            (chat_id, unread_skip if unread_skip is not None else sender_id),
        )
        await db.execute("UPDATE direct_chat_members SET hidden_at = NULL WHERE chat_id = ?", (chat_id,))
        await db.commit()
        return chat_id
    except Exception:
        logger.exception("Error registering direct message on room %s", room_id)
        return None


async def refresh_last_message(db: aiosqlite.Connection, project_id: str, room_id: str) -> Optional[str]:
    """
    Recalcula el ultimo mensaje de la conversacion (tras borrar un mensaje) y devuelve su id. Sin mensajes que no
    sean de sistema queda en NULL.
    """
    try:
        found = await _find_chat_id(db, project_id, room_id)
        if found is None:
            return None
        async with db.execute(
            "SELECT created_at, sender_id, content, content_type FROM messages"
            " WHERE project_id = ? AND room_id = ? AND content_type != 'system'"
            " ORDER BY created_at DESC, id DESC LIMIT 1",
            (project_id, room_id),
        ) as cursor:
            last = await cursor.fetchone()
        await db.execute(
            "UPDATE direct_chats SET last_message_at = ?, last_message_sender_id = ?, last_message_preview = ?,"
            " last_message_type = ? WHERE id = ? AND project_id = ?",
            (
                last[0] if last else None, last[1] if last else None,
                preview_of(last[2], last[3]) if last else None, last[3] if last else None, found[0], project_id,
            ),
        )
        await db.commit()
        return found[0]
    except Exception:
        logger.exception("Error refreshing last message for room %s", room_id)
        return None


# ---------------------------------------------------------------------------
# Busqueda de usuarios para iniciar un chat
# ---------------------------------------------------------------------------

def normalize_query(q: str) -> str:
    """Minusculas, sin acentos y con los espacios colapsados (igual que la busqueda del frontend)."""
    decomposed = unicodedata.normalize("NFD", q)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(stripped.lower().split())


def escape_like(text: str) -> str:
    """Escapa `\\`, `%` y `_` para usar el texto literal dentro de LIKE ... ESCAPE '\\'."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def search_users(
    db: aiosqlite.Connection, project_id: str, viewer_id: str, query: str,
) -> List[Dict[str, Any]]:
    """
    Hasta SEARCH_MAX_RESULTS usuarios activos del proyecto cuyo nombre de usuario contiene `query` (ya validada: 1 a
    SEARCH_MAX_LENGTH caracteres), sin el propio usuario, en orden alfabetico, marcando los bloqueados.
    """
    pattern = "%" + escape_like(normalize_query(query)) + "%"
    async with db.execute(
        "SELECT u.id, u.username, u.role, " + _OTHER_BANNED_SQL + " FROM users u"
        " WHERE u.project_id = ? AND u.is_active = 1 AND u.id != ? AND lower(u.username) LIKE ? ESCAPE '\\'"
        " ORDER BY lower(u.username), u.username LIMIT ?",
        (project_id, viewer_id, pattern, SEARCH_MAX_RESULTS),
    ) as cursor:
        rows = await cursor.fetchall()
    return [{"id": r[0], "username": r[1], "role": r[2], "banned": r[3] == 1} for r in rows]
