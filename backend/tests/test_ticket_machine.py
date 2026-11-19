"""
Maquina de estados del ticket (b15): matriz exhaustiva estado x evento x rol contra el comportamiento de siempre.

El oraculo `expected` esta escrito a mano a partir de las reglas que vivian dispersas (PATCH /tickets, /assign,
desasignacion, is_room_closed_for_sender, register_room_message), sin consultar la maquina. Sin base de datos.
"""
import itertools
from typing import Optional

import pytest

from app.core.machines import ticket_machine as tm
from app.core.machines.engine import NO_TRANSITION, Allowed, Denied
from app.core.machines.ticket_machine import NEW, TICKET_MACHINE, TargetFacts, TicketContext

ALL_STATES = ("new", "pending", "open", "processing", "priority", "error", "refund", "resolved", "closed")
FINALS = {"refund", "resolved", "closed"}
SETTABLE = {"open", "processing", "priority", "error", "refund", "resolved", "closed"}
OWNER = "owner-1"
OTHER_AGENT = "agent-2"

# rol -> (role, actor_id, agent_id del ticket)
ROLES = {
    "admin": ("admin", "adm-1", None),
    "admin_on_assigned": ("admin", "adm-1", OTHER_AGENT),
    "agent_free": ("agent", "agent-1", None),
    "agent_own": ("agent", "agent-1", "agent-1"),
    "agent_other": ("agent", "agent-1", OTHER_AGENT),
    "owner": ("client", OWNER, None),
    "client_other": ("client", "client-9", None),
}


def ctx_for(state: str, who: str, **extra) -> TicketContext:
    role, actor, agent_id = ROLES[who]
    exists = state != NEW
    return TicketContext(
        role=role, actor_id=actor, exists=exists,
        client_id=OWNER if exists else None, agent_id=agent_id if exists else None,
        status=state if exists else None, **extra,
    )


def manage_code(state: str, who: str) -> Optional[str]:
    role, actor, agent_id = ROLES[who]
    if role not in ("admin", "agent"):
        return "FORBIDDEN"
    if state == NEW:
        return "NOT_FOUND"
    if role == "agent" and agent_id not in (None, actor) and actor != OWNER:
        return "NOT_FOUND"
    return None


# ---------------------------------------------------------------------------
# Definicion
# ---------------------------------------------------------------------------

def test_machine_definition_is_consistent():
    assert TICKET_MACHINE.validate() == []
    assert TICKET_MACHINE.state_names == ALL_STATES
    assert TICKET_MACHINE.initial == NEW
    assert TICKET_MACHINE.final_states == frozenset(FINALS)


def test_legacy_constants_are_read_only_aliases_of_the_machine():
    from app.core import tickets

    assert tickets.STATUSES == frozenset(ALL_STATES) - {"new"}
    assert tickets.FINAL_STATUSES == frozenset(FINALS)
    assert tickets.ACTIVE_STATUSES == frozenset({"pending", "open", "processing", "priority", "error"})
    assert tickets.STAFF_SETTABLE_STATUSES == frozenset(SETTABLE)
    assert tickets.STAFF_STATUS_ORDER == ("open", "processing", "priority", "error", "refund", "resolved", "closed")
    for const in (tickets.STATUSES, tickets.FINAL_STATUSES, tickets.ACTIVE_STATUSES, tickets.STAFF_SETTABLE_STATUSES):
        assert isinstance(const, frozenset)
    assert isinstance(tickets.STAFF_STATUS_ORDER, tuple)


def test_query_functions_derive_from_the_machine():
    assert tm.is_final("resolved") and tm.is_final("refund") and tm.is_final("closed")
    assert not tm.is_final("open") and not tm.is_final("pending") and not tm.is_final("new")
    assert tm.settable_statuses() == frozenset(SETTABLE)
    assert tm.order() == ("open", "processing", "priority", "error", "refund", "resolved", "closed")
    for state in ALL_STATES:
        assert tm.owner_can_write(state) == (state not in FINALS)
    assert tm.staff_reply_target("pending") == "open"
    for state in ALL_STATES[2:]:
        assert tm.staff_reply_target(state) == state
    meta = TICKET_MACHINE.meta
    assert meta["settable"] == list(tm.order())
    assert meta["owner_can_write"] == {s: tm.owner_can_write(s) for s in tm.statuses()}
    assert meta["staff_reply"] == {s: tm.staff_reply_target(s) for s in tm.statuses()}


# ---------------------------------------------------------------------------
# create / precheck_create
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("state", ALL_STATES)
@pytest.mark.parametrize("banned,active,expected_create", [
    (False, 0, Allowed("pending")),
    (False, 2, Allowed("pending")),
    (False, 3, Denied("SUPPORT_LIMIT_REACHED")),
    (False, 7, Denied("SUPPORT_LIMIT_REACHED")),
    (True, 0, Denied("USER_BANNED")),
    (True, 3, Denied("USER_BANNED")),  # el bloqueo gana al limite
])
def test_create_matrix(state, banned, active, expected_create):
    ctx = TicketContext(role="client", actor_id=OWNER, exists=False, banned=banned, active_chats=active, max_active=3)
    create = TICKET_MACHINE.fire(state, "create", ctx)
    precheck = TICKET_MACHINE.fire(state, "precheck_create", ctx)
    if state != NEW:
        assert create == Denied(NO_TRANSITION) and precheck == Denied(NO_TRANSITION)
        return
    assert create == expected_create
    assert precheck == (Denied("USER_BANNED") if banned else Allowed(NEW))


# ---------------------------------------------------------------------------
# staff_reply: pending pasa a open solo con respuesta del staff
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("state", ALL_STATES)
@pytest.mark.parametrize("who", list(ROLES))
@pytest.mark.parametrize("is_staff_reply", [True, False])
def test_staff_reply_matrix(state, who, is_staff_reply):
    decision = TICKET_MACHINE.fire(state, "staff_reply", ctx_for(state, who, is_staff_reply=is_staff_reply))
    if state == NEW:
        assert decision == Denied(NO_TRANSITION)
    elif not is_staff_reply:
        assert decision == Denied("NOT_STAFF_REPLY")
    elif state == "pending":
        assert decision == Allowed("open")
    else:
        assert decision == Allowed(state)


def test_pending_only_opens_with_a_staff_reply():
    only = [(s, w) for s, w in itertools.product(ALL_STATES, ROLES)
            if TICKET_MACHINE.fire(s, "staff_reply", ctx_for(s, w, is_staff_reply=True)) == Allowed("open")
            and s != "open"]
    assert {s for s, _ in only} == {"pending"}
    assert TICKET_MACHINE.fire("pending", "owner_message", ctx_for("pending", "owner")) == Allowed("pending")


# ---------------------------------------------------------------------------
# owner_message: el dueno no escribe en estados finales
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("state", ALL_STATES)
@pytest.mark.parametrize("who", list(ROLES))
def test_owner_message_matrix(state, who):
    decision = TICKET_MACHINE.fire(state, "owner_message", ctx_for(state, who))
    _role, actor, _agent = ROLES[who]
    blocked = state in FINALS and actor == OWNER
    assert decision == (Denied("TICKET_CLOSED") if blocked else Allowed(state))


# ---------------------------------------------------------------------------
# manage y set_status
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("state", ALL_STATES)
@pytest.mark.parametrize("who", list(ROLES))
def test_manage_matrix(state, who):
    code = manage_code(state, who)
    assert TICKET_MACHINE.fire(state, "manage", ctx_for(state, who)) == (Denied(code) if code else Allowed(state))


@pytest.mark.parametrize("state", ALL_STATES)
@pytest.mark.parametrize("who", list(ROLES))
@pytest.mark.parametrize("status", ["pending", "open", "processing", "priority", "error", "refund", "resolved",
                                    "closed", "new", "bogus", "", None])
def test_set_status_matrix(state, who, status):
    code = manage_code(state, who)
    if code is None and status not in SETTABLE:
        code = "INVALID_STATUS"
    decision = TICKET_MACHINE.fire(state, "set_status", ctx_for(state, who), {"status": status})
    assert decision == (Denied(code) if code else Allowed(status))


def test_set_status_without_payload_is_denied_not_raised():
    assert TICKET_MACHINE.fire("open", "set_status", ctx_for("open", "admin")) == Denied("INVALID_STATUS")
    assert TICKET_MACHINE.fire("open", "set_status", ctx_for("open", "admin"), "closed") == Denied("INVALID_STATUS")


def test_set_status_from_a_final_state_can_reopen():
    for state in FINALS:
        assert TICKET_MACHINE.fire(state, "set_status", ctx_for(state, "admin"), {"status": "open"}) == Allowed("open")


# ---------------------------------------------------------------------------
# staff_assign (PATCH /tickets/{id} con agent_id)
# ---------------------------------------------------------------------------

STAFF_TARGET = TargetFacts("g9", "target", "agent")
TARGETS = {
    "none": None,
    "agent": STAFF_TARGET,
    "admin": TargetFacts("a9", "boss", "admin"),
    "client": TargetFacts("c9", "bob", "client"),
    "inactive": TargetFacts("g8", "off", "agent", is_active=False),
    "banned_agent": TargetFacts("g7", "ban", "agent", banned=True),
    "owner": TargetFacts(OWNER, "ana", "admin"),
    "current_agent": TargetFacts(OTHER_AGENT, "agent2", "agent"),
}


@pytest.mark.parametrize("state", ALL_STATES)
@pytest.mark.parametrize("who", list(ROLES))
@pytest.mark.parametrize("target_key", list(TARGETS))
@pytest.mark.parametrize("self_assign", [True, False])
def test_staff_assign_matrix(state, who, target_key, self_assign):
    role, actor, _agent = ROLES[who]
    target = TARGETS[target_key]
    wanted = actor if self_assign else (target.user_id if target else "ghost")
    code = manage_code(state, who)
    if code is None and role == "agent" and wanted != actor:
        code = "FORBIDDEN"
    if code is None and not (target is not None and target.role in ("agent", "admin") and target.is_active):
        code = "USER_NOT_FOUND"
    decision = TICKET_MACHINE.fire(
        state, "staff_assign", ctx_for(state, who, target=target), {"agent_id": wanted},
    )
    # b17: PATCH aplica las reglas de /assign tras las suyas: bloqueado, dueno, final y ya asignado
    if code is None and target.banned:
        code = "TARGET_BANNED"
    if code is None and target.user_id == OWNER:
        code = "IS_TICKET_OWNER"
    if code is None and state in FINALS:
        code = "TICKET_FINAL"
    if code is None and ctx_for(state, who).agent_id == target.user_id:
        code = "ALREADY_ASSIGNED"
    assert decision == (Denied(code) if code else Allowed(state))


def test_staff_assign_error_order_first_failure_wins():
    # Primero lo que PATCH ya devolvia (FORBIDDEN, USER_NOT_FOUND), luego las reglas de /assign en su orden.
    fire = TICKET_MACHINE.fire
    me = {"agent_id": "agent-1"}
    assert fire("closed", "staff_assign", ctx_for("closed", "agent_free", target=None), me) == Denied("USER_NOT_FOUND")
    banned_owner = TargetFacts(OWNER, "x", "agent", banned=True)
    assert fire("closed", "staff_assign", ctx_for("closed", "agent_free", target=banned_owner), me) == Denied("TARGET_BANNED")
    owner = TargetFacts(OWNER, "x", "agent")
    assert fire("closed", "staff_assign", ctx_for("closed", "agent_free", target=owner), me) == Denied("IS_TICKET_OWNER")
    other = {"agent_id": "g9"}
    assert fire("closed", "staff_assign", ctx_for("closed", "agent_free", target=STAFF_TARGET), other) == Denied("FORBIDDEN")
    assert fire("closed", "staff_assign", ctx_for("closed", "admin", target=STAFF_TARGET), other) == Denied("TICKET_FINAL")
    ctx = ctx_for("open", "admin_on_assigned", target=TargetFacts(OTHER_AGENT, "a2", "agent"))
    assert fire("open", "staff_assign", ctx, {"agent_id": OTHER_AGENT}) == Denied("ALREADY_ASSIGNED")


# ---------------------------------------------------------------------------
# assign (/assign): orden TICKET_FINAL, destino, dueno, bloqueo, ya asignado
# ---------------------------------------------------------------------------

def expected_assign(state: str, who: str, target: Optional[TargetFacts], agent_id: Optional[str]) -> Optional[str]:
    role, _actor, _a = ROLES[who]
    if role != "admin":
        return "FORBIDDEN"
    if state == NEW:
        return "NOT_FOUND"
    if target is None:
        return "USER_NOT_FOUND"
    if target.role not in ("agent", "admin"):
        return "NOT_STAFF"
    if not target.is_active:
        return "USER_INACTIVE"
    if target.banned:
        return "TARGET_BANNED"
    if target.user_id == OWNER:
        return "IS_TICKET_OWNER"
    if state in FINALS:
        return "TICKET_FINAL"
    if agent_id == target.user_id:
        return "ALREADY_ASSIGNED"
    return None


ASSIGN_TARGETS = dict(TARGETS)
ASSIGN_TARGETS["owner"] = TargetFacts(OWNER, "ana", "admin")
ASSIGN_TARGETS["current_agent"] = TargetFacts(OTHER_AGENT, "agent2", "agent")


@pytest.mark.parametrize("state", ALL_STATES)
@pytest.mark.parametrize("who", list(ROLES))
@pytest.mark.parametrize("target_key", list(ASSIGN_TARGETS))
def test_assign_matrix(state, who, target_key):
    target = ASSIGN_TARGETS[target_key]
    ctx = ctx_for(state, who, target=target)
    code = expected_assign(state, who, target, ctx.agent_id)
    decision = TICKET_MACHINE.fire(state, "assign", ctx)
    assert decision == (Denied(code) if code else Allowed(state))


def test_assign_error_order_first_failure_wins():
    # Un destino que falla todo: gana NOT_STAFF (primero). Luego se corrigen uno a uno.
    bad = TargetFacts(OWNER, "x", "client", is_active=False, banned=True)
    ctx = ctx_for("closed", "admin", target=bad)
    assert TICKET_MACHINE.fire("closed", "assign", ctx) == Denied("NOT_STAFF")
    ctx = ctx_for("closed", "admin", target=TargetFacts(OWNER, "x", "agent", is_active=False, banned=True))
    assert TICKET_MACHINE.fire("closed", "assign", ctx) == Denied("USER_INACTIVE")
    ctx = ctx_for("closed", "admin", target=TargetFacts(OWNER, "x", "agent", is_active=True, banned=True))
    assert TICKET_MACHINE.fire("closed", "assign", ctx) == Denied("TARGET_BANNED")
    ctx = ctx_for("closed", "admin", target=TargetFacts(OWNER, "x", "agent"))
    assert TICKET_MACHINE.fire("closed", "assign", ctx) == Denied("IS_TICKET_OWNER")
    ctx = ctx_for("closed", "admin", target=STAFF_TARGET)
    assert TICKET_MACHINE.fire("closed", "assign", ctx) == Denied("TICKET_FINAL")
    ctx = ctx_for("open", "admin_on_assigned", target=TargetFacts(OTHER_AGENT, "a2", "agent"))
    assert TICKET_MACHINE.fire("open", "assign", ctx) == Denied("ALREADY_ASSIGNED")


def test_final_states_block_assign_and_unassign():
    for state in FINALS:
        assert TICKET_MACHINE.fire(state, "assign", ctx_for(state, "admin", target=STAFF_TARGET)) == Denied("TICKET_FINAL")
        assert TICKET_MACHINE.fire(state, "unassign", ctx_for(state, "admin_on_assigned")) == Denied("TICKET_FINAL")


# ---------------------------------------------------------------------------
# unassign: solo admin o el agente asignado, bloqueado en estados finales
# ---------------------------------------------------------------------------

def expected_unassign(state: str, who: str) -> Optional[str]:
    role, actor, agent_id = ROLES[who]
    if role not in ("admin", "agent"):
        return "FORBIDDEN"
    if state == NEW:
        return "NOT_FOUND"
    if role == "agent" and agent_id not in (None, actor) and actor != OWNER:
        return "NOT_FOUND"
    if agent_id is None:
        return "NOT_ASSIGNED"
    if role == "agent" and agent_id != actor:
        return "FORBIDDEN"
    if state in FINALS:
        return "TICKET_FINAL"
    return None


@pytest.mark.parametrize("state", ALL_STATES)
@pytest.mark.parametrize("who", list(ROLES))
def test_unassign_matrix(state, who):
    code = expected_unassign(state, who)
    decision = TICKET_MACHINE.fire(state, "unassign", ctx_for(state, who))
    assert decision == (Denied(code) if code else Allowed(state))


def test_unassign_only_admin_or_the_assigned_agent():
    allowed = [w for w in ROLES if TICKET_MACHINE.fire("open", "unassign", ctx_for("open", w)).ok]
    assert allowed == ["admin_on_assigned", "agent_own"]


# ---------------------------------------------------------------------------
# Eventos desconocidos y estados desconocidos
# ---------------------------------------------------------------------------

def test_unknown_event_and_state_never_raise():
    assert TICKET_MACHINE.fire("open", "explode", ctx_for("open", "admin")) == Denied(NO_TRANSITION)
    assert TICKET_MACHINE.fire("ghost", "manage", ctx_for("open", "admin")).ok is False


def test_allowed_events_for_staff_in_an_open_ticket():
    events = TICKET_MACHINE.allowed_events("open", ctx_for("open", "admin_on_assigned", is_staff_reply=True))
    assert events == ("staff_reply", "owner_message", "manage", "unassign")
