"""
Motor de maquinas de estados (b15): una maquina de juguete, sin base de datos ni red.

Cubre: guardas en orden con primer fallo gana, origen ANY y conjuntos, destino fijo/STAY/calculado, fallback
entre transiciones, allowed_events, estados finales, que nada lance y que to_dict sea estable.
"""
import json
from dataclasses import dataclass
from typing import Optional

from app.core.machines.engine import (
    ANY, GUARD_ERROR, NO_TRANSITION, STAY, UNKNOWN_STATE, Allowed, Denied, Guard, Machine, State, Transition,
)


@dataclass(frozen=True)
class Ctx:
    role: str = "user"
    paid: bool = True
    stock: int = 1


def _need_role(ctx: Ctx, payload: object) -> Optional[str]:
    return None if ctx.role == "admin" else "FORBIDDEN"


def _need_paid(ctx: Ctx, payload: object) -> Optional[str]:
    return None if ctx.paid else "NOT_PAID"


def _need_stock(ctx: Ctx, payload: object) -> Optional[str]:
    return None if ctx.stock > 0 else "NO_STOCK"


def _boom(ctx: Ctx, payload: object) -> Optional[str]:
    return {}["missing"]


def _from_payload(ctx: Ctx, payload: dict) -> str:
    return payload["to"]


def _bad_target(ctx: Ctx, payload: object) -> str:
    return {}["missing"]


ROLE = Guard("need_role", _need_role)
PAID = Guard("need_paid", _need_paid)
STOCK = Guard("need_stock", _need_stock)
BOOM = Guard("boom", _boom)

TOY: Machine = Machine(
    name="toy",
    states=(State("draft"), State("sent"), State("done", final=True), State("void", final=True)),
    initial="draft",
    transitions=(
        Transition("draft", "send", "sent", (ROLE, PAID, STOCK)),
        Transition(frozenset({"sent", "draft"}), "poke", STAY),
        Transition("sent", "finish", "done", (PAID,)),
        Transition(ANY, "cancel", "void", (ROLE,)),
        Transition(ANY, "jump", _from_payload, (ROLE,)),
        # Dos transiciones para el mismo evento: la segunda es el respaldo de la primera.
        Transition("draft", "route", "sent", (PAID,)),
        Transition("draft", "route", "done"),
        Transition("draft", "boom", "sent", (BOOM,)),
        Transition("draft", "badtarget", _bad_target),
    ),
)


def test_definition_is_valid():
    assert TOY.validate() == []
    assert TOY.state_names == ("draft", "sent", "done", "void")
    assert TOY.final_states == frozenset({"done", "void"})
    assert TOY.is_final("done") and not TOY.is_final("draft")


def test_allowed_returns_the_target():
    assert TOY.fire("draft", "send", Ctx(role="admin")) == Allowed("sent")
    assert TOY.can("draft", "send", Ctx(role="admin")).ok is True


def test_guards_run_in_order_and_the_first_failure_wins():
    # Fallan las tres: gana la primera declarada
    assert TOY.fire("draft", "send", Ctx(role="user", paid=False, stock=0)) == Denied("FORBIDDEN")
    assert TOY.fire("draft", "send", Ctx(role="admin", paid=False, stock=0)) == Denied("NOT_PAID")
    assert TOY.fire("draft", "send", Ctx(role="admin", paid=True, stock=0)) == Denied("NO_STOCK")


def test_no_matching_transition_and_unknown_state_are_values_not_exceptions():
    assert TOY.fire("sent", "send", Ctx(role="admin")) == Denied(NO_TRANSITION)
    assert TOY.fire("draft", "nope", Ctx()) == Denied(NO_TRANSITION)
    assert TOY.fire("ghost", "send", Ctx(role="admin")) == Denied(UNKNOWN_STATE)


def test_any_source_and_set_source():
    for state in TOY.state_names:
        assert TOY.fire(state, "cancel", Ctx(role="admin")) == Allowed("void")
        assert TOY.fire(state, "cancel", Ctx(role="user")) == Denied("FORBIDDEN")
    assert TOY.fire("sent", "poke", Ctx()) == Allowed("sent")
    assert TOY.fire("draft", "poke", Ctx()) == Allowed("draft")
    assert TOY.fire("done", "poke", Ctx()) == Denied(NO_TRANSITION)


def test_computed_target_reads_the_payload():
    assert TOY.fire("draft", "jump", Ctx(role="admin"), {"to": "done"}) == Allowed("done")
    assert TOY.fire("sent", "jump", Ctx(role="admin"), {"to": "draft"}) == Allowed("draft")
    # Si las guardas fallan el destino ni se calcula
    assert TOY.fire("draft", "jump", Ctx(role="user"), {"to": "done"}) == Denied("FORBIDDEN")


def test_fallback_transition_for_the_same_event():
    assert TOY.fire("draft", "route", Ctx(paid=True)) == Allowed("sent")
    assert TOY.fire("draft", "route", Ctx(paid=False)) == Allowed("done")


def test_allowed_events():
    assert TOY.allowed_events("draft", Ctx(role="admin")) == ("send", "poke", "cancel", "route")
    assert TOY.allowed_events("draft", Ctx(role="user", paid=False)) == ("poke", "route")
    assert "send" not in TOY.allowed_events("draft", Ctx(role="admin", stock=0))
    assert TOY.allowed_events("done", Ctx(role="user")) == ()


def test_nothing_raises_even_with_buggy_guards_or_targets():
    assert TOY.fire("draft", "boom", Ctx()) == Denied(GUARD_ERROR)
    assert TOY.fire("draft", "badtarget", Ctx()) == Denied(GUARD_ERROR)
    # Payload ausente o de otro tipo: la guarda/destino con bug se convierte en Denied, no en excepcion
    assert TOY.fire("draft", "jump", Ctx(role="admin"), None) == Denied(GUARD_ERROR)
    assert TOY.fire("draft", "send", None) == Denied(GUARD_ERROR)


def test_to_dict_is_stable_and_json_serializable():
    first = TOY.to_dict()
    second = TOY.to_dict()
    assert first == second
    assert json.dumps(first, sort_keys=False) == json.dumps(second, sort_keys=False)
    assert first["initial"] == "draft"
    assert first["states"][2] == {"name": "done", "final": True}
    by_event = {t["event"]: t for t in first["transitions"]}
    assert by_event["send"]["guards"] == ["need_role", "need_paid", "need_stock"]
    assert by_event["poke"]["source"] == ["draft", "sent"]
    assert by_event["poke"]["target"] == "STAY"
    assert by_event["cancel"]["source"] == "ANY"
    assert by_event["jump"]["target"] == {"computed": "_from_payload"}
    assert first["events"] == ["send", "poke", "finish", "cancel", "jump", "route", "boom", "badtarget"]


def test_describe_lists_every_transition():
    text = TOY.describe()
    assert "machine toy" in text and text.count("--") >= len(TOY.transitions) * 2


def test_validate_reports_problems_without_raising():
    bad: Machine = Machine("bad", (State("a"),), "z", (Transition("q", "go", "w"),))
    problems = bad.validate()
    assert any("initial" in p for p in problems)
    assert any("unknown source q" in p for p in problems)
    assert any("unknown target w" in p for p in problems)
