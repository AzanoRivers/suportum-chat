"""
Adaptadores asincronos que cargan de la base los hechos que las maquinas necesitan (el unico lugar con IO).

Las maquinas (engine, ticket_machine, command_machine) son puras: sus guardas solo leen un contexto. Estas
funciones lo arman antes de consultarlas. Toda consulta filtra por project_id. Un fallo de lectura no se
propaga como excepcion salvo donde ya ocurria antes (los mismos helpers de bans.py).

  load_ticket_context   el ticket (dueno, agente, estado) visto por un actor (context_from_ticket si ya se leyo)
  load_create_context   bloqueo del usuario y chats activos, para crear un chat
  load_target_by_id     cuenta destino de una asignacion por PATCH (por id)
  load_command_facts    hechos de un comando de chat segun los pasos que declara
  load_direct_context   hechos de un chat directo vistos por un participante (enviar, cerrar, reabrir, /ban)
"""
from typing import Any, Optional, Tuple

import logging

import aiosqlite

from app.config import settings
from app.core.bans import (
    active_ban, clean_reason, is_active_admin, is_banned_agent, resolve_user,
)
from app.core.chat_commands import (
    ChatCommand, parse_assign_args, parse_ban_args, parse_unban_args,
)
from app.core.machines import direct_machine as dm
from app.core.machines import ticket_machine as tm
from app.core.machines.command_machine import CommandContext

logger = logging.getLogger("suportum")

TICKET_ROOM_PREFIX = "ticket:"
DIRECT_ROOM_PREFIX = "direct:"


def ticket_id_from_room(room_id: str) -> Optional[str]:
    """Id del ticket de una sala "ticket:{id}", o None si la sala no es de Soporte."""
    if not room_id.startswith(TICKET_ROOM_PREFIX):
        return None
    ticket_id = room_id[len(TICKET_ROOM_PREFIX):]
    return ticket_id or None


async def current_role(db: aiosqlite.Connection, project_id: str, user_id: str) -> str:
    """
    Rol VIGENTE del usuario en `users` (el del token puede estar viejo: un agente degradado debe perder el poder al
    instante). Misma fuente que `load_direct_context`. Si no se puede leer o no hay fila, devuelve "" (sin poder alguno).
    """
    try:
        async with db.execute(
            "SELECT role FROM users WHERE project_id = ? AND id = ?", (project_id, user_id),
        ) as cursor:
            row = await cursor.fetchone()
        return str(row[0]) if row is not None else ""
    except Exception:
        logger.exception("Error loading current role for user %s", user_id)
        return ""


async def load_direct_context(
    db: aiosqlite.Connection, project_id: str, room_id: str, actor_id: str, role: str,
) -> dm.DirectContext:
    """
    Hechos de la conversacion directa de `room_id` vistos por `actor_id` (`role` es el del token o la sesion).
    Sin fila en `direct_chats` (o de otro proyecto) la conversacion no existe: `exists=False` e `is_member=False`.
    Un fallo de lectura se trata como "no existe": ante la duda no se deja escribir (falla cerrado).
    """
    missing = dm.DirectContext(role=role, actor_id=actor_id, exists=False, is_member=False)
    try:
        async with db.execute(
            "SELECT id, status, user_a, user_b FROM direct_chats WHERE project_id = ? AND room_id = ?",
            (project_id, room_id),
        ) as cursor:
            chat = await cursor.fetchone()
        if chat is None:
            return missing
        chat_id, status, user_a, user_b = chat[0], chat[1], chat[2], chat[3]
        async with db.execute(
            "SELECT hidden_at FROM direct_chat_members WHERE chat_id = ? AND user_id = ?",
            (chat_id, actor_id),
        ) as cursor:
            member = await cursor.fetchone()
        if member is None or actor_id not in (user_a, user_b):
            return dm.DirectContext(role=role, actor_id=actor_id, exists=True, status=status, is_member=False)

        other_id = user_b if actor_id == user_a else user_a
        async with db.execute(
            "SELECT id, role, is_active FROM users WHERE project_id = ? AND id IN (?, ?)",
            (project_id, actor_id, other_id),
        ) as cursor:
            users = {row[0]: row for row in await cursor.fetchall()}
        actor_row = users.get(actor_id)
        other_row = users.get(other_id)
        banned = await active_ban(db, project_id, actor_id) is not None
        return dm.DirectContext(
            # El rol vigente en la base manda sobre el de la sesion (un agente degradado pierde el poder al instante)
            role=actor_row[1] if actor_row is not None else role, actor_id=actor_id,
            actor_active=actor_row is not None and actor_row[2] == 1, actor_banned=banned,
            exists=True, status=status, is_member=True, hidden=member[0] is not None,
            other_id=other_id, other_role=other_row[1] if other_row is not None else None,
            other_active=other_row is not None and other_row[2] == 1,
        )
    except Exception:
        logger.exception("Error loading direct chat facts for room %s", room_id)
        return missing


async def count_active_chats(db: aiosqlite.Connection, project_id: str, user_id: str) -> int:
    """Chats de Soporte activos (no finales) del usuario. Los estados finales salen de la maquina del ticket."""
    finals = sorted(tm.final_statuses())
    placeholders = ",".join("?" for _ in finals)
    async with db.execute(
        "SELECT COUNT(*) FROM tickets"
        " WHERE project_id = ? AND client_id = ? AND status NOT IN (" + placeholders + ")",
        (project_id, user_id, *finals),
    ) as cursor:
        row = await cursor.fetchone()
    return int(row[0]) if row else 0


async def load_ticket_context(
    db: aiosqlite.Connection,
    project_id: str,
    ticket_id: Optional[str],
    actor_id: str,
    role: str,
    is_staff_reply: bool = False,
) -> tm.TicketContext:
    """Contexto del ticket para `actor_id`/`role`. Un ticket que no existe (o sin id) da `exists=False`."""
    row = None
    if ticket_id is not None:
        async with db.execute(
            "SELECT client_id, agent_id, status FROM tickets WHERE id = ? AND project_id = ?",
            (ticket_id, project_id),
        ) as cursor:
            row = await cursor.fetchone()
    if row is None:
        return tm.TicketContext(role=role, actor_id=actor_id, exists=False, is_staff_reply=is_staff_reply)
    return tm.TicketContext(
        role=role, actor_id=actor_id, exists=True, client_id=row["client_id"], agent_id=row["agent_id"],
        status=row["status"], is_staff_reply=is_staff_reply,
    )


def context_from_ticket(
    ticket: Any, actor_id: str, role: str, is_staff_reply: bool = False,
) -> tm.TicketContext:
    """Contexto de un ticket ya leido (dict o fila con client_id, agent_id y status), o de uno inexistente si es None."""
    if ticket is None:
        return tm.TicketContext(role=role, actor_id=actor_id, exists=False, is_staff_reply=is_staff_reply)
    return tm.TicketContext(
        role=role, actor_id=actor_id, exists=True, client_id=ticket["client_id"], agent_id=ticket["agent_id"],
        status=ticket["status"], is_staff_reply=is_staff_reply,
    )


async def load_create_context(
    db: aiosqlite.Connection, project_id: str, user_id: str, role: str, with_limit: bool = True,
) -> tm.TicketContext:
    """Contexto de creacion: bloqueo del usuario y, si `with_limit`, cuantos chats activos tiene."""
    banned = await active_ban(db, project_id, user_id) is not None
    active = await count_active_chats(db, project_id, user_id) if with_limit else 0
    return tm.TicketContext(
        role=role, actor_id=user_id, exists=False, banned=banned, active_chats=active,
        max_active=settings.SUPPORT_MAX_ACTIVE_CHATS,
    )


async def load_target_by_id(db: aiosqlite.Connection, project_id: str, user_id: str) -> Optional[tm.TargetFacts]:
    """Cuenta destino de una asignacion por PATCH (se busca por id). None si no existe en el proyecto."""
    async with db.execute(
        "SELECT id, username, role, is_active FROM users WHERE id = ? AND project_id = ?",
        (user_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return None
    banned = await is_banned_agent(db, project_id, row["id"], row["role"])
    return tm.TargetFacts(row["id"], row["username"], row["role"], row["is_active"] == 1, banned)


async def _target_facts(db: aiosqlite.Connection, project_id: str, user: tuple) -> tm.TargetFacts:
    """TargetFacts de una cuenta resuelta (id, username, role, email)."""
    target_id, username, role, _email = user
    async with db.execute(
        "SELECT is_active FROM users WHERE id = ? AND project_id = ?", (target_id, project_id)
    ) as cursor:
        active_row = await cursor.fetchone()
    is_active = bool(active_row) and active_row[0] == 1
    banned = await is_banned_agent(db, project_id, target_id, role)
    return tm.TargetFacts(target_id, username, role, is_active, banned)


async def load_command_facts(
    db: aiosqlite.Connection,
    project_id: str,
    actor_id: str,
    role: str,
    room_id: str,
    command: ChatCommand,
    argument: str,
    pending_deliveries: int = 0,
) -> CommandContext:
    """
    Hechos de un comando ya resuelto. Solo se lee lo que los pasos del comando necesitan: el rol vigente en la
    base (require_active_admin), el ticket de la sala, la cuenta destino y su bloqueo. Los argumentos se separan
    con los parsers puros de chat_commands.
    """
    steps = command.steps
    ticket_id = ticket_id_from_room(room_id)
    needs_ticket = any(s in steps for s in (
        "require_ticket_exists", "ticket_allows_set_status", "ticket_allows_assign", "owner_room_open",
    ))

    single_token: Optional[str] = None
    ban_args: Optional[Tuple[str, Optional[int], Optional[str]]] = None
    reason: Optional[str] = None
    ref: Optional[str] = None
    if command.name == "ban":
        ban_args = parse_ban_args(argument)
        if ban_args is not None:
            ref = ban_args[0]
            reason = clean_reason(ban_args[2])
    elif command.name == "unban":
        single_token = parse_unban_args(argument)
        ref = single_token
    elif command.name == "assign":
        single_token = parse_assign_args(argument)
        ref = single_token

    actor_is_admin = await is_active_admin(db, project_id, actor_id) if "require_active_admin" in steps else False
    ticket = (
        await load_ticket_context(db, project_id, ticket_id, actor_id, role)
        if needs_ticket else tm.TicketContext(role=role, actor_id=actor_id, exists=False)
    )

    target: Optional[tuple] = None
    target_code = ""
    target_facts: Optional[tm.TargetFacts] = None
    target_has_ban = False
    if "resolve_target_user" in steps and ref is not None:
        target, target_code = await resolve_user(db, project_id, ref)
        if target is not None:
            if command.name == "assign":
                target_facts = await _target_facts(db, project_id, target)
            if "require_target_banned" in steps:
                target_has_ban = await active_ban(db, project_id, target[0], fail_closed=False) is not None

    direct: Optional[dm.DirectContext] = None
    if room_id.startswith(DIRECT_ROOM_PREFIX) and any(
        s in steps for s in ("direct_allows_close", "direct_allows_reopen", "require_direct_target")
    ):
        direct = await load_direct_context(db, project_id, room_id, actor_id, role)

    return CommandContext(
        content="", role=role, actor_id=actor_id, room_id=room_id, command=command, argument=argument,
        actor_is_admin=actor_is_admin, ticket_id=ticket_id, ticket=ticket, single_token=single_token,
        ban_args=ban_args, reason=reason, target=target, target_code=target_code, target_facts=target_facts,
        target_has_ban=target_has_ban, pending_deliveries=pending_deliveries, direct=direct,
    )

