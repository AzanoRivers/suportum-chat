"""
b26: wallet (libro de movimientos inmutable), pago de ordenes y estado `settled`.
Bases temporales via el mundo de pruebas de intake (dos proyectos, usuarios de cada rol).
"""
import asyncio
import json
from unittest.mock import AsyncMock

import pytest

import app.api.v1.orders as orders_module
from app.api.v1.orders import VALID_STATUSES, validate_order_transition
from app.api.v1.router import router as v1_router
from app.core import rate_limit, security_events, wallet
from app.database import get_db
from app.sockets.rooms import validate_room_access
from intake_world import bearer, world  # noqa: F401  (fixture)

ORDERS = "/api/v1/orders"
WALLET = "/api/v1/wallet"
OID = "1a2b3c4d-0000-4000-8000-000000000001"
OID2 = "1a2b3c4d-0000-4000-8000-000000000002"
FOREIGN = "aaaaaaaa-0000-4000-8000-000000000003"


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


def H(world, user):
    return bearer(world.users[user])


async def _order(world, order_id=OID, status="completed", agent="agent_a", client="client_ana", project="proj-a",
                 source="chat", details=None, payment_state=None):
    await world.exec(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id, agent_id, source, payment_state)"
        " VALUES (?, ?, 'purchase', 'Orden', ?, ?, ?, ?, ?, ?)",
        (order_id, project, json.dumps(details or {}), status, client, agent, source, payment_state),
    )


async def _pay(world, payload, user="admin_a", order_id=OID, key=None):
    headers = H(world, user)
    if key is not None:
        headers["Idempotency-Key"] = key
    return await world.ac.post(ORDERS + "/" + order_id + "/payment", json=payload, headers=headers)


async def _balance(world, user):
    return (await world.ac.get(WALLET, headers=H(world, user))).json()["balances"]


async def _entries(world, order_id=None):
    if order_id is None:
        return await world.sql("SELECT * FROM wallet_entries ORDER BY rowid")
    return await world.sql("SELECT * FROM wallet_entries WHERE order_id = ? ORDER BY rowid", (order_id,))


# ---------------------------------------------------------------------------
# Estado settled y transiciones
# ---------------------------------------------------------------------------

def test_settled_is_a_status_and_completed_is_no_longer_terminal():
    assert "settled" in VALID_STATUSES
    assert validate_order_transition("completed", "settled", "admin") is True
    assert validate_order_transition("completed", "settled", "agent") is False
    assert validate_order_transition("completed", "settled", "client") is False
    assert validate_order_transition("completed", "cancelled", "admin") is False
    assert validate_order_transition("completed", "taken", "admin") is False
    assert validate_order_transition("settled", "completed", "admin") is False
    assert validate_order_transition("settled", "cancelled", "admin") is False
    assert validate_order_transition("cancelled", "pending", "admin") is False


@pytest.mark.parametrize("user", ["admin_a", "agent_a", "client_ana"])
async def test_patch_status_settled_is_rejected(world, emit, user):
    await _order(world, status="completed")
    resp = await world.ac.patch(ORDERS + "/" + OID, json={"status": "settled"}, headers=H(world, user))
    assert resp.status_code == 400
    assert resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert (await world.sql("SELECT status FROM orders"))[0]["status"] == "completed"


async def test_listing_counts_and_filter_include_settled(world, emit):
    await _order(world, OID, status="completed")
    await _order(world, OID2, status="completed")
    assert (await _pay(world, {"state": "paid", "amount": 1000}, order_id=OID2)).status_code == 201
    resp = await world.ac.get(ORDERS, headers=H(world, "admin_a"))
    assert resp.json()["counts"] == {"pending": 0, "active": 0, "taken": 0, "completed": 1, "settled": 1, "cancelled": 0}
    only = await world.ac.get(ORDERS + "?status=settled", headers=H(world, "admin_a"))
    assert [o["id"] for o in only.json()["orders"]] == [OID2]


# ---------------------------------------------------------------------------
# Pago: movimientos y saldos
# ---------------------------------------------------------------------------

async def test_paid_on_completed_settles_and_moves_money(world, emit):
    await _order(world)
    resp = await _pay(world, {"state": "paid", "amount": 5000, "note": "Transferencia"})
    assert resp.status_code == 201
    data = resp.json()
    assert set(data) == {"payment", "order", "total_paid", "entries", "duplicate"}
    assert data["duplicate"] is False and data["total_paid"] == 5000
    assert data["order"]["status"] == "settled" and data["order"]["payment_state"] == "paid"
    payment = data["payment"]
    assert set(payment) == {"id", "order_id", "state", "amount", "currency", "note", "created_by", "created_at"}
    assert payment["state"] == "paid" and payment["amount"] == 5000 and payment["currency"] == "USD"
    assert payment["created_by"] == "admin_a" and payment["note"] == "Transferencia"
    assert len(data["entries"]) == 2
    by_user = {e["user_id"]: e for e in data["entries"]}
    assert by_user["agent_a"]["kind"] == "asset" and by_user["client_ana"]["kind"] == "liability"
    entry = by_user["agent_a"]
    assert set(entry) == {
        "id", "user_id", "kind", "amount", "currency", "concept", "source", "order_id", "order_reference", "order_title",
        "order_payment_id", "reversal_of", "reversed", "created_by", "created_at", "operation", "transfer_id", "counterparty",
    }
    assert entry["amount"] == 5000 and entry["source"] == "order" and entry["concept"] == "ORDER_PAYMENT"
    assert entry["order_id"] == OID and entry["order_reference"] == "ORD-1A2B3C4D" and entry["order_payment_id"] == payment["id"]
    assert entry["reversal_of"] is None and entry["reversed"] is False

    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 5000, "assets": 5000, "liabilities": 0}]
    assert await _balance(world, "client_ana") == [{"currency": "USD", "balance": -5000, "assets": 0, "liabilities": 5000}]
    assert await _balance(world, "admin_a") == [{"currency": "USD", "balance": 0, "assets": 0, "liabilities": 0}]  # solo la moneda por defecto, en ceros
    own = (await world.ac.get(WALLET, headers=H(world, "agent_a"))).json()
    assert own["counts"] == {"entries": 1, "assets": 1, "liabilities": 0}
    row = (await world.sql("SELECT status, payment_state FROM orders"))[0]
    assert row == {"status": "settled", "payment_state": "paid"}


@pytest.mark.parametrize("state", ["partial", "underpaid", "overpaid"])
async def test_non_final_money_states_move_money_without_settling(world, emit, state):
    await _order(world)
    resp = await _pay(world, {"state": state, "amount": 1234})
    assert resp.status_code == 201
    assert resp.json()["order"]["status"] == "completed" and resp.json()["order"]["payment_state"] == state
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 1234, "assets": 1234, "liabilities": 0}]
    assert len(await _entries(world)) == 2


async def test_paid_on_a_non_completed_order_only_stores_the_state_and_completing_settles(world, emit):
    await _order(world, status="taken")
    resp = await _pay(world, {"state": "paid", "amount": 700})
    assert resp.status_code == 201 and resp.json()["order"]["status"] == "taken"
    assert resp.json()["order"]["payment_state"] == "paid"
    done = await world.ac.patch(ORDERS + "/" + OID, json={"status": "completed"}, headers=H(world, "agent_a"))
    assert done.status_code == 200 and done.json()["order"]["status"] == "settled"


async def test_several_partials_accumulate_and_list_payments(world, emit):
    await _order(world)
    first = await _pay(world, {"state": "partial", "amount": 1000})
    second = await _pay(world, {"state": "partial", "amount": 2500})
    last = await _pay(world, {"state": "paid", "amount": 500})
    assert [r.status_code for r in (first, second, last)] == [201, 201, 201]
    assert [r.json()["total_paid"] for r in (first, second, last)] == [1000, 3500, 4000]
    assert last.json()["order"]["status"] == "settled"
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 4000, "assets": 4000, "liabilities": 0}]
    listing = await world.ac.get(ORDERS + "/" + OID + "/payments", headers=H(world, "agent_a"))
    assert listing.status_code == 200
    body = listing.json()
    assert body["total_paid"] == 4000 and body["currency"] == "USD"
    assert [p["amount"] for p in body["payments"]] == [1000, 2500, 500]
    assert [p["state"] for p in body["payments"]] == ["partial", "partial", "paid"]


async def test_guest_order_only_credits_the_agent(world, emit):
    await _order(world, client=None, source="api")
    resp = await _pay(world, {"state": "paid", "amount": 900})
    assert resp.status_code == 201 and len(resp.json()["entries"]) == 1
    assert resp.json()["entries"][0]["user_id"] == "agent_a"
    assert [e["user_id"] for e in await _entries(world)] == ["agent_a"]
    assert resp.json()["order"]["status"] == "settled"


async def test_currency_comes_from_the_order_then_the_project_setting(world, emit):
    await _order(world, OID, details={"currency": "EUR"})
    await _order(world, OID2)
    await world.exec("UPDATE projects SET settings = ? WHERE id = 'proj-a'", (json.dumps({"wallet_currency": "ARS"}),))
    eur = await _pay(world, {"state": "partial", "amount": 100}, order_id=OID)
    ars = await _pay(world, {"state": "partial", "amount": 100}, order_id=OID2)
    assert eur.json()["payment"]["currency"] == "EUR" and ars.json()["payment"]["currency"] == "ARS"
    assert [b["currency"] for b in await _balance(world, "agent_a")] == ["ARS", "EUR"]
    # otra moneda que la de la orden: invalido
    assert (await _pay(world, {"state": "partial", "amount": 5, "currency": "USD"}, order_id=OID)).status_code == 400


async def test_payment_errors_leave_nothing_behind(world, emit):
    await _order(world, OID, agent=None)
    await _order(world, OID2, status="cancelled")
    no_agent = await _pay(world, {"state": "paid", "amount": 100}, order_id=OID)
    assert no_agent.status_code == 409 and no_agent.json() == {"error": {"code": "NO_AGENT"}}
    cancelled = await _pay(world, {"state": "paid", "amount": 100}, order_id=OID2)
    assert cancelled.status_code == 409 and cancelled.json() == {"error": {"code": "ORDER_CANCELLED"}}
    missing = await _pay(world, {"state": "paid", "amount": 100}, order_id=FOREIGN)
    assert missing.status_code == 404
    assert await _entries(world) == []
    assert await world.sql("SELECT * FROM order_payments") == []
    assert emit.await_count == 0


async def test_paying_a_settled_order_again_is_already_settled(world, emit):
    await _order(world)
    assert (await _pay(world, {"state": "paid", "amount": 100})).status_code == 201
    again = await _pay(world, {"state": "paid", "amount": 100})
    assert again.status_code == 409 and again.json() == {"error": {"code": "ALREADY_SETTLED"}}
    partial = await _pay(world, {"state": "partial", "amount": 100})
    assert partial.status_code == 409
    assert len(await _entries(world)) == 2


async def test_paid_state_blocks_further_money_even_if_not_completed(world, emit):
    await _order(world, status="taken")
    assert (await _pay(world, {"state": "paid", "amount": 100})).status_code == 201
    again = await _pay(world, {"state": "paid", "amount": 100})
    assert again.status_code == 409 and again.json()["error"]["code"] == "ALREADY_SETTLED"


# ---------------------------------------------------------------------------
# Anulado y retenido
# ---------------------------------------------------------------------------

async def test_voided_reverses_every_entry_exactly_once(world, emit):
    await _order(world)
    await _pay(world, {"state": "partial", "amount": 1000})
    await _pay(world, {"state": "paid", "amount": 2000})
    voided = await _pay(world, {"state": "voided", "note": "Error"})
    assert voided.status_code == 201
    data = voided.json()
    assert data["order"]["payment_state"] == "voided"
    assert data["order"]["status"] == "settled"  # un settled no cambia de estado
    assert data["payment"]["state"] == "voided" and data["payment"]["amount"] == 3000
    assert len(data["entries"]) == 4
    assert all(e["reversal_of"] is not None and e["concept"] == "ORDER_REVERSAL" for e in data["entries"])
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 0, "assets": 3000, "liabilities": 3000}]
    assert await _balance(world, "client_ana") == [{"currency": "USD", "balance": 0, "assets": 3000, "liabilities": 3000}]
    rows = await _entries(world)
    assert len(rows) == 8
    originals = {r["id"]: r for r in rows if r["reversal_of"] is None}
    for rev in (r for r in rows if r["reversal_of"] is not None):
        original = originals[rev["reversal_of"]]
        assert rev["user_id"] == original["user_id"] and rev["amount"] == original["amount"]
        assert rev["kind"] != original["kind"] and rev["currency"] == original["currency"]
    again = await _pay(world, {"state": "voided"})
    assert again.status_code == 409 and again.json() == {"error": {"code": "ALREADY_VOIDED"}}
    assert len(await _entries(world)) == 8
    # el indice unico impide revertir dos veces el mismo movimiento aunque se intente por SQL
    db = await get_db()
    victim = next(iter(originals))
    with pytest.raises(Exception):
        await db.execute(
            "INSERT INTO wallet_entries (id, project_id, user_id, kind, amount, currency, concept, source, reversal_of,"
            " created_by, created_at) VALUES ('dup', 'proj-a', 'agent_a', 'liability', 1, 'USD', 'x', 'admin', ?, 'a', 'now')",
            (victim,),
        )
    await db.rollback()


async def test_voided_on_a_completed_order_keeps_the_status_and_allows_paying_again(world, emit):
    await _order(world)
    await _pay(world, {"state": "overpaid", "amount": 800})
    voided = await _pay(world, {"state": "voided"})
    assert voided.status_code == 201 and voided.json()["order"]["status"] == "completed"
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 0, "assets": 800, "liabilities": 800}]
    repaid = await _pay(world, {"state": "paid", "amount": 300})
    assert repaid.status_code == 201 and repaid.json()["total_paid"] == 300
    assert repaid.json()["order"]["status"] == "settled"
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 300, "assets": 1100, "liabilities": 800}]


async def test_held_marks_without_moving_money(world, emit):
    await _order(world)
    held = await _pay(world, {"state": "held", "note": "Revisar"})
    assert held.status_code == 201
    assert held.json()["entries"] == [] and held.json()["order"]["payment_state"] == "held"
    assert held.json()["order"]["status"] == "completed"
    assert await _entries(world) == []
    assert (await _pay(world, {"state": "held", "amount": 5})).status_code == 400
    # luego se puede cobrar
    assert (await _pay(world, {"state": "paid", "amount": 50})).status_code == 201


async def test_patch_voided_with_live_entries_must_use_the_payment_endpoint(world, emit):
    await _order(world)
    await _pay(world, {"state": "partial", "amount": 100})
    resp = await world.ac.patch(ORDERS + "/" + OID, json={"payment_state": "voided"}, headers=H(world, "admin_a"))
    assert resp.status_code == 409 and resp.json() == {"error": {"code": "PAYMENT_ENDPOINT_REQUIRED"}}
    await _order(world, OID2)
    ok = await world.ac.patch(ORDERS + "/" + OID2, json={"payment_state": "voided"}, headers=H(world, "admin_a"))
    assert ok.status_code == 200 and ok.json()["order"]["payment_state"] == "voided"


# ---------------------------------------------------------------------------
# Idempotencia
# ---------------------------------------------------------------------------

async def test_idempotency_key_same_body_returns_the_same_result(world, emit):
    await _order(world)
    first = await _pay(world, {"state": "partial", "amount": 1000}, key="pay-1")
    emitted = emit.await_count
    second = await _pay(world, {"state": "partial", "amount": 1000}, key="pay-1")
    assert first.status_code == 201 and second.status_code == 200
    assert second.json()["duplicate"] is True and first.json()["duplicate"] is False
    assert second.json()["payment"]["id"] == first.json()["payment"]["id"]
    assert [e["id"] for e in second.json()["entries"]] == [e["id"] for e in first.json()["entries"]]
    assert second.json()["total_paid"] == 1000
    assert len(await _entries(world)) == 2
    assert emit.await_count == emitted  # un reintento no vuelve a emitir


async def test_idempotency_key_with_another_body_is_a_conflict(world, emit):
    await _order(world)
    await _pay(world, {"state": "partial", "amount": 1000}, key="pay-1")
    other_amount = await _pay(world, {"state": "partial", "amount": 999}, key="pay-1")
    other_state = await _pay(world, {"state": "underpaid", "amount": 1000}, key="pay-1")
    other_order = await _order(world, OID2)
    to_other_order = await _pay(world, {"state": "partial", "amount": 1000}, key="pay-1", order_id=OID2)
    for resp in (other_amount, other_state, to_other_order):
        assert resp.status_code == 409 and resp.json() == {"error": {"code": "IDEMPOTENCY_CONFLICT"}}
    assert other_order is None
    assert len(await _entries(world)) == 2


@pytest.mark.parametrize("key", ["", "   ", "x" * 121, "a\x01b"])
async def test_invalid_idempotency_key_is_rejected(world, emit, key):
    await _order(world)
    resp = await _pay(world, {"state": "partial", "amount": 5}, key=key)
    assert resp.status_code == 400 and await _entries(world) == []


# ---------------------------------------------------------------------------
# Validacion y permisos
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("payload", [
    {"state": "paid"}, {"state": "paid", "amount": None}, {"state": "paid", "amount": 0}, {"state": "paid", "amount": -5},
    {"state": "paid", "amount": 5.5}, {"state": "paid", "amount": 5.0}, {"state": "paid", "amount": 10 ** 12 + 1},
    {"state": "paid", "amount": "100"}, {"state": "paid", "amount": True}, {"state": "bogus", "amount": 5},
    {"amount": 5}, {"state": 5, "amount": 5}, {"state": "paid", "amount": 5, "currency": "usd"},
    {"state": "paid", "amount": 5, "currency": "USDX"}, {"state": "paid", "amount": 5, "extra": 1},
    {"state": "paid", "amount": 5, "note": "n" * 501}, {"state": "paid", "amount": 5, "note": 5},
    {"state": "voided", "amount": 5},
])
async def test_invalid_payment_bodies_are_rejected(world, emit, payload):
    await _order(world)
    resp = await _pay(world, payload)
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert await _entries(world) == [] and await world.sql("SELECT * FROM order_payments") == []


async def test_the_maximum_amount_is_accepted(world, emit):
    await _order(world)
    resp = await _pay(world, {"state": "partial", "amount": 10 ** 12})
    assert resp.status_code == 201
    assert (await _balance(world, "agent_a"))[0]["balance"] == 10 ** 12


@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_can_pay(world, emit, user):
    await _order(world)
    resp = await _pay(world, {"state": "paid", "amount": 5}, user=user)
    assert resp.status_code == 403
    assert await _entries(world) == []


async def test_payments_list_is_staff_only_and_project_scoped(world, emit):
    await _order(world)
    assert (await world.ac.get(ORDERS + "/" + OID + "/payments", headers=H(world, "client_ana"))).status_code == 403
    assert (await world.ac.get(ORDERS + "/" + OID + "/payments", headers=H(world, "admin_b"))).status_code == 404
    assert (await world.ac.get(ORDERS + "/" + OID + "/payments", headers=H(world, "admin_a"))).status_code == 200


async def test_payment_is_isolated_between_projects(world, emit):
    await _order(world)
    resp = await _pay(world, {"state": "paid", "amount": 5}, user="admin_b")
    assert resp.status_code == 404
    assert await _entries(world) == []
    # mismo id de orden en otro proyecto: el movimiento queda en el suyo
    await _order(world, OID2, project="proj-b", agent="agent_b", client="client_b")
    assert (await _pay(world, {"state": "paid", "amount": 5}, user="admin_b", order_id=OID2)).status_code == 201
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 0, "assets": 0, "liabilities": 0}]
    assert (await _balance(world, "agent_b"))[0]["balance"] == 5
    rows = await world.sql("SELECT DISTINCT project_id FROM wallet_entries")
    assert [r["project_id"] for r in rows] == ["proj-b"]


async def test_client_never_receives_payment_state_from_the_payment_flow(world, emit):
    await _order(world)
    await _pay(world, {"state": "partial", "amount": 5})
    resp = await world.ac.get(ORDERS + "/" + OID, headers=H(world, "client_ana"))
    assert "payment_state" not in resp.json()["order"]
    board = [c for c in emit.await_args_list if c.args[0] == "order:updated"]
    assert board and board[-1].kwargs["room"] == "orders:board"
    assert board[-1].args[1]["order"]["payment_state"] == "partial"


# ---------------------------------------------------------------------------
# Atomicidad y concurrencia
# ---------------------------------------------------------------------------

async def test_a_failure_in_the_middle_leaves_nothing(world, emit, monkeypatch):
    await _order(world)
    real = wallet.create_entry
    calls = {"n": 0}

    async def flaky(*args, **kwargs):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("boom")
        return await real(*args, **kwargs)

    monkeypatch.setattr(wallet, "create_entry", flaky)
    resp = await _pay(world, {"state": "paid", "amount": 500})
    assert resp.status_code == 500 and resp.json() == {"error": {"code": "INTERNAL_ERROR"}}
    assert calls["n"] == 2
    assert await _entries(world) == []
    assert await world.sql("SELECT * FROM order_payments") == []
    row = (await world.sql("SELECT status, payment_state FROM orders"))[0]
    assert row == {"status": "completed", "payment_state": None}
    assert emit.await_count == 0
    monkeypatch.setattr(wallet, "create_entry", real)
    assert (await _pay(world, {"state": "paid", "amount": 500})).status_code == 201


async def test_a_failed_transfer_leaves_nothing(world, emit, monkeypatch):
    async def broken(*args, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(wallet, "create_entry", broken)
    resp = await world.ac.post(
        WALLET + "/transfer", json={"operation": "topup", "amount": 5, "currency": "USD", "concept": "x"},
        headers=H(world, "admin_a"),
    )
    assert resp.status_code == 500
    assert await _entries(world) == []


async def test_parallel_double_payment_does_not_duplicate_movements(world, emit):
    await _order(world)
    results = await asyncio.gather(
        _pay(world, {"state": "paid", "amount": 1000}), _pay(world, {"state": "paid", "amount": 1000}),
    )
    assert sorted(r.status_code for r in results) == [201, 409]
    assert len(await _entries(world)) == 2
    assert len(await world.sql("SELECT * FROM order_payments")) == 1
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 1000, "assets": 1000, "liabilities": 0}]


async def test_parallel_retry_with_the_same_key_creates_one_payment(world, emit):
    await _order(world)
    results = await asyncio.gather(*[
        _pay(world, {"state": "partial", "amount": 100}, key="same") for _ in range(4)
    ])
    assert sorted(r.status_code for r in results) == [200, 200, 200, 201]
    assert len(await _entries(world)) == 2


async def test_parallel_voids_reverse_once(world, emit):
    await _order(world)
    await _pay(world, {"state": "partial", "amount": 100})
    results = await asyncio.gather(*[_pay(world, {"state": "voided"}) for _ in range(3)])
    assert sorted(r.status_code for r in results) == [201, 409, 409]
    assert len(await _entries(world)) == 4


# ---------------------------------------------------------------------------
# Socket: wallet:updated solo al dueno
# ---------------------------------------------------------------------------

async def test_wallet_updated_goes_only_to_each_owner_room_with_only_their_balance(world, emit):
    await _order(world)
    await _pay(world, {"state": "paid", "amount": 2500})
    wallet_calls = [c for c in emit.await_args_list if c.args[0] == "wallet:updated"]
    assert len(wallet_calls) == 2
    rooms = {c.kwargs["room"]: c.args[1] for c in wallet_calls}
    assert set(rooms) == {"user:agent_a", "user:client_ana"}
    assert all(c.kwargs["namespace"] == "/sproj_key_a" for c in wallet_calls)
    assert rooms["user:agent_a"] == {
        "user_id": "agent_a", "balances": [{"currency": "USD", "balance": 2500, "assets": 2500, "liabilities": 0}],
    }
    assert rooms["user:client_ana"] == {
        "user_id": "client_ana", "balances": [{"currency": "USD", "balance": -2500, "assets": 0, "liabilities": 2500}],
    }
    assert all("to" not in c.kwargs and "skip_sid" not in c.kwargs for c in wallet_calls)


async def test_nobody_can_join_another_users_personal_room(world, emit):
    db = await get_db()
    for user in ("admin_a", "agent_a", "client_ana"):
        info = world.users[user]
        assert await validate_room_access("proj-a", info["id"], info["role"], "user:client_otro", db) is False
        assert await validate_room_access("proj-a", info["id"], info["role"], "user:agent_a", db) is False


async def test_held_and_duplicate_payments_do_not_emit_wallet_updates(world, emit):
    await _order(world)
    await _pay(world, {"state": "held"})
    assert [c for c in emit.await_args_list if c.args[0] == "wallet:updated"] == []


# ---------------------------------------------------------------------------
# GET /wallet/entries
# ---------------------------------------------------------------------------

async def _seed_agent_ledger(world):
    db = await get_db()
    rows = [
        ("e1", "asset", 1000, "USD", "Premio alfa", "2026-01-01T10:00:00Z"),
        ("e2", "liability", 300, "USD", "Retiro", "2026-01-02T10:00:00Z"),
        ("e3", "asset", 5000, "EUR", "Premio beta", "2026-01-03T10:00:00Z"),
        ("e4", "asset", 200, "USD", "Ajuste", "2026-01-04T23:59:59Z"),
        ("e5", "asset", 700, "USD", "Otra cuenta", "2026-01-02T10:00:00Z"),
    ]
    for eid, kind, amount, currency, concept, at in rows:
        user = "agent_a" if eid != "e5" else "client_ana"
        await db.execute(
            "INSERT INTO wallet_entries (id, project_id, user_id, kind, amount, currency, concept, source, created_by,"
            " created_at) VALUES (?, 'proj-a', ?, ?, ?, ?, ?, 'admin', 'admin_a', ?)",
            (eid, user, kind, amount, currency, concept, at),
        )
    await db.commit()


async def test_entries_are_own_only_with_totals_and_default_order(world, emit):
    await _seed_agent_ledger(world)
    resp = await world.ac.get(WALLET + "/entries", headers=H(world, "agent_a"))
    assert resp.status_code == 200
    data = resp.json()
    assert set(data) == {"entries", "total", "limit", "offset", "totals"}
    assert [e["id"] for e in data["entries"]] == ["e4", "e3", "e2", "e1"]  # mas nuevo primero
    assert data["total"] == 4 and data["limit"] == 50 and data["offset"] == 0
    assert data["totals"] == [
        {"currency": "EUR", "balance": 5000, "assets": 5000, "liabilities": 0, "entries": 1},
        {"currency": "USD", "balance": 900, "assets": 1200, "liabilities": 300, "entries": 3},
    ]
    assert data["entries"][0]["order_id"] is None and data["entries"][0]["order_reference"] is None


async def test_entries_filters_sort_and_pagination(world, emit):
    await _seed_agent_ledger(world)

    async def get(query):
        resp = await world.ac.get(WALLET + "/entries?" + query, headers=H(world, "agent_a"))
        assert resp.status_code == 200, resp.text
        return resp.json()

    assert [e["id"] for e in (await get("kind=asset"))["entries"]] == ["e4", "e3", "e1"]
    assert [e["id"] for e in (await get("kind=liability"))["entries"]] == ["e2"]
    assert [e["id"] for e in (await get("currency=EUR"))["entries"]] == ["e3"]
    assert [e["id"] for e in (await get("q=premio"))["entries"]] == ["e3", "e1"]
    assert [e["id"] for e in (await get("q=RETIRO"))["entries"]] == ["e2"]
    assert (await get("q=100%25"))["entries"] == []  # el % es literal
    assert [e["id"] for e in (await get("from=2026-01-02&to=2026-01-03"))["entries"]] == ["e3", "e2"]
    assert [e["id"] for e in (await get("to=2026-01-04"))["entries"]][0] == "e4"  # el dia completo
    assert [e["id"] for e in (await get("from=2026-01-04T23:59:59Z"))["entries"]] == ["e4"]
    assert [e["id"] for e in (await get("sort=amount&dir=desc"))["entries"]] == ["e3", "e1", "e2", "e4"]
    assert [e["id"] for e in (await get("sort=amount&dir=asc"))["entries"]] == ["e4", "e2", "e1", "e3"]
    assert [e["id"] for e in (await get("sort=created&dir=asc"))["entries"]] == ["e1", "e2", "e3", "e4"]
    page = await get("sort=created&dir=asc&limit=2&offset=1")
    assert [e["id"] for e in page["entries"]] == ["e2", "e3"]
    assert page["total"] == 4 and page["limit"] == 2 and page["offset"] == 1
    # los totales siguen los mismos filtros pero no la pagina
    filtered = await get("currency=USD&kind=asset&limit=1")
    assert filtered["total"] == 2 and len(filtered["entries"]) == 1
    assert filtered["totals"] == [{"currency": "USD", "balance": 1200, "assets": 1200, "liabilities": 0, "entries": 2}]


async def test_entries_filter_by_order(world, emit):
    await _order(world, OID)
    await _order(world, OID2)
    await _pay(world, {"state": "partial", "amount": 100}, order_id=OID)
    await _pay(world, {"state": "partial", "amount": 250}, order_id=OID2)
    resp = await world.ac.get(WALLET + "/entries?order_id=" + OID2, headers=H(world, "agent_a"))
    assert [e["amount"] for e in resp.json()["entries"]] == [250]
    assert resp.json()["entries"][0]["order_title"] == "Orden"
    search = await world.ac.get(WALLET + "/entries?q=orden", headers=H(world, "agent_a"))
    assert search.json()["total"] == 2  # tambien busca por el titulo de la orden


@pytest.mark.parametrize("query", [
    "limit=0", "limit=101", "offset=-1", "sort=bogus", "dir=up", "kind=other", "currency=usd", "currency=US",
    "from=ayer", "to=2026-13-45",
])
async def test_entries_reject_invalid_query(world, emit, query):
    resp = await world.ac.get(WALLET + "/entries?" + query, headers=H(world, "agent_a"))
    assert resp.status_code in (400, 422) and "error" in resp.json()


async def test_a_reversed_entry_is_flagged(world, emit):
    await _order(world)
    await _pay(world, {"state": "partial", "amount": 100})
    await _pay(world, {"state": "voided"})
    entries = (await world.ac.get(WALLET + "/entries?sort=created&dir=asc", headers=H(world, "agent_a"))).json()["entries"]
    assert [(e["kind"], e["reversed"], e["reversal_of"] is not None) for e in entries] == [
        ("asset", True, False), ("liability", False, True),
    ]


async def test_other_accounts_entries_follow_the_role_rules(world, emit):
    await _seed_agent_ledger(world)
    # un no admin pidiendo una cuenta ajena: 404, nunca 403
    for user in ("agent_a", "client_ana", "client_otro"):
        resp = await world.ac.get(WALLET + "/entries?user_id=client_otro" if user != "client_otro" else
                                  WALLET + "/entries?user_id=agent_a", headers=H(world, user))
        assert resp.status_code == 404 and resp.json() == {"error": {"code": "NOT_FOUND"}}
    # pedir la propia por id es lo mismo que no pasar nada
    own = await world.ac.get(WALLET + "/entries?user_id=agent_a", headers=H(world, "agent_a"))
    assert own.status_code == 200 and own.json()["total"] == 4
    # admin: cuenta del proyecto si, de otro proyecto o inexistente no
    seen = await world.ac.get(WALLET + "/entries?user_id=agent_a", headers=H(world, "admin_a"))
    assert seen.status_code == 200 and seen.json()["total"] == 4
    assert (await world.ac.get(WALLET + "/entries?user_id=agent_b", headers=H(world, "admin_a"))).status_code == 404
    assert (await world.ac.get(WALLET + "/entries?user_id=nadie", headers=H(world, "admin_a"))).status_code == 404
    assert (await world.ac.get(WALLET + "/entries?user_id=agent_a", headers=H(world, "admin_b"))).status_code == 404
    # sin user_id, el admin ve lo SUYO (vacio), no todo el proyecto
    assert (await world.ac.get(WALLET + "/entries", headers=H(world, "admin_a"))).json()["total"] == 0


async def test_wallet_endpoints_require_a_session(world, emit):
    for path in ("", "/entries", "/accounts"):
        assert (await world.ac.get(WALLET + path)).status_code in (401, 403)
    assert (await world.ac.post(WALLET + "/transfer", json={})).status_code in (401, 403)


# ---------------------------------------------------------------------------
# Cuentas del admin
# ---------------------------------------------------------------------------

async def test_accounts_are_admin_only_and_project_scoped(world, emit):
    await _order(world)
    await _pay(world, {"state": "partial", "amount": 400})
    for user in ("agent_a", "client_ana"):
        assert (await world.ac.get(WALLET + "/accounts", headers=H(world, user))).status_code == 403
    resp = await world.ac.get(WALLET + "/accounts", headers=H(world, "admin_a"))
    assert resp.status_code == 200
    data = resp.json()
    assert set(data) == {"accounts", "total", "limit", "offset"} and data["total"] == 4
    by_id = {a["user_id"]: a for a in data["accounts"]}
    assert set(by_id) == {"admin_a", "agent_a", "client_ana", "client_otro"}
    assert set(by_id["agent_a"]) == {"user_id", "username", "email", "role", "balances"}
    assert by_id["agent_a"]["balances"] == [{"currency": "USD", "balance": 400, "assets": 400, "liabilities": 0}]
    assert by_id["client_ana"]["balances"][0]["balance"] == -400
    assert by_id["client_otro"]["balances"] == [] and by_id["agent_a"]["role"] == "agent"
    other = (await world.ac.get(WALLET + "/accounts", headers=H(world, "admin_b"))).json()
    assert {a["user_id"] for a in other["accounts"]} == {"admin_b", "agent_b", "client_b"}
    assert all(a["balances"] == [] for a in other["accounts"])


async def test_accounts_filter_by_role_search_and_page(world, emit):
    async def get(query):
        resp = await world.ac.get(WALLET + "/accounts?" + query, headers=H(world, "admin_a"))
        assert resp.status_code == 200, resp.text
        return resp.json()

    assert [a["user_id"] for a in (await get("role=client"))["accounts"]] == ["client_ana", "client_otro"]
    assert [a["user_id"] for a in (await get("role=agent"))["accounts"]] == ["agent_a"]
    assert [a["user_id"] for a in (await get("q=ANA"))["accounts"]] == ["client_ana"]
    assert [a["user_id"] for a in (await get("q=agent@a"))["accounts"]] == ["agent_a"]
    page = await get("limit=2&offset=1")
    assert page["total"] == 4 and len(page["accounts"]) == 2
    assert (await world.ac.get(WALLET + "/accounts?role=owner", headers=H(world, "admin_a"))).status_code in (400, 422)
    await world.exec("UPDATE users SET is_active = 0 WHERE id = 'client_otro'")
    assert "client_otro" not in {a["user_id"] for a in (await get("limit=100"))["accounts"]}


# ---------------------------------------------------------------------------
# Transfer del admin
# ---------------------------------------------------------------------------

TRANSFER = {"operation": "topup", "amount": 2500, "currency": "USD", "concept": "Bono de mayo"}
SEND = {"operation": "send", "user_id": "agent_a", "amount": 1000, "currency": "USD", "concept": "Pago de mayo"}
WITHDRAW = {"operation": "withdraw", "user_id": "agent_a", "amount": 400, "currency": "USD", "concept": "Devolucion"}


async def _transfer(world, payload=None, user="admin_a", key=None):
    headers = H(world, user)
    if key is not None:
        headers["Idempotency-Key"] = key
    return await world.ac.post(WALLET + "/transfer", json=TRANSFER if payload is None else payload, headers=headers)


async def _fund(world, user="agent_a", amount=5000, currency="USD"):
    """Deja saldo a una cuenta con un movimiento directo (no por la API)."""
    await world.exec(
        "INSERT INTO wallet_entries (id, project_id, user_id, kind, amount, currency, concept, source, created_by, created_at)"
        " VALUES (?, 'proj-a', ?, 'asset', ?, ?, 'seed', 'admin', 'admin_a', '2026-01-01T00:00:00Z')",
        ("seed-" + user + currency, user, amount, currency),
    )


async def test_topup_creates_one_own_entry_without_balance_check(world, emit):
    resp = await _transfer(world)
    assert resp.status_code == 201
    data = resp.json()
    assert set(data) == {"entries", "entry", "balances", "duplicate"} and data["duplicate"] is False
    assert len(data["entries"]) == 1 and data["entries"][0] == data["entry"]
    entry = data["entry"]
    assert entry["kind"] == "asset" and entry["amount"] == 2500 and entry["source"] == "admin"
    assert entry["concept"] == "Bono de mayo" and entry["created_by"] == "admin_a" and entry["order_id"] is None
    assert entry["user_id"] == "admin_a" and entry["currency"] == "USD"
    assert entry["operation"] == "topup" and entry["transfer_id"] is None
    assert entry["counterparty"] == {"user_id": "admin_a", "username": "admin_a"}
    assert data["balances"] == [{"currency": "USD", "balance": 2500, "assets": 2500, "liabilities": 0}]
    assert len(await _entries(world)) == 1
    # el propio admin como user_id tambien vale; otra cuenta no
    assert (await _transfer(world, {**TRANSFER, "user_id": "admin_a"})).status_code == 201
    assert (await _transfer(world, {**TRANSFER, "user_id": "agent_a"})).status_code == 400


async def test_send_needs_balance_in_that_currency(world, emit):
    resp = await _transfer(world, SEND)
    assert resp.status_code == 409 and resp.json() == {"error": {"code": "INSUFFICIENT_BALANCE"}}
    await _fund(world, "admin_a", 5000, "EUR")
    resp = await _transfer(world, SEND)  # USD sigue sin saldo aunque haya EUR
    assert resp.status_code == 409
    assert len(await _entries(world)) == 1  # solo el saldo EUR inicial


@pytest.mark.parametrize("target", ["agent_a", "client_ana", "other_admin"])
async def test_send_creates_two_linked_entries_and_balances_add_up(world, emit, target):
    await world.exec(
        "INSERT INTO users (id, project_id, email, username, password, role) VALUES ('other_admin', 'proj-a', 'o@a.test', 'otro_admin', 'x', 'admin')"
    )
    world.users["other_admin"] = {"id": "other_admin", "project": "proj-a", "role": "admin"}
    await _fund(world, "admin_a", 3000)
    resp = await _transfer(world, {**SEND, "user_id": target, "amount": 1200})
    assert resp.status_code == 201
    data = resp.json()
    assert len(data["entries"]) == 2
    out = next(e for e in data["entries"] if e["user_id"] == "admin_a")
    inn = next(e for e in data["entries"] if e["user_id"] == target)
    assert data["entry"] == out
    assert out["kind"] == "liability" and out["operation"] == "send_out" and out["counterparty"]["user_id"] == target
    assert inn["kind"] == "asset" and inn["operation"] == "send_in" and inn["counterparty"]["user_id"] == "admin_a"
    assert out["transfer_id"] and out["transfer_id"] == inn["transfer_id"]
    assert out["amount"] == inn["amount"] == 1200 and out["concept"] == inn["concept"] == "Pago de mayo"
    assert data["balances"] == [{"currency": "USD", "balance": 1800, "assets": 3000, "liabilities": 1200}]
    assert (await _balance(world, target))[0]["balance"] == 1200
    # cada cuenta ve su movimiento con la contraparte
    mine = (await world.ac.get(WALLET + "/entries", headers=H(world, target))).json()["entries"]
    assert [e["operation"] for e in mine] == ["send_in"] and mine[0]["counterparty"]["username"] == "admin_a"
    assert set(mine[0]["counterparty"]) == {"user_id", "username"}
    theirs = (await world.ac.get(WALLET + "/entries?operation=send_out", headers=H(world, "admin_a"))).json()
    assert theirs["total"] == 1 and theirs["entries"][0]["counterparty"]["user_id"] == target


async def test_send_to_self_unknown_inactive_or_other_project(world, emit):
    await _fund(world, "admin_a", 3000)
    assert (await _transfer(world, {**SEND, "user_id": "admin_a"})).status_code == 400
    for target in ("agent_b", "client_b", "nadie"):
        resp = await _transfer(world, {**SEND, "user_id": target})
        assert resp.status_code == 404 and resp.json() == {"error": {"code": "NOT_FOUND"}}
    await world.exec("UPDATE users SET is_active = 0 WHERE id = 'client_otro'")
    assert (await _transfer(world, {**SEND, "user_id": "client_otro"})).status_code == 404
    assert len(await _entries(world)) == 1  # solo el saldo inicial
    assert (await _transfer(world, SEND, user="admin_b")).status_code in (404, 409)


async def test_withdraw_needs_the_account_balance_and_returns_it_to_the_admin(world, emit):
    resp = await _transfer(world, WITHDRAW)
    assert resp.status_code == 409 and resp.json() == {"error": {"code": "INSUFFICIENT_BALANCE"}}
    await _fund(world, "agent_a", 1000)
    resp = await _transfer(world, WITHDRAW)
    assert resp.status_code == 201
    data = resp.json()
    assert len(data["entries"]) == 2
    assert data["entry"]["user_id"] == "admin_a" and data["entry"]["operation"] == "withdraw_in"
    assert data["entry"]["kind"] == "asset" and data["entry"]["counterparty"]["user_id"] == "agent_a"
    assert data["balances"] == [{"currency": "USD", "balance": 400, "assets": 400, "liabilities": 0}]
    assert (await _balance(world, "agent_a"))[0]["balance"] == 600
    other = next(e for e in data["entries"] if e["user_id"] == "agent_a")
    assert other["operation"] == "withdraw_out" and other["kind"] == "liability"
    assert other["transfer_id"] == data["entry"]["transfer_id"]
    assert (await _transfer(world, {**WITHDRAW, "user_id": "admin_a"})).status_code == 400
    assert (await _transfer(world, {**WITHDRAW, "amount": 601})).status_code == 409


async def test_a_failed_pair_leaves_a_single_entry_never(world, emit, monkeypatch):
    await _fund(world, "admin_a", 3000)
    real = wallet.create_entry
    calls = {"n": 0}

    async def flaky(*args, **kwargs):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("boom")
        return await real(*args, **kwargs)

    monkeypatch.setattr(wallet, "create_entry", flaky)
    resp = await _transfer(world, SEND)
    assert resp.status_code == 500
    assert len(await _entries(world)) == 1
    assert emit.await_count == 0


async def test_parallel_sends_that_exceed_the_balance_only_one_passes(world, emit):
    await _fund(world, "admin_a", 1500)
    results = await asyncio.gather(*[_transfer(world, SEND) for _ in range(3)])
    assert sorted(r.status_code for r in results) == [201, 409, 409]
    assert (await _balance(world, "admin_a"))[0]["balance"] == 500
    assert len(await world.sql("SELECT id FROM wallet_entries WHERE operation IS NOT NULL")) == 2


async def test_transfer_emits_wallet_updated_to_both_accounts_with_their_own_balance(world, emit):
    await _fund(world, "admin_a", 3000)
    await _transfer(world, SEND)
    calls = [c for c in emit.await_args_list if c.args[0] == "wallet:updated"]
    assert sorted(c.kwargs["room"] for c in calls) == ["user:admin_a", "user:agent_a"]
    for c in calls:
        assert c.args[1]["user_id"] == c.kwargs["room"][5:]
    emit.reset_mock()
    await _transfer(world)
    assert [c.kwargs["room"] for c in emit.await_args_list if c.args[0] == "wallet:updated"] == ["user:admin_a"]


@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_transfers(world, emit, user):
    resp = await _transfer(world, user=user)
    assert resp.status_code == 403 and await _entries(world) == []


@pytest.mark.parametrize("patch", [
    {"amount": 0}, {"amount": -1}, {"amount": 1.5}, {"amount": 2.0}, {"amount": 10 ** 12 + 1}, {"amount": "10"},
    {"amount": True}, {"amount": None}, {"operation": "other"}, {"operation": None}, {"currency": "usd"}, {"currency": "US"},
    {"currency": None}, {"concept": ""}, {"concept": "   "}, {"concept": "c" * 201}, {"concept": None}, {"concept": 5},
    {"concept": "a\x00b"}, {"user_id": ""}, {"user_id": 5}, {"extra": 1}, {"kind": "asset"},
])
async def test_transfer_rejects_invalid_bodies(world, emit, patch):
    resp = await _transfer(world, {**TRANSFER, **patch})
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert await _entries(world) == []


async def test_transfer_missing_fields_are_rejected(world, emit):
    for field in ("operation", "amount", "currency", "concept"):
        payload = {k: v for k, v in TRANSFER.items() if k != field}
        assert (await _transfer(world, payload)).status_code == 400
    assert (await _transfer(world, {k: v for k, v in SEND.items() if k != "user_id"})).status_code == 400
    assert await _entries(world) == []


async def test_transfer_limits_are_accepted_at_the_edge(world, emit):
    assert (await _transfer(world, {**TRANSFER, "amount": 10 ** 12, "concept": "c" * 200})).status_code == 201


async def test_transfer_idempotency(world, emit):
    first = await _transfer(world, key="t-1")
    again = await _transfer(world, key="t-1")
    assert first.status_code == 201 and again.status_code == 200 and again.json()["duplicate"] is True
    assert again.json()["entry"]["id"] == first.json()["entry"]["id"]
    assert len(await _entries(world)) == 1
    conflict = await _transfer(world, {**TRANSFER, "amount": 1}, key="t-1")
    assert conflict.status_code == 409 and conflict.json() == {"error": {"code": "IDEMPOTENCY_CONFLICT"}}
    assert (await _transfer(world, key="")).status_code == 400
    parallel = await asyncio.gather(*[_transfer(world, key="t-2") for _ in range(4)])
    assert sorted(r.status_code for r in parallel) == [200, 200, 200, 201]
    assert len(await _entries(world)) == 2


async def test_send_idempotency_never_creates_the_pair_twice(world, emit):
    await _fund(world, "admin_a", 5000)
    first = await _transfer(world, SEND, key="s-1")
    again = await _transfer(world, SEND, key="s-1")
    assert first.status_code == 201 and again.status_code == 200 and again.json()["duplicate"] is True
    assert [e["id"] for e in again.json()["entries"]] == [e["id"] for e in first.json()["entries"]]
    assert len(again.json()["entries"]) == 2
    assert len(await world.sql("SELECT id FROM wallet_entries WHERE operation IS NOT NULL")) == 2
    other_op = await _transfer(world, {**WITHDRAW, "amount": 1000}, key="s-1")
    assert other_op.status_code == 409 and other_op.json() == {"error": {"code": "IDEMPOTENCY_CONFLICT"}}
    other_user = await _transfer(world, {**SEND, "user_id": "client_ana"}, key="s-1")
    assert other_user.status_code == 409
    parallel = await asyncio.gather(*[_transfer(world, {**SEND, "amount": 10}, key="s-2") for _ in range(4)])
    assert sorted(r.status_code for r in parallel) == [200, 200, 200, 201]
    assert len(await world.sql("SELECT id FROM wallet_entries WHERE operation IS NOT NULL")) == 4


async def test_transfer_records_a_security_event_without_the_concept(world, emit):
    resp = await _transfer(world, {**TRANSFER, "concept": "secreto del negocio"})
    assert resp.status_code == 201
    events = await world.sql("SELECT kind, severity, project_id, payload FROM security_events WHERE kind = 'wallet_transfer'")
    assert len(events) == 1 and events[0]["project_id"] == "proj-a" and events[0]["severity"] == "info"
    payload = json.loads(events[0]["payload"])
    assert payload == {
        "actor_id": "admin_a", "operation": "topup", "amount": 2500, "currency": "USD", "counterparty_id": "admin_a",
    }
    assert "secreto" not in events[0]["payload"]
    assert security_events.KIND_WALLET_TRANSFER == "wallet_transfer"
    await _transfer(world, key="same")
    await _transfer(world, key="same")
    assert len(await world.sql("SELECT id FROM security_events WHERE kind = 'wallet_transfer'")) == 2  # el reintento no suma


async def test_old_entries_keep_operation_null(world, emit):
    await _fund(world, "agent_a", 100)
    entries = (await world.ac.get(WALLET + "/entries", headers=H(world, "agent_a"))).json()["entries"]
    assert entries[0]["operation"] is None and entries[0]["transfer_id"] is None and entries[0]["counterparty"] is None


async def test_counterparty_of_a_deleted_account_has_null_username(world, emit):
    await _fund(world, "admin_a", 3000)
    await _transfer(world, SEND)
    await world.exec("DELETE FROM users WHERE id = 'agent_a'")
    entries = (await world.ac.get(WALLET + "/entries?operation=send_out", headers=H(world, "admin_a"))).json()["entries"]
    assert entries[0]["counterparty"] == {"user_id": "agent_a", "username": None}


async def test_entries_operation_filter_rejects_unknown_values(world, emit):
    resp = await world.ac.get(WALLET + "/entries?operation=bogus", headers=H(world, "admin_a"))
    assert resp.status_code in (400, 422)


async def test_transfer_is_rate_limited(world, emit):
    for _ in range(60):
        assert (await _transfer(world, {**TRANSFER, "amount": 1})).status_code == 201
    limited = await _transfer(world, {**TRANSFER, "amount": 1})
    assert limited.status_code == 429 and limited.headers["retry-after"] == "60"


# ---------------------------------------------------------------------------
# Inmutabilidad y aislamiento
# ---------------------------------------------------------------------------

def test_ledger_has_no_routes_to_edit_or_delete_entries():
    routes = [(r.path, m) for r in v1_router.routes if hasattr(r, "methods") for m in r.methods]
    wallet_routes = [(p, m) for p, m in routes if p.startswith("/wallet")]
    assert wallet_routes
    assert {m for _p, m in wallet_routes} <= {"GET", "POST"}
    assert [(p, m) for p, m in wallet_routes if m == "POST"] == [("/wallet/transfer", "POST")]
    assert not [(p, m) for p, m in routes if "payment" in p and m in ("PUT", "PATCH", "DELETE")]


async def test_http_cannot_edit_or_delete_entries(world, emit):
    await _transfer(world)
    entry = (await world.sql("SELECT id FROM wallet_entries"))[0]["id"]
    for method in ("put", "patch", "delete"):
        for path in (WALLET + "/entries/" + entry, WALLET + "/" + entry, WALLET):
            resp = await getattr(world.ac, method)(path, headers=H(world, "admin_a"))
            assert resp.status_code in (404, 405)
    assert len(await _entries(world)) == 1


async def test_wallets_are_isolated_between_projects(world, emit):
    await _transfer(world)
    await _transfer(world, {**TRANSFER, "amount": 77}, user="admin_b")
    assert (await _balance(world, "admin_a"))[0]["balance"] == 2500
    assert (await _balance(world, "admin_b"))[0]["balance"] == 77
    a = (await world.ac.get(WALLET + "/entries", headers=H(world, "admin_a"))).json()
    assert [e["amount"] for e in a["entries"]] == [2500]
    accounts_b = (await world.ac.get(WALLET + "/accounts", headers=H(world, "admin_b"))).json()["accounts"]
    assert {x["user_id"]: x["balances"] for x in accounts_b}["admin_b"][0]["balance"] == 77
    # misma Idempotency-Key en dos proyectos no choca
    assert (await _transfer(world, key="k")).status_code == 201
    assert (await _transfer(world, TRANSFER, user="admin_b", key="k")).status_code == 201


async def test_deleting_an_order_keeps_the_ledger_history(world, emit):
    await _order(world)
    await _pay(world, {"state": "paid", "amount": 100})
    resp = await world.ac.delete(ORDERS + "/" + OID, headers=H(world, "admin_a"))
    assert resp.status_code == 204
    assert len(await _entries(world)) == 2
    entries = (await world.ac.get(WALLET + "/entries", headers=H(world, "agent_a"))).json()["entries"]
    assert entries[0]["order_id"] == OID and entries[0]["order_title"] is None


async def test_migration_017_is_idempotent(world, emit):
    from app.database import run_migrations

    await _transfer(world)
    await run_migrations()
    await run_migrations()
    assert len(await _entries(world)) == 1
    tables = {r["name"] for r in await world.sql("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert {"wallet_entries", "order_payments"} <= tables


# ---------------------------------------------------------------------------
# Revision de dinero (H1 a H5): "ya pagada" sale del LIBRO, no de la marca mutable payment_state
# ---------------------------------------------------------------------------

async def test_paid_held_paid_does_not_charge_twice(world, emit):
    await _order(world, status="taken")
    assert (await _pay(world, {"state": "paid", "amount": 100})).status_code == 201
    held = await _pay(world, {"state": "held"})
    assert held.status_code == 409 and held.json() == {"error": {"code": "ALREADY_SETTLED"}}
    again = await _pay(world, {"state": "paid", "amount": 100})
    assert again.status_code == 409 and again.json() == {"error": {"code": "ALREADY_SETTLED"}}
    assert len(await _entries(world)) == 2
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 100, "assets": 100, "liabilities": 0}]
    assert (await world.sql("SELECT payment_state FROM orders"))[0]["payment_state"] == "paid"


async def test_a_stale_payment_state_mark_cannot_reopen_a_paid_order(world, emit):
    # Aunque la marca se pise por SQL, el libro sigue diciendo que hay un paid vigente
    await _order(world, status="taken")
    assert (await _pay(world, {"state": "paid", "amount": 100})).status_code == 201
    await world.exec("UPDATE orders SET payment_state = 'held' WHERE id = ?", (OID,))
    again = await _pay(world, {"state": "paid", "amount": 100})
    assert again.status_code == 409 and again.json()["error"]["code"] == "ALREADY_SETTLED"
    assert len(await _entries(world)) == 2


async def test_held_by_patch_is_refused_while_a_paid_payment_is_live(world, emit):
    await _order(world, status="taken")
    await _pay(world, {"state": "paid", "amount": 100})
    resp = await world.ac.patch(ORDERS + "/" + OID, json={"payment_state": "held"}, headers=H(world, "admin_a"))
    assert resp.status_code == 409 and resp.json() == {"error": {"code": "PAYMENT_ENDPOINT_REQUIRED"}}
    assert (await world.sql("SELECT payment_state FROM orders"))[0]["payment_state"] == "paid"
    # con solo parciales vigentes si se puede marcar retenido
    await _order(world, OID2, status="taken")
    await _pay(world, {"state": "partial", "amount": 50}, order_id=OID2)
    ok = await world.ac.patch(ORDERS + "/" + OID2, json={"payment_state": "held"}, headers=H(world, "admin_a"))
    assert ok.status_code == 200 and ok.json()["order"]["payment_state"] == "held"


async def test_held_is_never_applied_to_settled_or_cancelled_orders(world, emit):
    await _order(world, OID, status="settled", payment_state="paid")
    await _order(world, OID2, status="cancelled")
    for path_id, code in ((OID, "ALREADY_SETTLED"), (OID2, "ORDER_CANCELLED")):
        by_endpoint = await _pay(world, {"state": "held"}, order_id=path_id)
        assert by_endpoint.status_code == 409 and by_endpoint.json() == {"error": {"code": code}}
        by_patch = await world.ac.patch(ORDERS + "/" + path_id, json={"payment_state": "held"}, headers=H(world, "admin_a"))
        assert by_patch.status_code == 409 and by_patch.json() == {"error": {"code": code}}
    assert await world.sql("SELECT * FROM order_payments") == []


async def test_a_settled_order_whose_payment_was_voided_can_be_paid_again(world, emit):
    await _order(world)
    assert (await _pay(world, {"state": "paid", "amount": 1000})).status_code == 201
    assert (await _pay(world, {"state": "voided"})).status_code == 201
    repaid = await _pay(world, {"state": "paid", "amount": 700})
    assert repaid.status_code == 201
    assert repaid.json()["order"]["status"] == "settled" and repaid.json()["total_paid"] == 700
    assert repaid.json()["order"]["payment_state"] == "paid"
    second = await _pay(world, {"state": "paid", "amount": 700})
    assert second.status_code == 409 and second.json() == {"error": {"code": "ALREADY_SETTLED"}}
    third = await _pay(world, {"state": "partial", "amount": 5})
    assert third.status_code == 409
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 700, "assets": 1700, "liabilities": 1000}]
    assert len(await _entries(world)) == 6


async def test_void_after_repay_reverses_only_the_live_movements(world, emit):
    await _order(world)
    await _pay(world, {"state": "paid", "amount": 1000})
    await _pay(world, {"state": "voided"})
    await _pay(world, {"state": "paid", "amount": 400})
    voided = await _pay(world, {"state": "voided"})
    assert voided.status_code == 201 and len(voided.json()["entries"]) == 2
    assert await _balance(world, "agent_a") == [{"currency": "USD", "balance": 0, "assets": 1400, "liabilities": 1400}]
    assert (await _pay(world, {"state": "voided"})).status_code == 409


async def test_patch_voided_and_a_payment_race_never_leave_a_voided_mark_over_live_money(world, emit):
    for n in range(8):
        order_id = "5a5a5a5a-0000-4000-8000-00000000%04d" % n
        await _order(world, order_id, status="taken")
        patch = world.ac.patch(ORDERS + "/" + order_id, json={"payment_state": "voided"}, headers=H(world, "admin_a"))
        pay = _pay(world, {"state": "partial", "amount": 100}, order_id=order_id)
        results = await asyncio.gather(patch, pay)
        assert results[1].status_code == 201
        assert results[0].status_code in (200, 409)
        row = (await world.sql("SELECT payment_state FROM orders WHERE id = ?", (order_id,)))[0]
        live = await world.sql("SELECT COUNT(*) AS n FROM wallet_entries WHERE order_id = ?", (order_id,))
        assert live[0]["n"] == 2
        assert row["payment_state"] != "voided", "voided mark left over live money"


async def test_completing_and_paying_in_parallel_never_leaves_completed_with_a_live_paid(world, emit):
    for n in range(8):
        order_id = "6b6b6b6b-0000-4000-8000-00000000%04d" % n
        await _order(world, order_id, status="taken")
        patch = world.ac.patch(ORDERS + "/" + order_id, json={"status": "completed"}, headers=H(world, "agent_a"))
        pay = _pay(world, {"state": "paid", "amount": 100}, order_id=order_id)
        results = await asyncio.gather(patch, pay)
        assert results[0].status_code == 200 and results[1].status_code == 201
        row = (await world.sql("SELECT status, payment_state FROM orders WHERE id = ?", (order_id,)))[0]
        assert row == {"status": "settled", "payment_state": "paid"}


async def test_cancellation_rolls_back_and_frees_the_lock(world, emit):
    started = asyncio.Event()
    gate = asyncio.Event()
    rolled_back = []

    async def slow(conn):
        await conn.execute(
            "INSERT INTO wallet_entries (id, project_id, user_id, kind, amount, currency, concept, source, created_by,"
            " created_at) VALUES ('c1', 'proj-a', 'agent_a', 'asset', 5, 'USD', 'x', 'admin', 'admin_a', 'now')"
        )
        started.set()
        await gate.wait()
        return {"ok": True}

    real_execute = wallet.aiosqlite.Connection.execute

    def spy(self, sql, *args, **kwargs):
        if sql == "ROLLBACK":
            rolled_back.append(sql)
        return real_execute(self, sql, *args, **kwargs)

    wallet.aiosqlite.Connection.execute = spy
    try:
        task = asyncio.ensure_future(wallet.run_transaction(slow))
        await started.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    finally:
        wallet.aiosqlite.Connection.execute = real_execute
    assert rolled_back == ["ROLLBACK"]
    assert await _entries(world) == []

    async def quick(conn):
        return {"ok": True}

    result = await asyncio.wait_for(wallet.run_transaction(quick), timeout=5)
    assert result == {"ok": True}
    assert (await _pay(world, {"state": "partial", "amount": 5}, order_id=FOREIGN)).status_code == 404
