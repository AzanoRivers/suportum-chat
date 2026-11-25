"""
Maquina de estados de comandos (b15): recorrido received -> resolved|literal -> authorized -> validated -> executed
(o rejected), orden de errores de /assign, /ban, /unban y /changestatus, y adaptador de hechos (facts.py).

Las partes puras arman el contexto a mano; las de facts usan la base en memoria de test_support_chats.py.
"""
from dataclasses import replace

import pytest

from app.core.bans import MAX_REASON_LENGTH
from app.core.chat_commands import COMMANDS, catalog, resolve_command
from app.core.machines import command_machine as cm
from app.core.machines.command_machine import (
    AUTHORIZED, COMMAND_MACHINE, EXECUTED, LITERAL, REJECTED, RESOLVED, STEPS, VALIDATED, CommandContext,
    complete, evaluate, rejection_extras, resolve, step_problems,
)
from app.core.machines.engine import Allowed, Denied
from app.core.machines.facts import load_command_facts
from app.core.machines.ticket_machine import TargetFacts, TicketContext
from test_support_chats import (  # noqa: F401  (las fixtures se importan por nombre)
    PROJECT,
    api,
    as_user,
    create,
    db,
)

TICKET = TicketContext(role="admin", actor_id="a1", exists=True, client_id="c1", agent_id=None, status="open")
STAFF = ("g1", "agent", "agent", "agent@x.com")
STAFF_FACTS = TargetFacts("g1", "agent", "agent")


def ctx(name: str, argument: str = "", **kw) -> CommandContext:
    return CommandContext(role="admin", actor_id="a1", command=COMMANDS[name], argument=argument, **kw)


def assign_ctx(**kw) -> CommandContext:
    base = dict(
        actor_is_admin=True, ticket_id="t1", ticket=TICKET, single_token="agent", target=STAFF,
        target_facts=STAFF_FACTS,
    )
    base.update(kw)
    return ctx("assign", "agent", **base)


def ban_ctx(**kw) -> CommandContext:
    base = dict(
        actor_is_admin=True, ban_args=("ana", 7, "spam"), reason="spam", target=("c1", "ana", "client", "a@x.com"),
    )
    base.update(kw)
    return ctx("ban", "ana 7 spam", **base)


def unban_ctx(**kw) -> CommandContext:
    base = dict(
        actor_is_admin=True, single_token="ana", target=("c1", "ana", "client", "a@x.com"), target_has_ban=True,
    )
    base.update(kw)
    return ctx("unban", "ana", **base)


def status_ctx(argument: str = "closed", **kw) -> CommandContext:
    base = dict(ticket_id="t1", ticket=TICKET)
    base.update(kw)
    return ctx("changestatus", argument, **base)


# ---------------------------------------------------------------------------
# Definicion y catalogo
# ---------------------------------------------------------------------------

def test_machine_and_catalog_are_consistent():
    assert COMMAND_MACHINE.validate() == []
    assert step_problems() == []
    assert COMMAND_MACHINE.initial == "received"
    assert COMMAND_MACHINE.final_states == frozenset({LITERAL, EXECUTED, REJECTED})
    for command in COMMANDS.values():
        assert all(step in STEPS for step in command.steps)
        if command.room_kind == "ticket":
            assert "require_ticket_room" in command.steps
        if command.name in ("ban", "unban", "assign"):
            assert command.steps[0] == "require_active_admin"
    assert COMMAND_MACHINE.to_dict() == COMMAND_MACHINE.to_dict()


def test_catalog_describes_every_command():
    by_name = {c["name"]: c for c in catalog()}
    assert list(by_name) == list(COMMANDS)
    assert by_name["assign"] == {
        "name": "assign", "admin_only": True, "staff_only": False, "room": "ticket", "usage": "<user>",
        "action": True, "delayed": False, "steps": list(COMMANDS["assign"].steps),
    }
    assert by_name["testnotify"]["delayed"] is True and by_name["testnotify"]["usage"] == "<seconds> <text>"
    assert by_name["ban"]["room"] == "any" and by_name["changestatus"]["room"] == "ticket"
    # Todos son de admin, salvo /close y /reopen (feature 18) que son del staff (admin y agent) y solo de directos
    assert all(c["admin_only"] or c["staff_only"] for c in by_name.values())
    assert {n for n, c in by_name.items() if not c["admin_only"]} == {"close", "reopen"}
    assert by_name["close"]["room"] == "direct" and by_name["reopen"]["room"] == "direct"


# ---------------------------------------------------------------------------
# received -> resolved | literal
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("content,role,name", [
    ("/test hola", "admin", "test"),
    ("/TESTADMIN hola", "admin", "testadmin"),
    ("  /testnotify 5 hola  ", "admin", "testnotify"),
    ("/testnotifyadmin 0 hola", "admin", "testnotifyadmin"),
    ("/changestatus closed", "admin", "changestatus"),
    ("/ban ana spam", "admin", "ban"),
    ("/unban ana", "admin", "unban"),
    ("/assign agent", "admin", "assign"),
    # Sin argumento: solo los de moderacion/asignacion se resuelven para responder con el error de uso
    ("/ban", "admin", "ban"),
    ("/unban", "admin", "unban"),
    ("/assign", "admin", "assign"),
])
def test_resolve_commands_for_admin(content, role, name):
    resolved = resolve(content, role)
    assert resolved is not None and resolved[0].name == name
    assert resolve_command(content, role) == resolved


@pytest.mark.parametrize("content,role", [
    ("hola", "admin"),
    ("/", "admin"),
    ("/ test hola", "admin"),          # el nombre va pegado a la barra
    ("/nope hola", "admin"),           # no existe
    ("/test", "admin"),                # sin texto
    ("/changestatus", "admin"),        # sin argumento y no opcional
    ("/testnotify abc hola", "admin"),  # diferido con segundos invalidos
    ("/testnotify 301 hola", "admin"),
    ("/testnotify 5", "admin"),        # diferido sin texto
    ("/test hola", "client"),
    ("/ban ana spam", "agent"),
    ("/assign agent", "client"),
    ("/unban ana", "agent"),
    ("/ban", "client"),
])
def test_resolve_falls_to_literal(content, role):
    assert resolve(content, role) is None
    assert resolve_command(content, role) is None
    decision = COMMAND_MACHINE.fire("received", "resolve", cm.base_context(content, role))
    assert decision == Allowed(LITERAL)


def test_resolve_target_is_resolved_for_a_command():
    decision = COMMAND_MACHINE.fire("received", "resolve", cm.base_context("/assign agent", "admin"))
    assert decision == Allowed(RESOLVED)


def test_resolve_argument_keeps_inner_text():
    command, argument = resolve("/test   hola   mundo  ", "admin")
    assert command.name == "test" and argument == "hola   mundo"


# ---------------------------------------------------------------------------
# Recorrido completo y rechazos
# ---------------------------------------------------------------------------

def test_full_journey_trail():
    plan = evaluate(assign_ctx())
    assert plan.ok and plan.state == VALIDATED and plan.code == ""
    assert plan.trail == ("received", "resolved", AUTHORIZED, VALIDATED)
    assert complete(plan) == EXECUTED


def test_rejection_trail_and_complete_does_not_execute():
    plan = evaluate(assign_ctx(actor_is_admin=False))
    assert not plan.ok and plan.state == REJECTED and plan.code == "FORBIDDEN"
    assert plan.trail == ("received", "resolved", REJECTED)
    assert complete(plan) == REJECTED
    late = evaluate(assign_ctx(single_token=None))
    assert late.code == "INVALID_ARGS" and late.trail == ("received", "resolved", AUTHORIZED, REJECTED)


def test_evaluate_without_command_is_literal():
    plan = evaluate(CommandContext(content="hola", role="admin"))
    assert plan.state == LITERAL and plan.trail == ("received", LITERAL) and not plan.ok


def test_machine_decision_types():
    c = assign_ctx()
    assert COMMAND_MACHINE.fire(RESOLVED, "authorize:assign", c) == Allowed(AUTHORIZED)
    assert COMMAND_MACHINE.fire(AUTHORIZED, "validate:assign", c) == Allowed(VALIDATED)
    assert COMMAND_MACHINE.fire(VALIDATED, "execute", c) == Allowed(EXECUTED)
    assert COMMAND_MACHINE.fire(RESOLVED, "validate:assign", c) == Denied("NO_TRANSITION")


# ---------------------------------------------------------------------------
# Orden de errores por comando (el primer paso que falla gana)
# ---------------------------------------------------------------------------

def test_assign_error_order():
    ticket_gone = replace(TICKET, exists=False, client_id=None, status=None)
    final = replace(TICKET, status="closed")
    steps = [
        (dict(actor_is_admin=False, ticket_id=None, ticket=ticket_gone, single_token=None, target=None), "FORBIDDEN"),
        (dict(ticket_id=None, ticket=ticket_gone, single_token=None, target=None), "NOT_A_SUPPORT_CHAT"),
        (dict(ticket=ticket_gone, single_token=None, target=None), "TICKET_NOT_FOUND"),
        (dict(single_token=None, target=None), "INVALID_ARGS"),
        (dict(target=None, target_code="USER_NOT_FOUND"), "USER_NOT_FOUND"),
        (dict(target=None, target_code="AMBIGUOUS_USER"), "AMBIGUOUS_USER"),
        (dict(target_facts=TargetFacts("c9", "bob", "client", is_active=False, banned=True)), "NOT_STAFF"),
        (dict(target_facts=TargetFacts("g1", "agent", "agent", is_active=False, banned=True)), "USER_INACTIVE"),
        (dict(target_facts=TargetFacts("g1", "agent", "agent", banned=True)), "TARGET_BANNED"),
        (dict(target_facts=TargetFacts("c1", "ana", "admin")), "IS_TICKET_OWNER"),
        (dict(ticket=final), "TICKET_FINAL"),
        (dict(ticket=replace(TICKET, agent_id="g1")), "ALREADY_ASSIGNED"),
        (dict(ticket=replace(final, agent_id="g1")), "TICKET_FINAL"),
        ({}, ""),
    ]
    for overrides, code in steps:
        plan = evaluate(assign_ctx(**overrides))
        assert plan.code == code, overrides


def test_ban_error_order():
    steps = [
        (dict(actor_is_admin=False, ban_args=None, reason=None), "FORBIDDEN"),
        (dict(ban_args=None, reason=None, target=None), "INVALID_ARGS"),
        (dict(reason=None, target=None), "REASON_REQUIRED"),
        (dict(reason="x" * (MAX_REASON_LENGTH + 1), target=None), "REASON_TOO_LONG"),
        (dict(target=None, target_code="USER_NOT_FOUND"), "USER_NOT_FOUND"),
        (dict(target=None, target_code="AMBIGUOUS_USER"), "AMBIGUOUS_USER"),
        (dict(target=("a2", "chief", "admin", "c@x.com")), "CANNOT_BAN_ADMIN"),
        ({}, ""),
        (dict(reason="x" * MAX_REASON_LENGTH), ""),
    ]
    for overrides, code in steps:
        assert evaluate(ban_ctx(**overrides)).code == code, overrides


def test_unban_error_order():
    steps = [
        (dict(actor_is_admin=False, single_token=None), "FORBIDDEN"),
        (dict(single_token=None, target=None), "INVALID_ARGS"),
        (dict(target=None, target_code="USER_NOT_FOUND", target_has_ban=False), "USER_NOT_FOUND"),
        (dict(target_has_ban=False), "NOT_BANNED"),
        ({}, ""),
    ]
    for overrides, code in steps:
        assert evaluate(unban_ctx(**overrides)).code == code, overrides


def test_changestatus_error_order():
    gone = replace(TICKET, exists=False, client_id=None, status=None)
    assert evaluate(status_ctx(ticket_id=None, ticket=gone)).code == "NOT_A_SUPPORT_CHAT"
    assert evaluate(status_ctx("pending", ticket=gone)).code == "INVALID_STATUS"
    assert evaluate(status_ctx("bogus")).code == "INVALID_STATUS"
    assert evaluate(status_ctx("closed", ticket=gone)).code == "TICKET_NOT_FOUND"
    for status in ("open", "processing", "priority", "error", "refund", "resolved", "closed"):
        assert evaluate(status_ctx(" " + status.upper() + " ")).ok
    # No exige re-leer el rol de admin en la base (igual que antes): pasa sin actor_is_admin
    assert evaluate(status_ctx("open", actor_is_admin=False)).ok


def test_message_commands_steps():
    closed = replace(TICKET, client_id="a1", status="closed")
    assert evaluate(ctx("test", "hola")).ok
    assert evaluate(ctx("test", "hola", ticket=closed)).code == "TICKET_CLOSED"
    assert evaluate(ctx("testnotify", "5 hola", ticket=closed, pending_deliveries=99)).code == "TICKET_CLOSED"
    assert evaluate(ctx("testnotify", "5 hola", pending_deliveries=cm.MAX_PENDING_DELIVERIES)).code == "RATE_LIMITED"
    assert evaluate(ctx("testnotify", "5 hola", pending_deliveries=cm.MAX_PENDING_DELIVERIES - 1)).ok
    # El staff que no es el dueno puede escribir en un chat cerrado
    assert evaluate(ctx("testadmin", "hola", ticket=replace(closed, client_id="c1"))).ok


def test_guards_never_raise_on_a_bare_context():
    for name, command in COMMANDS.items():
        plan = evaluate(CommandContext(command=command))
        # Las acciones exigen hechos que un contexto vacio no tiene; los comandos de mensaje pasan
        assert (plan.state == REJECTED and plan.code) if command.action else plan.ok, name


# ---------------------------------------------------------------------------
# Datos que acompanan al codigo
# ---------------------------------------------------------------------------

def test_rejection_extras():
    assert rejection_extras(ban_ctx(), "REASON_TOO_LONG") == {"max_length": MAX_REASON_LENGTH}
    assert rejection_extras(ban_ctx(target=None), "USER_NOT_FOUND") == {"user": "ana"}
    assert rejection_extras(ban_ctx(), "CANNOT_BAN_ADMIN") == {"user": "ana"}
    assert rejection_extras(ban_ctx(), "INVALID_ARGS") == {}
    assert rejection_extras(unban_ctx(target=None), "AMBIGUOUS_USER") == {"user": "ana"}
    assert rejection_extras(unban_ctx(), "NOT_BANNED") == {"user": "ana"}
    assert rejection_extras(unban_ctx(), "INVALID_ARGS") == {}
    assert rejection_extras(assign_ctx(), "NOT_STAFF") == {"user": "agent"}
    assert rejection_extras(assign_ctx(), "TICKET_FINAL") == {"user": "agent"}
    # Antes de resolver la cuenta no hay usuario que informar, aunque los hechos ya vengan cargados
    assert rejection_extras(assign_ctx(), "INVALID_ARGS") == {}
    assert rejection_extras(assign_ctx(), "TICKET_NOT_FOUND") == {}
    assert rejection_extras(assign_ctx(target=None), "USER_NOT_FOUND") == {}
    assert rejection_extras(status_ctx("bogus"), "INVALID_STATUS") == {
        "statuses": ["open", "processing", "priority", "error", "refund", "resolved", "closed"],
    }
    assert rejection_extras(status_ctx(), "TICKET_NOT_FOUND") == {}
    assert rejection_extras(CommandContext(), "FORBIDDEN") == {}


# ---------------------------------------------------------------------------
# facts.py: carga de hechos con la base en memoria
# ---------------------------------------------------------------------------

async def _ticket(api) -> str:
    as_user(api, "c1", "client")
    return (await create(api)).json()["ticket"]["id"]


async def _facts(db, name, argument, room="direct:x:y", actor="a1", role="admin", pending=0):
    return await load_command_facts(db, PROJECT, actor, role, room, COMMANDS[name], argument, pending)


async def test_assign_facts_and_plan(api, db):
    ticket_id = await _ticket(api)
    facts = await _facts(db, "assign", "AGENT", room="ticket:" + ticket_id)
    assert facts.actor_is_admin and facts.ticket_id == ticket_id and facts.ticket.exists
    assert facts.ticket.client_id == "c1" and facts.ticket.status == "pending"
    assert facts.target is not None and facts.target[0] == "g1"
    assert facts.target_facts == TargetFacts("g1", "agent", "agent", True, False)
    assert evaluate(facts).ok

    await db.execute("UPDATE users SET banned = 1 WHERE id = 'g1'")
    await db.commit()
    banned = await _facts(db, "assign", "agent", room="ticket:" + ticket_id)
    assert banned.target_facts is not None and banned.target_facts.banned
    assert evaluate(banned).code == "TARGET_BANNED"


async def test_assign_facts_outside_a_support_chat_and_with_bad_arguments(api, db):
    plan = evaluate(await _facts(db, "assign", "agent"))
    assert plan.code == "NOT_A_SUPPORT_CHAT"
    ticket_id = await _ticket(api)
    assert evaluate(await _facts(db, "assign", "", room="ticket:" + ticket_id)).code == "INVALID_ARGS"
    assert evaluate(await _facts(db, "assign", "a b", room="ticket:" + ticket_id)).code == "INVALID_ARGS"
    assert evaluate(await _facts(db, "assign", "nadie", room="ticket:" + ticket_id)).code == "USER_NOT_FOUND"
    assert evaluate(await _facts(db, "assign", "agent", room="ticket:nope")).code == "TICKET_NOT_FOUND"
    assert evaluate(await _facts(db, "assign", "agent", room="ticket:" + ticket_id, actor="c1", role="admin")).code == "FORBIDDEN"


# Fuera de un directo (en uno, /ban y /unban solo aceptan al otro participante: ver test_direct_inbox)
async def test_ban_and_unban_facts(db):
    assert evaluate(await _facts(db, "ban", "ana", room="general")).code == "REASON_REQUIRED"
    assert evaluate(await _facts(db, "ban", "ana 7 spam", room="general")).ok
    assert evaluate(await _facts(db, "ban", "chief spam", room="general")).code == "CANNOT_BAN_ADMIN"
    assert evaluate(await _facts(db, "unban", "ana", room="general")).code == "NOT_BANNED"
    await db.execute("UPDATE users SET banned = 1 WHERE id = 'c1'")
    await db.commit()
    assert evaluate(await _facts(db, "unban", "ana", room="general")).ok


async def test_changestatus_and_message_command_facts(api, db):
    ticket_id = await _ticket(api)
    room = "ticket:" + ticket_id
    assert evaluate(await _facts(db, "changestatus", "resolved", room=room)).ok
    assert evaluate(await _facts(db, "changestatus", "resolved", room="ticket:nope")).code == "TICKET_NOT_FOUND"
    assert evaluate(await _facts(db, "test", "hola", room="direct:x:y")).ok
    assert evaluate(await _facts(db, "testnotify", "5 hola", room=room, pending=cm.MAX_PENDING_DELIVERIES)).code == "RATE_LIMITED"
