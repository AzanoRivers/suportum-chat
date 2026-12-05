"""
b25: ejecucion de la orden. `estimated_at` (staff edita, client solo ve), `payment_state` (solo staff lo ve, solo el admin lo
cambia, solo voided y held) y `extra_details` (lista label/value editable por todos, incluso en ordenes `api`).
Bases temporales via el mundo de pruebas de intake (dos proyectos, usuarios de cada rol).
"""
import asyncio
import json
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock

import pytest

import app.api.v1.orders as orders_module
from app.core import rate_limit
from app.core.order_fields import (
    normalize_estimated_at,
    normalize_extra_details,
    parse_payment_state_filter,
)
from intake_world import BASE, bearer, body, skey, world  # noqa: F401  (fixture)

ORDERS = "/api/v1/orders"
ORDER_ID = "1a2b3c4d-0000-4000-8000-000000000001"
OTHER_ID = "9f8e7d6c-0000-4000-8000-000000000002"
FOREIGN_ID = "aaaaaaaa-0000-4000-8000-000000000003"


def _when(**delta) -> str:
    return (datetime.now(timezone.utc) + timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%SZ")


@pytest.fixture
def emit(monkeypatch):
    mock = AsyncMock()
    monkeypatch.setattr(orders_module.sio, "emit", mock)
    return mock


@pytest.fixture(autouse=True)
def _clean():
    rate_limit._buckets.clear()
    yield
    rate_limit._buckets.clear()


async def _insert(world, order_id=ORDER_ID, project="proj-a", client="client_ana", source="chat", payment_state=None,
                  estimated=None, extra=None, title="Orden"):
    await world.exec(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id, source, payment_state, estimated_at,"
        " extra_details) VALUES (?, ?, 'purchase', ?, ?, 'pending', ?, ?, ?, ?, ?)",
        (order_id, project, title, json.dumps({"amount": 10, "payment": {"id": "pi_1"}}), client, source, payment_state,
         estimated, json.dumps(extra) if extra else None),
    )


def H(world, user):
    return bearer(world.users[user])


async def _patch(world, user, payload, order_id=ORDER_ID):
    return await world.ac.patch(ORDERS + "/" + order_id, json=payload, headers=H(world, user))


# ---------------------------------------------------------------------------
# Validadores puros
# ---------------------------------------------------------------------------

def test_normalize_estimated_at_accepts_and_normalizes_to_utc():
    now = datetime(2026, 12, 4, 12, 0, tzinfo=timezone.utc)
    assert normalize_estimated_at("2026-12-10T10:00:00Z", now) == "2026-12-10T10:00:00Z"
    assert normalize_estimated_at("2026-12-10T10:00:00-03:00", now) == "2026-12-10T13:00:00Z"
    assert normalize_estimated_at("2026-12-10", now) == "2026-12-10T00:00:00Z"
    assert normalize_estimated_at("2026-12-10T10:00", now) == "2026-12-10T10:00:00Z"


@pytest.mark.parametrize("value", [
    None, 5, "", "   ", "manana", "2026-13-40", "2026-12-10T25:00:00Z", "2026-12-02T11:00:00Z",  # mas de 1 dia atras
    "2029-01-01T00:00:00Z", "x" * 41,
])
def test_normalize_estimated_at_rejects_invalid_and_out_of_range(value):
    now = datetime(2026, 12, 4, 12, 0, tzinfo=timezone.utc)
    assert normalize_estimated_at(value, now) is None


def test_normalize_estimated_at_range_edges():
    now = datetime(2026, 12, 4, 12, 0, tzinfo=timezone.utc)
    assert normalize_estimated_at("2026-12-03T12:30:00Z", now) is not None
    assert normalize_estimated_at("2028-12-03T12:00:00Z", now) is not None
    assert normalize_estimated_at("2028-12-10T12:00:00Z", now) is None


def test_normalize_extra_details_rules():
    assert normalize_extra_details([]) == []
    assert normalize_extra_details([{"label": " Zona ", "value": " Norte "}]) == [{"label": "Zona", "value": "Norte"}]
    assert normalize_extra_details([{"label": "L", "value": ""}]) == [{"label": "L", "value": ""}]
    assert normalize_extra_details([{"label": "l" * 60, "value": "v" * 500}]) is not None
    bad = [
        [{"label": "l" * 61, "value": "x"}], [{"label": "x", "value": "v" * 501}], [{"label": "", "value": "x"}],
        [{"label": "   ", "value": "x"}], [{"label": "x"}], [{"label": "x", "value": "y", "extra": 1}],
        [{"label": 1, "value": "y"}], [{"label": "x", "value": None}], ["texto"], "texto", {"label": "x", "value": "y"},
        [{"label": "x", "value": "y"}] * 21, [{"label": "x\x00", "value": "y"}], [{"label": "x", "value": "a\x07b"}],
    ]
    for value in bad:
        assert normalize_extra_details(value) is None, value
    assert normalize_extra_details([{"label": "x", "value": "linea1\nlinea2\tok"}]) is not None
    assert normalize_extra_details([{"label": "x", "value": "y"}] * 20) is not None


def test_parse_payment_state_filter():
    assert parse_payment_state_filter("paid,none") == ["paid", "none"]
    assert parse_payment_state_filter("held") == ["held"]
    assert parse_payment_state_filter("paid,bogus") is None
    assert parse_payment_state_filter(",,") is None


# ---------------------------------------------------------------------------
# estimated_at
# ---------------------------------------------------------------------------

async def test_client_sees_estimated_at_but_cannot_set_it(world, emit):
    estimated = _when(days=3)
    await _insert(world, estimated=estimated)
    got = (await world.ac.get(ORDERS + "/" + ORDER_ID, headers=H(world, "client_ana"))).json()["order"]
    assert got["estimated_at"] == estimated
    assert (await _patch(world, "client_ana", {"estimated_at": _when(days=5)})).status_code == 403
    assert (await _patch(world, "client_ana", {"estimated_at": None})).status_code == 403
    assert (await _patch(world, "client_ana", {"estimated_at": "basura"})).status_code == 403  # 403 antes que 400
    created = await world.ac.post(ORDERS, json={"type": "x", "title": "t", "estimated_at": _when(days=2)}, headers=H(world, "client_ana"))
    assert created.status_code == 403
    rows = await world.sql("SELECT estimated_at FROM orders")
    assert [r["estimated_at"] for r in rows] == [estimated]


@pytest.mark.parametrize("user", ["agent_a", "admin_a"])
async def test_staff_sets_changes_and_clears_estimated_at(world, emit, user):
    await _insert(world)
    value = _when(days=4)
    resp = await _patch(world, user, {"estimated_at": value})
    assert resp.status_code == 200 and resp.json()["order"]["estimated_at"] == value
    updated = (await world.sql("SELECT updated_at FROM orders"))[0]["updated_at"]
    assert updated
    cleared = await _patch(world, user, {"estimated_at": None})
    assert cleared.status_code == 200 and cleared.json()["order"]["estimated_at"] is None
    assert emit.await_count == 2
    assert emit.await_args[1]["room"] == "orders:board"


async def test_estimated_at_is_normalized_and_range_checked_on_patch_and_create(world, emit):
    await _insert(world)
    ok = await _patch(world, "agent_a", {"estimated_at": "2030-01-01"})
    assert ok.status_code == 400  # mas de 2 anos
    ok = await _patch(world, "agent_a", {"estimated_at": _when(days=1).replace("Z", "+00:00")})
    assert ok.status_code == 200 and ok.json()["order"]["estimated_at"].endswith("Z")
    for bad in ("ayer", _when(days=-3), _when(days=800), 123, ["x"], ""):
        resp = await _patch(world, "agent_a", {"estimated_at": bad})
        assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}, bad
    created = await world.ac.post(ORDERS, json={"type": "x", "title": "t", "estimated_at": _when(days=2)}, headers=H(world, "agent_a"))
    assert created.status_code == 201 and created.json()["order"]["estimated_at"]
    bad_create = await world.ac.post(ORDERS, json={"type": "x", "title": "t", "estimated_at": _when(days=-9)}, headers=H(world, "agent_a"))
    assert bad_create.status_code == 400


# ---------------------------------------------------------------------------
# payment_state
# ---------------------------------------------------------------------------

async def test_only_admin_changes_payment_state_and_only_voided_or_held(world, emit):
    await _insert(world)
    assert (await _patch(world, "agent_a", {"payment_state": "held"})).status_code == 403
    assert (await _patch(world, "client_ana", {"payment_state": "held"})).status_code == 403
    assert (await _patch(world, "client_ana", {"payment_state": None})).status_code == 403
    assert (await world.sql("SELECT payment_state FROM orders"))[0]["payment_state"] is None
    for state in ("held", "voided"):
        resp = await _patch(world, "admin_a", {"payment_state": state})
        assert resp.status_code == 200 and resp.json()["order"]["payment_state"] == state
    for rejected in ("paid", "partial", "underpaid", "overpaid", "bogus", None, 1, ""):
        resp = await _patch(world, "admin_a", {"payment_state": rejected})
        assert resp.status_code == 400, rejected
    assert (await world.sql("SELECT payment_state FROM orders"))[0]["payment_state"] == "voided"


async def test_payment_state_cannot_be_set_on_create(world, emit):
    client = await world.ac.post(ORDERS, json={"type": "x", "title": "t", "payment_state": "paid"}, headers=H(world, "client_ana"))
    assert client.status_code == 403
    for user in ("agent_a", "admin_a"):
        resp = await world.ac.post(ORDERS, json={"type": "x", "title": "t", "payment_state": "paid"}, headers=H(world, user))
        assert resp.status_code == 400
    assert await world.sql("SELECT id FROM orders") == []


async def test_staff_sees_payment_state_in_list_detail_and_create(world, emit):
    await _insert(world, payment_state="partial")
    for user in ("agent_a", "admin_a"):
        detail = (await world.ac.get(ORDERS + "/" + ORDER_ID, headers=H(world, user))).json()["order"]
        assert detail["payment_state"] == "partial"
        listing = (await world.ac.get(ORDERS, headers=H(world, user))).json()["orders"]
        assert listing[0]["payment_state"] == "partial"
    created = (await world.ac.post(ORDERS, json={"type": "x", "title": "t"}, headers=H(world, "agent_a"))).json()["order"]
    assert "payment_state" in created and created["payment_state"] is None


async def test_client_never_receives_payment_state_anywhere(world, emit):
    await _insert(world, payment_state="held", extra=[{"label": "a", "value": "b"}])
    h = H(world, "client_ana")
    detail = (await world.ac.get(ORDERS + "/" + ORDER_ID, headers=h)).json()["order"]
    listing = (await world.ac.get(ORDERS, headers=h)).json()["orders"]
    patched = (await _patch(world, "client_ana", {"extra_details": [{"label": "x", "value": "y"}]})).json()["order"]
    created = (await world.ac.post(ORDERS, json={"type": "x", "title": "t"}, headers=h)).json()["order"]
    for order in (detail, listing[0], patched, created):
        assert "payment_state" not in order
    assert "held" not in json.dumps([detail, listing, patched, created])
    # Filtro: un client no puede usarlo (no es un filtro para el)
    for value in ("held", "paid", "none", "bogus"):
        resp = await world.ac.get(ORDERS, params={"payment_state": value}, headers=h)
        assert resp.status_code == 403 and resp.json() == {"error": {"code": "FORBIDDEN"}}


async def test_client_response_when_claiming_has_no_payment_state(world, emit):
    await world.exec(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id, source, payment_id, customer_email,"
        " payment_state) VALUES (?, 'proj-a', 'purchase', 'Compra', '{}', 'pending', NULL, 'api', 'pi_A1', 'ana@correo.com', 'paid')",
        (ORDER_ID,),
    )
    resp = await world.ac.post(
        "/api/v1/orders/claim", json={"reference": "ORD-1A2B3C4D", "payment_id": "pi_A1"}, headers=H(world, "client_ana")
    )
    assert resp.status_code == 200 and "payment_state" not in resp.json()["order"]
    # El evento va al tablero de staff y SI lleva payment_state
    assert emit.await_args[0][1]["order"]["payment_state"] == "paid"


async def test_socket_events_go_to_staff_room_only_and_carry_payment_state(world, emit):
    await _insert(world, payment_state="paid")
    await _patch(world, "admin_a", {"payment_state": "held"})
    for call in emit.await_args_list:
        assert call[1]["room"] == "orders:board"
    assert emit.await_args[0][1]["order"]["payment_state"] == "held"
    # El room del tablero no admite a un client: nunca recibe estos eventos
    from app.sockets.rooms import validate_room_access
    from app.database import get_db
    db = await get_db()
    assert not await validate_room_access("proj-a", "client_ana", "client", "orders:board", db)
    assert await validate_room_access("proj-a", "admin_a", "admin", "orders:board", db)


async def test_integration_responses_never_include_payment_state(world, emit):
    key = (await world.make_key(admin="admin_a"))["key"]
    created = await world.ac.post(BASE + "/orders", json=body(), headers=skey(key))
    assert created.status_code == 201
    order = created.json()["order"]
    assert "payment_state" not in order
    await world.exec("UPDATE orders SET payment_state = 'held' WHERE id = ?", (order["id"],))
    got = await world.ac.get(BASE + "/orders/" + order["id"], headers=skey(key))
    assert "payment_state" not in got.json()["order"]
    listing = await world.ac.get(BASE + "/orders", params={"payment_id": "pi_3NxABC"}, headers=skey(key))
    assert "payment_state" not in listing.json()["orders"][0]
    assert "held" not in got.text and "held" not in listing.text
    # El evento de creacion al tablero SI lo lleva (staff)
    assert "payment_state" in emit.await_args_list[0][0][1]["order"]


# ---------------------------------------------------------------------------
# extra_details
# ---------------------------------------------------------------------------

EXTRA = [{"label": "Zona", "value": "Norte"}, {"label": "Nota", "value": "<b>hola</b>"}]


async def test_everyone_edits_extra_details_and_it_replaces_the_list(world, emit):
    await _insert(world)
    for user in ("client_ana", "agent_a", "admin_a"):
        resp = await _patch(world, user, {"extra_details": EXTRA + [{"label": user, "value": ""}]})
        assert resp.status_code == 200, (user, resp.text)
        assert resp.json()["order"]["extra_details"] == EXTRA + [{"label": user, "value": ""}]
    cleared = await _patch(world, "client_ana", {"extra_details": []})
    assert cleared.json()["order"]["extra_details"] == []
    assert (await world.sql("SELECT extra_details FROM orders"))[0]["extra_details"] is None
    assert emit.await_count == 4 and all(c[1]["room"] == "orders:board" for c in emit.await_args_list)


async def test_extra_details_html_is_kept_as_text(world, emit):
    await _insert(world)
    resp = await _patch(world, "client_ana", {"extra_details": EXTRA})
    assert resp.json()["order"]["extra_details"][1]["value"] == "<b>hola</b>"


async def test_extra_details_limits(world, emit):
    await _insert(world)
    ok = await _patch(world, "client_ana", {"extra_details": [{"label": "l" * 60, "value": "v" * 500}] * 20})
    assert ok.status_code == 200
    for bad in (
        [{"label": "x", "value": "y"}] * 21, [{"label": "l" * 61, "value": "y"}], [{"label": "x", "value": "v" * 501}],
        [{"label": "", "value": "y"}], "texto", {"label": "x"}, None, [{"label": "x", "value": "y", "extra": 1}],
    ):
        resp = await _patch(world, "client_ana", {"extra_details": bad})
        assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}, bad


async def test_client_edits_extra_details_of_own_api_order_but_not_details(world, emit):
    await _insert(world, source="api")
    ok = await _patch(world, "client_ana", {"extra_details": EXTRA})
    assert ok.status_code == 200 and ok.json()["order"]["extra_details"] == EXTRA
    assert (await _patch(world, "client_ana", {"details": {"amount": 1}})).status_code == 403  # details sigue bloqueado
    staff = await _patch(world, "agent_a", {"extra_details": [{"label": "staff", "value": "ok"}]})
    assert staff.status_code == 200
    details = json.loads((await world.sql("SELECT details FROM orders"))[0]["details"])
    assert details["amount"] == 10 and details["payment"] == {"id": "pi_1"}  # nada tocado en details


async def test_client_cannot_edit_extra_details_of_someone_elses_order(world, emit):
    await _insert(world, order_id=OTHER_ID, client="client_otro", extra=[{"label": "a", "value": "b"}])
    resp = await _patch(world, "client_ana", {"extra_details": EXTRA}, order_id=OTHER_ID)
    assert resp.status_code == 404 and resp.json() == {"error": {"code": "NOT_FOUND"}}
    assert json.loads((await world.sql("SELECT extra_details FROM orders"))[0]["extra_details"]) == [{"label": "a", "value": "b"}]


async def test_project_isolation_for_patch_and_reads(world, emit):
    await _insert(world, order_id=FOREIGN_ID, project="proj-b", client="client_b", extra=[{"label": "k", "value": "v"}],
                  payment_state="paid", estimated=_when(days=2))
    for user in ("admin_a", "agent_a", "client_ana"):
        assert (await _patch(world, user, {"extra_details": EXTRA}, order_id=FOREIGN_ID)).status_code == 404
        assert (await world.ac.get(ORDERS + "/" + FOREIGN_ID, headers=H(world, user))).status_code == 404
    assert (await _patch(world, "admin_a", {"payment_state": "held"}, order_id=FOREIGN_ID)).status_code == 404
    assert (await _patch(world, "admin_a", {"estimated_at": _when(days=9)}, order_id=FOREIGN_ID)).status_code == 404
    row = (await world.sql("SELECT payment_state, extra_details FROM orders"))[0]
    assert row["payment_state"] == "paid" and json.loads(row["extra_details"]) == [{"label": "k", "value": "v"}]
    assert emit.await_count == 0


async def test_patch_with_only_new_fields_is_not_empty_and_empty_body_still_400(world, emit):
    await _insert(world)
    assert (await _patch(world, "agent_a", {})).status_code == 400
    assert (await _patch(world, "agent_a", {"extra_details": []})).status_code == 200


async def test_extra_details_are_never_logged_or_stored_as_events(world, emit, caplog):
    await _insert(world)
    caplog.set_level("DEBUG")
    await _patch(world, "client_ana", {"extra_details": [{"label": "SECRETO_LABEL", "value": "SECRETO_VALOR"}]})
    # Los logs de la app (suportum, suportum.security). El DEBUG de aiosqlite imprime parametros SQL por su cuenta y no es de la app.
    app_logs = " ".join(r.getMessage() for r in caplog.records if r.name.startswith("suportum"))
    assert "SECRETO" not in app_logs
    events = await world.sql("SELECT payload FROM security_events")
    assert all("SECRETO" not in e["payload"] for e in events)


# ---------------------------------------------------------------------------
# POST /orders
# ---------------------------------------------------------------------------

async def test_create_order_with_and_without_the_new_fields(world, emit):
    plain = await world.ac.post(ORDERS, json={"type": "x", "title": "t"}, headers=H(world, "client_ana"))
    assert plain.status_code == 201
    order = plain.json()["order"]
    assert order["estimated_at"] is None and order["extra_details"] == []
    rich = await world.ac.post(
        ORDERS, json={"type": "x", "title": "t", "extra_details": EXTRA}, headers=H(world, "client_ana")
    )
    assert rich.status_code == 201 and rich.json()["order"]["extra_details"] == EXTRA
    staff = await world.ac.post(
        ORDERS,
        json={"type": "x", "title": "t", "estimated_at": _when(days=2), "extra_details": EXTRA},
        headers=H(world, "admin_a"),
    )
    assert staff.status_code == 201 and staff.json()["order"]["estimated_at"]
    for bad in ({"extra_details": "x"}, {"extra_details": [{"label": "", "value": "v"}]}, {"extra_details": [EXTRA[0]] * 21}):
        resp = await world.ac.post(ORDERS, json=dict({"type": "x", "title": "t"}, **bad), headers=H(world, "client_ana"))
        assert resp.status_code == 400


# ---------------------------------------------------------------------------
# POST /integrations/orders
# ---------------------------------------------------------------------------

async def test_intake_accepts_estimated_at_and_extra_details(world, emit):
    key = (await world.make_key(admin="admin_a"))["key"]
    plain = await world.ac.post(BASE + "/orders", json=body(), headers=skey(key))
    assert plain.status_code == 201
    assert plain.json()["order"]["estimated_at"] is None and plain.json()["order"]["extra_details"] == []
    rich = await world.ac.post(
        BASE + "/orders",
        json=body(estimated_at=_when(days=5), extra_details=EXTRA, external_order_id="SHOP-2"),
        headers=skey(key),
    )
    assert rich.status_code == 201, rich.text
    order = rich.json()["order"]
    assert order["extra_details"] == EXTRA and order["estimated_at"].endswith("Z")
    # El comprador la ve en su orden una vez reclamada y el staff en el listado
    listing = (await world.ac.get(ORDERS, headers=H(world, "agent_a"))).json()["orders"]
    assert {o["id"] for o in listing} == {plain.json()["order"]["id"], order["id"]}


async def test_intake_validations(world, emit):
    key = (await world.make_key(admin="admin_a"))["key"]
    for bad in (
        {"estimated_at": "ayer"}, {"estimated_at": _when(days=-5)}, {"estimated_at": _when(days=900)}, {"estimated_at": 5},
        {"extra_details": "x"}, {"extra_details": [{"label": "x"}]}, {"extra_details": [EXTRA[0]] * 21},
        {"extra_details": [{"label": "l" * 61, "value": "v"}]}, {"extra_details": [{"label": "l", "value": "v" * 501}]},
        {"payment_state": "paid"},  # el comercio no fija el estado de pago interno (campo desconocido)
    ):
        resp = await world.ac.post(BASE + "/orders", json=body(**bad), headers=skey(key))
        assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}, bad
    assert await world.sql("SELECT id FROM orders") == []


async def test_intake_idempotency_includes_the_new_fields(world, emit):
    key = (await world.make_key(admin="admin_a"))["key"]
    payload = body(extra_details=EXTRA, estimated_at=_when(days=5))
    first = await world.ac.post(BASE + "/orders", json=payload, headers=skey(key, **{"Idempotency-Key": "K1"}))
    assert first.status_code == 201
    again = await world.ac.post(BASE + "/orders", json=payload, headers=skey(key, **{"Idempotency-Key": "K1"}))
    assert again.status_code == 200 and again.json()["duplicate"] is True
    assert again.json()["order"]["id"] == first.json()["order"]["id"]
    changed_extra = await world.ac.post(
        BASE + "/orders", json=body(extra_details=[{"label": "otro", "value": "x"}], estimated_at=payload["estimated_at"]),
        headers=skey(key, **{"Idempotency-Key": "K1"}),
    )
    assert changed_extra.status_code == 409 and changed_extra.json() == {"error": {"code": "IDEMPOTENCY_CONFLICT"}}
    changed_estimated = await world.ac.post(
        BASE + "/orders", json=body(extra_details=EXTRA, estimated_at=_when(days=6)),
        headers=skey(key, **{"Idempotency-Key": "K1"}),
    )
    assert changed_estimated.status_code == 409
    without = await world.ac.post(BASE + "/orders", json=body(), headers=skey(key, **{"Idempotency-Key": "K1"}))
    assert without.status_code == 409
    assert len(await world.sql("SELECT id FROM orders")) == 1


async def test_intake_isolation_between_projects(world, emit):
    key_a = (await world.make_key(admin="admin_a"))["key"]
    key_b = (await world.make_key(admin="admin_b"))["key"]
    a = await world.ac.post(BASE + "/orders", json=body(extra_details=EXTRA), headers=skey(key_a))
    b = await world.ac.post(BASE + "/orders", json=body(extra_details=[{"label": "B", "value": "b"}]), headers=skey(key_b))
    assert a.status_code == b.status_code == 201
    rows = await world.sql("SELECT project_id, extra_details FROM orders ORDER BY project_id")
    assert [r["project_id"] for r in rows] == ["proj-a", "proj-b"]
    assert json.loads(rows[0]["extra_details"]) == EXTRA and json.loads(rows[1]["extra_details"]) == [{"label": "B", "value": "b"}]
    assert (await world.ac.get(BASE + "/orders/" + b.json()["order"]["id"], headers=skey(key_a))).status_code == 404


# ---------------------------------------------------------------------------
# Listado: filtro payment_state y orden estimated
# ---------------------------------------------------------------------------

async def _seed_listing(world):
    plan = [
        ("o1", None, None, _when(days=5)), ("o2", "paid", None, _when(days=1)), ("o3", "held", None, None),
        ("o4", "voided", None, _when(hours=3)), ("o5", "paid", None, None), ("o6", "partial", None, _when(days=9)),
    ]
    for oid, state, _x, est in plan:
        await _insert(world, order_id=oid + "-0000-4000-8000-000000000000", client="client_ana", payment_state=state,
                      estimated=est, title=oid)


async def _titles(world, user, **params):
    resp = await world.ac.get(ORDERS, params=params, headers=H(world, user))
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_payment_state_filter_for_staff(world, emit):
    await _seed_listing(world)
    for user in ("agent_a", "admin_a"):
        paid = await _titles(world, user, payment_state="paid")
        assert sorted(o["title"] for o in paid["orders"]) == ["o2", "o5"] and paid["total"] == 2
        mixed = await _titles(world, user, payment_state="held,voided")
        assert sorted(o["title"] for o in mixed["orders"]) == ["o3", "o4"]
        none = await _titles(world, user, payment_state="none")
        assert [o["title"] for o in none["orders"]] == ["o1"]
        both = await _titles(world, user, payment_state="partial,none")
        assert sorted(o["title"] for o in both["orders"]) == ["o1", "o6"]
        # counts combina el filtro como los demas, la forma no cambia
        assert set(paid["counts"]) == {"pending", "active", "taken", "completed", "settled", "cancelled"} and paid["counts"]["pending"] == 2
    bad = await world.ac.get(ORDERS, params={"payment_state": "bogus"}, headers=H(world, "admin_a"))
    assert bad.status_code == 400


async def test_sort_by_estimated_puts_nulls_last_in_both_directions(world, emit):
    await _seed_listing(world)
    asc = (await _titles(world, "agent_a", sort="estimated", dir="asc"))["orders"]
    assert [o["title"] for o in asc][:4] == ["o4", "o2", "o1", "o6"]
    assert {o["title"] for o in asc[4:]} == {"o3", "o5"}
    desc = (await _titles(world, "agent_a", sort="estimated", dir="desc"))["orders"]
    assert [o["title"] for o in desc][:4] == ["o6", "o1", "o2", "o4"]
    assert {o["title"] for o in desc[4:]} == {"o3", "o5"}
    # Un client tambien puede ordenar por la fecha estimada (la ve), y sigue sin payment_state
    own = (await _titles(world, "client_ana", sort="estimated", dir="asc"))["orders"]
    assert [o["title"] for o in own][:4] == ["o4", "o2", "o1", "o6"] and all("payment_state" not in o for o in own)


async def test_listing_filter_does_not_cross_projects(world, emit):
    await _insert(world, order_id=FOREIGN_ID, project="proj-b", client="client_b", payment_state="held", title="ajena")
    await _insert(world, title="propia", payment_state="held")
    resp = await _titles(world, "admin_a", payment_state="held")
    assert [o["title"] for o in resp["orders"]] == ["propia"]


async def test_new_sort_value_is_validated(world, emit):
    resp = await world.ac.get(ORDERS, params={"sort": "payment_state"}, headers=H(world, "admin_a"))
    assert resp.status_code == 400


# ---------------------------------------------------------------------------
# Migracion
# ---------------------------------------------------------------------------

async def test_migration_adds_nullable_columns_and_keeps_existing_rows(world):
    cols = {r["name"]: r for r in await world.sql("SELECT name, \"notnull\" AS nn FROM pragma_table_info('orders')")}
    for name in ("estimated_at", "payment_state", "extra_details"):
        assert name in cols and cols[name]["nn"] == 0
    await _insert(world)
    row = (await world.sql("SELECT estimated_at, payment_state, extra_details FROM orders"))[0]
    assert row == {"estimated_at": None, "payment_state": None, "extra_details": None}
    from app.database import run_migrations
    await run_migrations()  # idempotente: segunda corrida sin error
    assert (await world.sql("SELECT COUNT(*) AS n FROM orders"))[0]["n"] == 1


async def test_concurrent_extra_details_patches_leave_a_valid_list(world, emit):
    await _insert(world)
    payloads = [[{"label": "n%d" % i, "value": "v"}] for i in range(8)]
    results = await asyncio.gather(*[_patch(world, "client_ana", {"extra_details": p}) for p in payloads])
    assert all(r.status_code == 200 for r in results)
    final = json.loads((await world.sql("SELECT extra_details FROM orders"))[0]["extra_details"])
    assert final in payloads


async def test_intake_retry_with_a_now_past_estimated_at_is_still_a_duplicate(world, emit):
    key = (await world.make_key(admin="admin_a"))["key"]
    payload = body(estimated_at=_when(hours=1))
    first = await world.ac.post(BASE + "/orders", json=payload, headers=skey(key, **{"Idempotency-Key": "R1"}))
    assert first.status_code == 201
    # El reloj avanza: la fecha ya cae a mas de 1 dia en el pasado (se fuerza en la base y en el cuerpo del reintento)
    past = _when(days=-3)
    await world.exec("UPDATE orders SET estimated_at = ?", (past,))
    retry_body = dict(payload, estimated_at=past)
    # El mismo cuerpo exacto que el original sigue siendo un reintento; con otro valor es un conflicto, nunca un 400 de rango
    same = await world.ac.post(BASE + "/orders", json=payload, headers=skey(key, **{"Idempotency-Key": "R1"}))
    assert same.status_code == 200 and same.json()["duplicate"] is True
    other = await world.ac.post(BASE + "/orders", json=retry_body, headers=skey(key, **{"Idempotency-Key": "R1"}))
    assert other.status_code == 409
    assert len(await world.sql("SELECT id FROM orders")) == 1


async def test_intake_retry_when_the_clock_passes_the_range(world, emit, monkeypatch):
    import app.core.order_fields as fields
    key = (await world.make_key(admin="admin_a"))["key"]
    payload = body(estimated_at=_when(hours=2))
    first = await world.ac.post(BASE + "/orders", json=payload, headers=skey(key, **{"Idempotency-Key": "R2"}))
    assert first.status_code == 201
    real = fields.normalize_estimated_at
    future_now = datetime.now(timezone.utc) + timedelta(days=10)
    monkeypatch.setattr(
        fields, "normalize_estimated_at", lambda value, now=None, check_range=True: real(value, future_now, check_range)
    )
    import app.api.v1.integrations as integrations
    monkeypatch.setattr(integrations, "normalize_estimated_at", fields.normalize_estimated_at)
    retry = await world.ac.post(BASE + "/orders", json=payload, headers=skey(key, **{"Idempotency-Key": "R2"}))
    assert retry.status_code == 200 and retry.json()["duplicate"] is True
    # Sin Idempotency-Key (o con una nueva) es una creacion y ahi el rango SI se exige
    fresh = await world.ac.post(BASE + "/orders", json=payload, headers=skey(key, **{"Idempotency-Key": "R3"}))
    assert fresh.status_code == 400 and fresh.json() == {"error": {"code": "VALIDATION_ERROR"}}
    # La forma y el formato se validan siempre
    bad = await world.ac.post(BASE + "/orders", json=body(estimated_at="ayer"), headers=skey(key, **{"Idempotency-Key": "R2"}))
    assert bad.status_code == 400
    assert len(await world.sql("SELECT id FROM orders")) == 1
