"""
Adaptadores asincronos que cargan de la base los hechos que las maquinas necesitan (el unico lugar con IO).

Las maquinas (engine, ticket_machine, command_machine) son puras: sus guardas solo leen un contexto. Estas
funciones lo arman antes de consultarlas. Toda consulta filtra por project_id. Un fallo de lectura no se
propaga como excepcion salvo donde ya ocurria antes (los mismos helpers de bans.py).

  load_ticket_context   el ticket (dueno, agente, estado) visto por un actor (context_from_ticket si ya se leyo)
  load_create_context   bloqueo del usuario y chats activos, para crear un chat
  load_target_by_id     cuenta destino de una asignacion por PATCH (por id)
  load_command_facts    hechos de un comando de chat segun los pasos que declara
"""
from typing import Any, Optional, Tuple

import aiosqlite

from app.config import settings
from app.core.bans import (
    active_ban, clean_reason, is_active_admin, is_banned_agent, resolve_user,
)
from app.core.chat_commands import (
    ChatCommand, parse_assign_args, parse_ban_args, parse_unban_args,
)
from app.core.machines import ticket_machine as tm
from app.core.machines.command_machine import CommandContext

TICKET_ROOM_PREFIX = "ticket:"


def ticket_id_from_room(room_id: str) -> Optional[str]:
    """Id del ticket de una sala "ticket:{id}", o None si la sala no es de Soporte."""
    if not room_id.startswith(TICKET_ROOM_PREFIX):
        return None
    ticket_id = room_id[len(TICKET_ROOM_PREFIX):]
    return ticket_id or None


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

    return CommandContext(
        content="", role=role, actor_id=actor_id, room_id=room_id, command=command, argument=argument,
        actor_is_admin=actor_is_admin, ticket_id=ticket_id, ticket=ticket, single_token=single_token,
        ban_args=ban_args, reason=reason, target=target, target_code=target_code, target_facts=target_facts,
        target_has_ban=target_has_ban, pending_deliveries=pending_deliveries,
    )

