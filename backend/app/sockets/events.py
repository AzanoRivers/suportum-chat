"""
Socket.IO event handlers para Suportum.

Todos los handlers usan namespace="*" para soportar un namespace por proyecto
(el namespace equivale al api_key del proyecto: /<api_key>).

El objeto sio se importa desde app.sockets.server para que python-socketio
registre los handlers en la misma instancia que monta el ASGI app.
"""
import asyncio
import logging
import re
import uuid
from typing import Optional

_ROOM_ID_RE = re.compile(r"^[a-zA-Z0-9_:\-]{1,100}$")

# Limite de message:load_more por usuario: evita barrer el historial en bucle.
HISTORY_LOAD_MORE_RATE_MAX = 30
HISTORY_LOAD_MORE_RATE_WINDOW = 60

from app.sockets.server import sio
from app.core.auth import decode_token
from app.core.project import get_project_by_api_key
from app.core.bans import (
    MAX_REASON_LENGTH, active_ban, ban_user, clean_reason, get_user_by_id, is_active_admin, is_banned_agent, unban_user,
)
from app.core.chat_commands import (
    parse_ban_args, parse_delay, parse_unban_args, resolve_command, simulated_identity,
)
from app.core.ids import new_message_id
from app.core.history import HISTORY_PAGE_SIZE, fetch_history as _fetch_history
from app.core.notifications import emit_ban_state, emit_message_notify
from app.core.tickets import (
    STAFF_STATUS_ORDER,
    is_room_closed_for_sender,
    register_room_message,
    set_ticket_status,
    ticket_id_from_room,
)
from app.core.rate_limit import check_rate_limit
from app.config import settings
from app.database import get_db
from app.sockets.rooms import validate_room_access
from app.sockets.connections import evict_from_rooms

logger = logging.getLogger("suportum")

# Mapping namespace -> {user_id: sid} para poder buscar el sid de un usuario
# activo al abrir una sala directa. Se actualiza en connect y disconnect. Vive en
# sockets/connections.py para compartirlo con core/notifications.py (aviso del chat general).
from app.sockets.connections import connected as _connected


# ---------------------------------------------------------------------------
# Helpers internos
# ---------------------------------------------------------------------------

async def _emit_error(sid: str, code: str, namespace: str) -> None:
    """Emite un error de Socket.IO sin campo message (R2)."""
    await sio.emit("error", {"code": code}, to=sid, namespace=namespace)


# ---------------------------------------------------------------------------
# connect
# ---------------------------------------------------------------------------

@sio.on("connect", namespace="*")
async def on_connect(namespace: str, sid: str, environ: dict, auth: Optional[dict] = None) -> bool:
    """
    Valida el token JWT y el api_key del namespace.
    Retorna False para rechazar la conexion.
    """
    if not auth or not isinstance(auth, dict) or "token" not in auth:
        await _emit_error(sid, "AUTH_MISSING_TOKEN", namespace)
        return False

    api_key = namespace.lstrip("/")

    db = await get_db()

    project = await get_project_by_api_key(api_key, db)
    if project is None:
        await _emit_error(sid, "PROJECT_NOT_FOUND", namespace)
        return False

    try:
        payload = decode_token(auth["token"])
    except Exception:
        await _emit_error(sid, "AUTH_TOKEN_INVALID", namespace)
        return False

    if payload.get("project_id") != project["id"]:
        await _emit_error(sid, "FORBIDDEN", namespace)
        return False

    user_id: str = payload.get("sub", "")
    role: str = payload.get("role", "client")

    # Un agente bloqueado no puede hacer absolutamente nada: no se le une a la sala general. Sigue conectado y por su
    # sala personal le llega su estado de bloqueo (user:ban) para mostrarle el aviso.
    banned_agent = await is_banned_agent(db, project["id"], user_id, role)

    await sio.save_session(
        sid,
        {
            "user_id": user_id,
            "project_id": project["id"],
            "role": role,
            "namespace": namespace,
            "rooms": [] if banned_agent else ["general"],
        },
        namespace=namespace,
    )

    # Registrar sid del usuario para poder buscarlo en direct:open
    if namespace not in _connected:
        _connected[namespace] = {}
    _connected[namespace][user_id] = sid

    if not banned_agent:
        await sio.enter_room(sid, "general", namespace=namespace)
    # Sala personal: recibe ticket:updated de sus chats de Soporte aunque no este en la sala del chat.
    await sio.enter_room(sid, "user:" + user_id, namespace=namespace)

    logger.info(
        "Socket connected: sid=%s user=%s project=%s role=%s",
        sid, user_id, project["id"], role,
    )
    return True


# ---------------------------------------------------------------------------
# disconnect
# ---------------------------------------------------------------------------

@sio.on("disconnect", namespace="*")
async def on_disconnect(namespace: str, sid: str) -> None:
    """
    Al desconectar, envia typing stop a todos los rooms donde el usuario estaba activo.
    """
    # Limpiar _connected antes de intentar leer la sesion (garantiza limpieza aunque falle get_session)
    ns_map = _connected.get(namespace, {})
    for uid, mapped_sid in list(ns_map.items()):
        if mapped_sid == sid:
            ns_map.pop(uid, None)
            break

    try:
        session = await sio.get_session(sid, namespace=namespace)
    except Exception:
        return

    if not session:
        return

    user_id: str = session.get("user_id", "")
    active_rooms = session.get("rooms", [])

    db = await get_db()

    username = await _fetch_username(user_id, session.get("project_id", ""), db)

    for room_id in active_rooms:
        try:
            await sio.emit(
                "typing",
                {"room_id": room_id, "username": username, "active": False},
                room=room_id,
                skip_sid=sid,
                namespace=namespace,
            )
        except Exception:
            logger.exception("Error emitting typing stop on disconnect for room %s", room_id)

    logger.info("Socket disconnected: sid=%s user=%s", sid, user_id)


# ---------------------------------------------------------------------------
# room:join
# ---------------------------------------------------------------------------

@sio.on("room:join", namespace="*")
async def on_room_join(namespace: str, sid: str, data: dict) -> None:
    session = await sio.get_session(sid, namespace=namespace)
    if not session:
        await _emit_error(sid, "AUTH_MISSING_TOKEN", namespace)
        return

    room_id: Optional[str] = data.get("room_id") if isinstance(data, dict) else None
    if not room_id:
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    if not _ROOM_ID_RE.match(room_id):
        await _emit_error(sid, "INVALID_ROOM_ID", namespace)
        return

    user_id: str = session["user_id"]
    project_id: str = session["project_id"]
    role: str = session["role"]

    db = await get_db()

    # Un agente bloqueado no puede hacer absolutamente nada, tampoco leer salas ni historial.
    if await is_banned_agent(db, project_id, user_id, role):
        await _emit_error(sid, "USER_BANNED", namespace)
        return

    has_access = await validate_room_access(project_id, user_id, role, room_id, db)
    if not has_access:
        await _emit_error(sid, "FORBIDDEN_ROOM", namespace)
        return

    await sio.enter_room(sid, room_id, namespace=namespace)

    active_rooms = session.get("rooms", [])
    if room_id not in active_rooms:
        active_rooms.append(room_id)
        session["rooms"] = active_rooms
        await sio.save_session(sid, session, namespace=namespace)

    # Historial: ultima pagina de mensajes, enviada solo al sid que hizo join (R5).
    # has_more indica si hay mensajes mas viejos pidiendolos con message:load_more.
    messages, has_more = await _fetch_history(project_id, room_id, db, limit=HISTORY_PAGE_SIZE)
    await sio.emit(
        "message:history",
        {"room_id": room_id, "messages": messages, "has_more": has_more},
        to=sid,
        namespace=namespace,
    )

    logger.info(
        "room:join user=%s project=%s room=%s",
        user_id, project_id, room_id,
    )


# ---------------------------------------------------------------------------
# message:load_more (paginacion hacia atras del historial)
# ---------------------------------------------------------------------------

@sio.on("message:load_more", namespace="*")
async def on_message_load_more(namespace: str, sid: str, data: dict) -> None:
    session = await sio.get_session(sid, namespace=namespace)
    if not session:
        await _emit_error(sid, "AUTH_MISSING_TOKEN", namespace)
        return

    if not isinstance(data, dict):
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    room_id: Optional[str] = data.get("room_id")
    before_id: Optional[str] = data.get("before_id")
    if not room_id or not isinstance(before_id, str) or not before_id:
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    if not _ROOM_ID_RE.match(room_id):
        await _emit_error(sid, "INVALID_ROOM_ID", namespace)
        return

    user_id: str = session["user_id"]
    project_id: str = session["project_id"]
    role: str = session["role"]

    if not check_rate_limit("more:" + user_id, HISTORY_LOAD_MORE_RATE_MAX, HISTORY_LOAD_MORE_RATE_WINDOW):
        await _emit_error(sid, "RATE_LIMITED", namespace)
        return

    db = await get_db()

    # Un agente bloqueado no puede hacer absolutamente nada, tampoco leer salas ni historial.
    if await is_banned_agent(db, project_id, user_id, role):
        await _emit_error(sid, "USER_BANNED", namespace)
        return

    has_access = await validate_room_access(project_id, user_id, role, room_id, db)
    if not has_access:
        await _emit_error(sid, "FORBIDDEN_ROOM", namespace)
        return

    messages, has_more = await _fetch_history(
        project_id, room_id, db, limit=HISTORY_PAGE_SIZE, before_id=before_id,
    )
    await sio.emit(
        "message:history_more",
        {"room_id": room_id, "messages": messages, "has_more": has_more},
        to=sid,
        namespace=namespace,
    )


# ---------------------------------------------------------------------------
# room:leave
# ---------------------------------------------------------------------------

@sio.on("room:leave", namespace="*")
async def on_room_leave(namespace: str, sid: str, data: dict) -> None:
    session = await sio.get_session(sid, namespace=namespace)
    if not session:
        return

    room_id: Optional[str] = data.get("room_id") if isinstance(data, dict) else None
    if not room_id:
        return

    await sio.leave_room(sid, room_id, namespace=namespace)

    active_rooms = session.get("rooms", [])
    if room_id in active_rooms:
        active_rooms.remove(room_id)
        session["rooms"] = active_rooms
        await sio.save_session(sid, session, namespace=namespace)

    logger.info(
        "room:leave user=%s room=%s",
        session.get("user_id", "-"), room_id,
    )


# ---------------------------------------------------------------------------
# message:send
# ---------------------------------------------------------------------------

@sio.on("message:send", namespace="*")
async def on_message_send(namespace: str, sid: str, data: dict) -> None:
    session = await sio.get_session(sid, namespace=namespace)
    if not session:
        await _emit_error(sid, "AUTH_MISSING_TOKEN", namespace)
        return

    user_id: str = session["user_id"]
    project_id: str = session["project_id"]
    role: str = session["role"]

    if not check_rate_limit("msg:" + user_id, settings.SOCKET_MSG_RATE_MAX, settings.SOCKET_MSG_RATE_WINDOW):
        await _emit_error(sid, "RATE_LIMITED", namespace)
        return

    if not isinstance(data, dict):
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    room_id: Optional[str] = data.get("room_id")
    content: str = data.get("content", "")
    content_type: str = data.get("content_type", "text")

    if not room_id:
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    if content_type not in ("text", "image", "text+image"):
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    if len(content) > 4000:
        await _emit_error(sid, "MESSAGE_TOO_LONG", namespace)
        return

    db = await get_db()

    has_access = await validate_room_access(project_id, user_id, role, room_id, db)
    if not has_access:
        await _emit_error(sid, "FORBIDDEN_ROOM", namespace)
        return

    # Bloqueado (/ban): no puede enviar en ninguna sala, general, directa ni de Soporte.
    if await active_ban(db, project_id, user_id) is not None:
        await _emit_error(sid, "USER_BANNED", namespace)
        return

    # Comandos de chat (/test, /changestatus, ...): solo los resuelve el servidor y solo para
    # roles autorizados. Si no aplica, el texto se envia literal.
    simulated_as: Optional[str] = None
    command = None
    if content_type == "text":
        resolved = resolve_command(content, role)
        if resolved is not None:
            command, content = resolved
            simulated_as = command.simulate_as

    # Las acciones (/changestatus) no envian mensaje, asi que tampoco las frena el cierre del chat.
    if command is not None and command.action:
        await _run_action_command(sid, namespace, db, project_id, user_id, room_id, command.name, content)
        return

    # Un chat de Soporte resuelto/cerrado no admite mas mensajes de su dueno.
    if await is_room_closed_for_sender(db, project_id, room_id, user_id):
        await _emit_error(sid, "TICKET_CLOSED", namespace)
        return

    if command is not None and command.delayed:
        seconds, content = parse_delay(content) or (0, content)
        if len(_pending_deliveries) >= MAX_PENDING_DELIVERIES:
            await _emit_error(sid, "RATE_LIMITED", namespace)
            return
        task = asyncio.ensure_future(
            _deliver_later(seconds, namespace, project_id, room_id, user_id, role, content, content_type, simulated_as)
        )
        _pending_deliveries.add(task)
        task.add_done_callback(_pending_deliveries.discard)
        logger.info(
            "message:send delayed user=%s project=%s room=%s seconds=%s simulated=%s",
            user_id, project_id, room_id, seconds, simulated_as or "-",
        )
        return

    await _deliver_message(db, namespace, project_id, room_id, user_id, role, content, content_type, simulated_as)


async def _emit_command_result(sid: str, namespace: str, command: str, ok: bool, **extra) -> None:
    """Respuesta de un comando de accion, solo para quien lo ejecuto."""
    await sio.emit("command:result", {"command": command, "ok": ok, **extra}, to=sid, namespace=namespace)


async def _run_action_command(
    sid: str, namespace: str, db, project_id: str, user_id: str, room_id: str, name: str, argument: str,
) -> None:
    """Ejecuta un comando de accion. El rol ya fue validado por resolve_command."""
    if name in ("ban", "unban"):
        await _run_moderation_command(sid, namespace, db, project_id, user_id, name, argument)
        return
    if name != "changestatus":
        return
    ticket_id = ticket_id_from_room(room_id)
    if ticket_id is None:
        await _emit_command_result(sid, namespace, name, False, code="NOT_A_SUPPORT_CHAT")
        return
    status = argument.strip().lower()
    if status not in STAFF_STATUS_ORDER:
        await _emit_command_result(sid, namespace, name, False, code="INVALID_STATUS", statuses=list(STAFF_STATUS_ORDER))
        return
    ticket = await set_ticket_status(db, project_id, ticket_id, status, user_id)
    if ticket is None:
        await _emit_command_result(sid, namespace, name, False, code="TICKET_NOT_FOUND")
        return
    await _emit_command_result(sid, namespace, name, True, status=status)
    logger.info("changestatus project=%s ticket=%s status=%s", project_id, ticket_id, status)


async def _run_moderation_command(
    sid: str, namespace: str, db, project_id: str, actor_id: str, name: str, argument: str,
) -> None:
    """/ban <usuario> [dias] <motivo> y /unban <usuario>."""
    # resolve_command valido el rol con el que el socket se conecto. Para moderar se vuelve a leer de la base: un
    # admin degradado o desactivado despues de conectarse pierde el poder al instante, no al reconectar.
    if not await is_active_admin(db, project_id, actor_id):
        await _emit_command_result(sid, namespace, name, False, code="FORBIDDEN")
        return
    if name == "ban":
        parsed = parse_ban_args(argument)
        if parsed is None:
            await _emit_command_result(sid, namespace, name, False, code="INVALID_ARGS")
            return
        ref, days, reason = parsed
        cleaned = clean_reason(reason)
        if cleaned is None:
            await _emit_command_result(sid, namespace, name, False, code="REASON_REQUIRED")
            return
        if len(cleaned) > MAX_REASON_LENGTH:
            await _emit_command_result(sid, namespace, name, False, code="REASON_TOO_LONG", max_length=MAX_REASON_LENGTH)
            return
        outcome = await ban_user(db, project_id, actor_id, ref, days, "command", reason)
        if not outcome.ok:
            await _emit_command_result(sid, namespace, name, False, code=outcome.code, user=outcome.username or ref)
            return
        # Si esta conectado, su cliente bloquea el campo de texto al instante.
        await emit_ban_state(sio, namespace, True, outcome.until, room="user:" + outcome.user_id)
        # Un agente bloqueado no puede hacer nada: deja de recibir mensajes de sus salas al instante
        if outcome.role == "agent":
            await evict_from_rooms(sio, namespace, outcome.user_id)
        await _emit_command_result(sid, namespace, name, True, user=outcome.username, until=outcome.until)
        logger.info(
            "ban admin=%s project=%s user=%s until=%s", actor_id, project_id, outcome.user_id, outcome.until or "permanent",
        )
        return

    ref_only = parse_unban_args(argument)
    if ref_only is None:
        await _emit_command_result(sid, namespace, name, False, code="INVALID_ARGS")
        return
    outcome = await unban_user(db, project_id, actor_id, ref_only)
    if not outcome.ok:
        await _emit_command_result(sid, namespace, name, False, code=outcome.code, user=outcome.username or ref_only)
        return
    await emit_ban_state(sio, namespace, False, None, room="user:" + outcome.user_id)
    await _emit_command_result(sid, namespace, name, True, user=outcome.username)
    logger.info("unban admin=%s project=%s user=%s", actor_id, project_id, outcome.user_id)


# ---------------------------------------------------------------------------
# ban:state
# ---------------------------------------------------------------------------

@sio.on("ban:state", namespace="*")
async def on_ban_state(namespace: str, sid: str, data: Optional[dict] = None) -> None:
    """El cliente pide su estado de bloqueo (al conectar y tras un USER_BANNED). Responde user:ban."""
    session = await sio.get_session(sid, namespace=namespace)
    if not session:
        return
    db = await get_db()
    # Solo informa: ante un fallo de lectura no se le dice a nadie que esta bloqueado
    state = await active_ban(db, session["project_id"], session["user_id"], fail_closed=False)
    await emit_ban_state(sio, namespace, state is not None, state.until if state else None, sid=sid)


# Entregas diferidas (/testnotify): se guarda referencia para que no las recoja el GC.
_pending_deliveries: set = set()
MAX_PENDING_DELIVERIES = 20


async def _deliver_message(
    db,
    namespace: str,
    project_id: str,
    room_id: str,
    user_id: str,
    role: str,
    content: str,
    content_type: str,
    simulated_as: Optional[str],
    notify_as: Optional[str] = None,
) -> None:
    """
    Guarda el mensaje, lo emite a la sala y avisa (message:notify) a quien no la tiene abierta.
    `notify_as` reemplaza al remitente al calcular los destinatarios del aviso: los comandos
    diferidos pasan una identidad simulada para que el aviso llegue siempre, incluso al propio admin.
    """
    msg_id = new_message_id()

    await db.execute(
        "INSERT INTO messages (id, project_id, room_id, sender_id, content, content_type, simulated_as)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        (msg_id, project_id, room_id, user_id, content, content_type, simulated_as),
    )
    await db.commit()

    await register_room_message(db, project_id, room_id, user_id, role, simulated_as)

    username = await _fetch_username(user_id, project_id, db)

    # Traer created_at desde la DB para devolver el timestamp real
    async with db.execute(
        "SELECT created_at FROM messages WHERE id = ?",
        (msg_id,),
    ) as cursor:
        row = await cursor.fetchone()
    created_at: str = row[0] if row else ""

    identity = simulated_identity(simulated_as)
    await sio.emit(
        "message:new",
        {
            "id": msg_id,
            "room_id": room_id,
            "user_id": identity.user_id if identity else user_id,
            "username": identity.username if identity else username,
            "role": identity.role if identity else role,
            "content": content,
            "content_type": content_type,
            "created_at": created_at,
        },
        room=room_id,
        namespace=namespace,
    )
    await emit_message_notify(sio, db, namespace, project_id, room_id, notify_as or user_id)

    logger.info(
        "message:send user=%s project=%s room=%s msg=%s type=%s simulated=%s",
        user_id, project_id, room_id, msg_id, content_type, simulated_as or "-",
    )


async def _deliver_later(
    seconds: int,
    namespace: str,
    project_id: str,
    room_id: str,
    user_id: str,
    role: str,
    content: str,
    content_type: str,
    simulated_as: Optional[str],
) -> None:
    """Espera y entrega un mensaje de comando diferido. Nunca lanza."""
    try:
        await asyncio.sleep(seconds)
        db = await get_db()
        await _deliver_message(
            db, namespace, project_id, room_id, user_id, role, content, content_type, simulated_as,
            notify_as="sim:" + (simulated_as or "user"),
        )
    except Exception:
        logger.exception("Error delivering delayed message room=%s", room_id)


# ---------------------------------------------------------------------------
# typing:start / typing:stop
# ---------------------------------------------------------------------------

@sio.on("typing:start", namespace="*")
async def on_typing_start(namespace: str, sid: str, data: dict) -> None:
    await _handle_typing(sid, data, namespace, active=True)


@sio.on("typing:stop", namespace="*")
async def on_typing_stop(namespace: str, sid: str, data: dict) -> None:
    await _handle_typing(sid, data, namespace, active=False)


async def _handle_typing(sid: str, data: dict, namespace: str, active: bool) -> None:
    session = await sio.get_session(sid, namespace=namespace)
    if not session:
        return

    room_id: Optional[str] = data.get("room_id") if isinstance(data, dict) else None
    if not room_id:
        return

    user_id: str = session["user_id"]
    project_id: str = session["project_id"]
    db = await get_db()
    # Un bloqueado (/ban) tampoco aparece "escribiendo". Avisar que dejo de escribir si se permite.
    if active and await active_ban(db, project_id, user_id) is not None:
        return
    username = await _fetch_username(user_id, project_id, db)

    await sio.emit(
        "typing",
        {"room_id": room_id, "username": username, "active": active},
        room=room_id,
        skip_sid=sid,  # R6: no emitir al propio sender
        namespace=namespace,
    )


# ---------------------------------------------------------------------------
# direct:open
# ---------------------------------------------------------------------------

@sio.on("direct:open", namespace="*")
async def on_direct_open(namespace: str, sid: str, data: dict) -> None:
    session = await sio.get_session(sid, namespace=namespace)
    if not session:
        await _emit_error(sid, "AUTH_MISSING_TOKEN", namespace)
        return

    role: str = session["role"]
    if role == "client":
        await _emit_error(sid, "FORBIDDEN", namespace)
        return

    # Un agente bloqueado no puede abrir chats directos
    db = await get_db()
    if await is_banned_agent(db, session["project_id"], session["user_id"], role):
        await _emit_error(sid, "USER_BANNED", namespace)
        return

    if not isinstance(data, dict):
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    target_user_id: Optional[str] = data.get("target_user_id")
    if not target_user_id:
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    user_id: str = session["user_id"]

    # Room canonico: min/max para evitar duplicados independientemente del orden
    a = min(user_id, target_user_id)
    b = max(user_id, target_user_id)
    room_id = "direct:" + a + ":" + b

    # Unir al iniciador
    await sio.enter_room(sid, room_id, namespace=namespace)
    active_rooms = session.get("rooms", [])
    if room_id not in active_rooms:
        active_rooms.append(room_id)
        session["rooms"] = active_rooms
        await sio.save_session(sid, session, namespace=namespace)

    # Unir al target si esta conectado en este namespace
    target_sid: Optional[str] = _connected.get(namespace, {}).get(target_user_id)
    # ...salvo que sea un agente bloqueado: tampoco se le mete en salas nuevas
    target = await get_user_by_id(db, session["project_id"], target_user_id)
    target_banned = bool(target) and await is_banned_agent(db, session["project_id"], target_user_id, target[2])
    if target_sid and target_sid != sid and not target_banned:
        await sio.enter_room(target_sid, room_id, namespace=namespace)
        try:
            target_session = await sio.get_session(target_sid, namespace=namespace)
            if target_session:
                target_rooms = target_session.get("rooms", [])
                if room_id not in target_rooms:
                    target_rooms.append(room_id)
                    target_session["rooms"] = target_rooms
                    await sio.save_session(target_sid, target_session, namespace=namespace)
        except Exception:
            logger.exception("Error updating target session in direct:open")

    payload = {
        "room_id": room_id,
        "participants": [user_id, target_user_id],
    }

    # Emitir a todo el room: ahora incluye al target si estaba conectado
    await sio.emit("room:opened", payload, room=room_id, namespace=namespace)

    logger.info(
        "direct:open initiator=%s target=%s room=%s",
        user_id, target_user_id, room_id,
    )


# ---------------------------------------------------------------------------
# message:delete
# ---------------------------------------------------------------------------

@sio.on("message:delete", namespace="*")
async def on_message_delete(namespace: str, sid: str, data: dict) -> None:
    session = await sio.get_session(sid, namespace=namespace)
    if not session:
        await _emit_error(sid, "AUTH_MISSING_TOKEN", namespace)
        return

    if session.get("role") != "admin":
        await _emit_error(sid, "FORBIDDEN", namespace)
        return

    if not isinstance(data, dict):
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    message_id: Optional[str] = data.get("message_id")
    room_id: Optional[str] = data.get("room_id")

    if not message_id or not room_id:
        await _emit_error(sid, "VALIDATION_ERROR", namespace)
        return

    project_id: str = session["project_id"]
    db = await get_db()

    async with db.execute(
        "SELECT id FROM messages WHERE id = ? AND project_id = ? AND room_id = ?",
        (message_id, project_id, room_id),
    ) as cursor:
        row = await cursor.fetchone()

    if not row:
        await _emit_error(sid, "NOT_FOUND", namespace)
        return

    await db.execute("DELETE FROM messages WHERE id = ?", (message_id,))
    await db.commit()

    await sio.emit(
        "message:deleted",
        {"message_id": message_id, "room_id": room_id},
        room=room_id,
        namespace=namespace,
    )

    logger.info(
        "message:delete admin=%s message=%s room=%s",
        session["user_id"], message_id, room_id,
    )


# ---------------------------------------------------------------------------
# Helpers de base de datos
# ---------------------------------------------------------------------------

async def _fetch_username(user_id: str, project_id: str, db: object) -> str:
    """Retorna el username del usuario o un string vacio si no se encuentra."""
    try:
        async with db.execute(
            "SELECT username FROM users WHERE id = ? AND project_id = ?",
            (user_id, project_id),
        ) as cursor:
            row = await cursor.fetchone()
        return row[0] if row else ""
    except Exception:
        logger.exception("Error fetching username for user %s", user_id)
        return ""
