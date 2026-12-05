"""
b28: moneda del chat y multi moneda (sin convertir). Bases temporales via el mundo de pruebas de intake.
"""
import json
from unittest.mock import AsyncMock

import pytest

import app.api.v1.orders as orders_module
from app.core import currency as currencies, rate_limit, security_events
from app.core import wallet
from app.database import get_db
from intake_world import KEY_A, bearer, body, skey, world  # noqa: F401  (fixture)

PROJECTS = "/api/v1/projects"
ORDERS = "/api/v1/orders"
WALLET = "/api/v1/wallet"
OID = "1a2b3c4d-0000-4000-8000-000000000001"
OID2 = "1a2b3c4d-0000-4000-8000-000000000002"
LIST = ["USD", "EUR", "GBP", "MXN", "COP", "CAD", "AUD", "BRL", "ARS", "CLP", "PEN"]


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    rate_limit._buckets.clear()
    monkeypatch.setattr(orders_module.sio, "emit", AsyncMock())
    yield
    rate_limit._buckets.clear()


def H(world, user):
    return bearer(world.users[user])


async def _order(world, order_id=OID, status="completed", details=None):
    await world.exec(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id, agent_id, source)"
        " VALUES (?, 'proj-a', 'purchase', 'Orden', ?, ?, 'client_ana', 'agent_a', 'chat')",
        (order_id, json.dumps(details or {}), status),
    )


async def _pay(world, payload, order_id=OID, user="admin_a"):
    return await world.ac.post(ORDERS + "/" + order_id + "/payment", json=payload, headers=H(world, user))


async def _transfer(world, **over):
    """Recarga propia del admin (topup) por defecto; `operation`, `user_id` etc. se pueden pisar."""
    payload = {"operation": "topup", "amount": 1000, "currency": "USD", "concept": "Bono"}
    payload.update(over)
    return await world.ac.post(WALLET + "/transfer", json=payload, headers=H(world, "admin_a"))


async def _wallet(world, user="agent_a"):
    resp = await world.ac.get(WALLET, headers=H(world, user))
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_the_closed_list_and_its_decimals():
    assert currencies.supported_currencies() == LIST
    assert currencies.CURRENCY_DECIMALS["CLP"] == 0 and currencies.CURRENCY_DECIMALS["COP"] == 0
    assert all(d == 2 for c, d in currencies.CURRENCY_DECIMALS.items() if c not in ("CLP", "COP"))
    assert currencies.is_supported("EUR") and not currencies.is_supported("eur") and not currencies.is_supported("JPY")
    assert not currencies.is_supported(None) and not currencies.is_supported(5) and not currencies.is_supported("USD ")


# ---------------------------------------------------------------------------
# GET y PUT /projects/currency
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("user", ["admin_a", "agent_a", "client_ana"])
async def test_any_role_reads_the_default_and_the_list(world, user):
    resp = await world.ac.get(PROJECTS + "/currency", headers=H(world, user))
    assert resp.status_code == 200
    data = resp.json()
    assert data["default"] == "USD" and data["supported"] == LIST
    assert data["decimals"]["CLP"] == 0 and data["decimals"]["USD"] == 2


async def test_reading_requires_a_session(world):
    assert (await world.ac.get(PROJECTS + "/currency")).status_code == 401


@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_changes_the_default(world, user):
    resp = await world.ac.put(PROJECTS + "/currency", json={"default": "EUR"}, headers=H(world, user))
    assert resp.status_code == 403
    assert (await world.ac.get(PROJECTS + "/currency", headers=H(world, "admin_a"))).json()["default"] == "USD"


async def test_admin_changes_the_default_and_it_is_stored_in_settings_keeping_the_rest(world):
    await world.exec("UPDATE projects SET settings = ? WHERE id = 'proj-a'", (json.dumps({"language": "es"}),))
    resp = await world.ac.put(PROJECTS + "/currency", json={"default": "EUR"}, headers=H(world, "admin_a"))
    assert resp.status_code == 200 and resp.json()["default"] == "EUR" and resp.json()["supported"] == LIST
    stored = json.loads((await world.sql("SELECT settings FROM projects WHERE id = 'proj-a'"))[0]["settings"])
    assert stored == {"language": "es", "wallet_currency": "EUR"}
    assert (await world.ac.get(PROJECTS + "/currency", headers=H(world, "client_ana"))).json()["default"] == "EUR"
    # el otro proyecto no cambia
    assert (await world.ac.get(PROJECTS + "/currency", headers=H(world, "client_b"))).json()["default"] == "USD"
    db = await get_db()
    evs = await security_events.list_events(db, kind=security_events.KIND_CURRENCY_CHANGED)
    assert len(evs) == 1 and evs[0]["project_id"] == "proj-a"
    assert evs[0]["payload"] == {"user_id": "admin_a", "from": "USD", "to": "EUR"}


@pytest.mark.parametrize("value", ["JPY", "usd", "XXX", "US", "USDX", "USD ", ""])
async def test_unsupported_default_is_422_with_the_list(world, value):
    resp = await world.ac.put(PROJECTS + "/currency", json={"default": value}, headers=H(world, "admin_a"))
    assert resp.status_code == 422
    assert resp.json() == {"error": {"code": "CURRENCY_NOT_SUPPORTED", "supported": LIST}}
    assert (await world.ac.get(PROJECTS + "/currency", headers=H(world, "admin_a"))).json()["default"] == "USD"


@pytest.mark.parametrize("payload", [{}, {"default": None}, {"default": 5}, {"default": ["EUR"]}, {"default": "EUR", "x": 1}])
async def test_invalid_default_body_is_400(world, payload):
    resp = await world.ac.put(PROJECTS + "/currency", json=payload, headers=H(world, "admin_a"))
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}


async def test_patch_me_cannot_smuggle_an_unsupported_wallet_currency(world):
    bad = await world.ac.patch(PROJECTS + "/me", json={"settings": {"wallet_currency": "JPY"}}, headers=H(world, "admin_a"))
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "CURRENCY_NOT_SUPPORTED"
    ok = await world.ac.patch(PROJECTS + "/me", json={"settings": {"wallet_currency": "GBP"}}, headers=H(world, "admin_a"))
    assert ok.status_code == 200


async def test_a_stored_default_outside_the_list_falls_back_to_usd(world):
    await world.exec("UPDATE projects SET settings = ? WHERE id = 'proj-a'", (json.dumps({"wallet_currency": "JPY"}),))
    assert (await world.ac.get(PROJECTS + "/currency", headers=H(world, "admin_a"))).json()["default"] == "USD"


# ---------------------------------------------------------------------------
# Ordenes: POST /orders, intake y pago
# ---------------------------------------------------------------------------

async def test_post_orders_validates_details_currency(world):
    def make(details):
        return world.ac.post(ORDERS, json={"type": "purchase", "title": "T", "details": details}, headers=H(world, "client_ana"))

    ok = await make({"currency": "EUR", "amount": 5})
    assert ok.status_code == 201
    none = await make({"amount": 5})
    assert none.status_code == 201  # sin moneda: valida (usa la por defecto al pagar)
    for bad in ("JPY", "eur", 5, "EUR "):
        resp = await make({"currency": bad})
        assert resp.status_code == 422, bad
        assert resp.json() == {"error": {"code": "CURRENCY_NOT_SUPPORTED", "supported": LIST}}


async def test_patch_details_validates_currency_on_manual_orders(world):
    await _order(world, status="pending", details={"currency": "EUR"})
    bad = await world.ac.patch(ORDERS + "/" + OID, json={"details": {"currency": "JPY"}}, headers=H(world, "admin_a"))
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "CURRENCY_NOT_SUPPORTED"
    ok = await world.ac.patch(ORDERS + "/" + OID, json={"details": {"currency": "GBP"}}, headers=H(world, "admin_a"))
    assert ok.status_code == 200


async def test_intake_rejects_unsupported_currency_and_accepts_every_supported_one(world):
    key = await world.make_key()
    bad = body()
    bad["payment"]["currency"] = "JPY"
    resp = await world.ac.post("/api/v1/integrations/orders", json=bad, headers=skey(key["key"]))
    assert resp.status_code == 422 and resp.json() == {"error": {"code": "CURRENCY_NOT_SUPPORTED", "supported": LIST}}
    assert await world.sql("SELECT id FROM orders") == []
    for index, code in enumerate(LIST):
        good = body(external_order_id="SHOP-%d" % index)
        good["payment"]["currency"] = code
        ok = await world.ac.post("/api/v1/integrations/orders", json=good, headers=skey(key["key"]))
        assert ok.status_code == 201, (code, ok.text)
    lower = body()
    lower["payment"]["currency"] = "usd"
    assert (await world.ac.post("/api/v1/integrations/orders", json=lower, headers=skey(key["key"]))).status_code == 400


async def test_payment_with_an_unsupported_currency_is_422_and_leaves_nothing(world):
    await _order(world)
    resp = await _pay(world, {"state": "paid", "amount": 100, "currency": "JPY"})
    assert resp.status_code == 422 and resp.json() == {"error": {"code": "CURRENCY_NOT_SUPPORTED", "supported": LIST}}
    # un codigo mal formado sigue siendo un cuerpo invalido
    assert (await _pay(world, {"state": "paid", "amount": 100, "currency": "usd"})).status_code == 400
    assert await world.sql("SELECT id FROM wallet_entries") == [] and await world.sql("SELECT id FROM order_payments") == []


async def test_an_old_order_with_a_currency_outside_the_list_cannot_move_money(world):
    await _order(world, details={"currency": "JPY"})
    resp = await _pay(world, {"state": "paid", "amount": 100})
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "CURRENCY_NOT_SUPPORTED"
    assert await world.sql("SELECT id FROM wallet_entries") == []


async def test_orders_without_currency_use_the_default_and_a_default_change_does_not_touch_existing_data(world):
    await _order(world, OID)  # sin moneda
    await _order(world, OID2, details={"currency": "EUR"})
    assert (await _pay(world, {"state": "partial", "amount": 100}, OID)).json()["payment"]["currency"] == "USD"
    await world.ac.put(PROJECTS + "/currency", json={"default": "MXN"}, headers=H(world, "admin_a"))
    before = await world.sql("SELECT user_id, kind, amount, currency FROM wallet_entries ORDER BY rowid")
    orders_before = await world.sql("SELECT id, details FROM orders ORDER BY id")
    # el pago anterior conserva USD, una orden EUR sigue en EUR y una sin moneda nueva toma MXN
    assert (await _pay(world, {"state": "partial", "amount": 50}, OID2)).json()["payment"]["currency"] == "EUR"
    assert (await world.ac.get(ORDERS + "/" + OID + "/payments", headers=H(world, "admin_a"))).json()["currency"] == "USD"
    assert before == await world.sql("SELECT user_id, kind, amount, currency FROM wallet_entries ORDER BY rowid LIMIT 2")
    assert orders_before == await world.sql("SELECT id, details FROM orders ORDER BY id")
    await _order(world, "1a2b3c4d-0000-4000-8000-000000000003")
    assert (await _pay(world, {"state": "partial", "amount": 5}, "1a2b3c4d-0000-4000-8000-000000000003")).json()["payment"]["currency"] == "MXN"


async def test_an_order_with_live_payments_cannot_receive_another_currency(world):
    await _order(world)
    assert (await _pay(world, {"state": "partial", "amount": 100, "currency": "EUR"})).status_code == 201
    other = await _pay(world, {"state": "partial", "amount": 100, "currency": "USD"})
    assert other.status_code == 400 and other.json() == {"error": {"code": "VALIDATION_ERROR"}}
    same = await _pay(world, {"state": "partial", "amount": 100, "currency": "EUR"})
    assert same.status_code == 201
    assert {r["currency"] for r in await world.sql("SELECT currency FROM wallet_entries")} == {"EUR"}


# ---------------------------------------------------------------------------
# Wallet: saldos por moneda, transferencias, filtros
# ---------------------------------------------------------------------------

async def test_eur_order_and_usd_order_give_two_balances_never_summed(world):
    await _order(world, OID, details={"currency": "EUR"})
    await _order(world, OID2, details={"currency": "USD"})
    await _pay(world, {"state": "paid", "amount": 700}, OID)
    await _pay(world, {"state": "paid", "amount": 300}, OID2)
    data = await _wallet(world)
    by = {b["currency"]: b for b in data["balances"]}
    assert set(by) == {"USD", "EUR"} and by["EUR"]["balance"] == 700 and by["USD"]["balance"] == 300
    assert data["default_currency"] == "USD" and data["balances"][0]["currency"] == "USD"  # la por defecto, primero


async def test_default_currency_always_appears_even_without_movements_others_only_with_movements(world):
    data = await _wallet(world)
    assert data["balances"] == [{"currency": "USD", "balance": 0, "assets": 0, "liabilities": 0}]
    assert data["default_currency"] == "USD" and data["counts"]["entries"] == 0
    await world.ac.put(PROJECTS + "/currency", json={"default": "CLP"}, headers=H(world, "admin_a"))
    await _transfer(world, currency="EUR", amount=500)
    data = await _wallet(world, "admin_a")
    assert [b["currency"] for b in data["balances"]] == ["CLP", "EUR"]
    assert data["balances"][0] == {"currency": "CLP", "balance": 0, "assets": 0, "liabilities": 0}
    assert data["default_currency"] == "CLP"
    # la moneda por defecto cambia, el saldo ya existente no
    assert data["balances"][1] == {"currency": "EUR", "balance": 500, "assets": 500, "liabilities": 0}


async def test_a_currency_with_movements_netting_zero_still_appears(world):
    await _transfer(world, currency="EUR", amount=500)
    await _transfer(world, operation="send", user_id="agent_a", currency="EUR", amount=500, concept="Envio")
    data = await _wallet(world, "admin_a")
    assert [b["currency"] for b in data["balances"]] == ["USD", "EUR"]
    assert data["balances"][1]["balance"] == 0


async def test_transfer_in_a_currency_outside_the_list_is_422(world):
    resp = await _transfer(world, currency="JPY")
    assert resp.status_code == 422 and resp.json() == {"error": {"code": "CURRENCY_NOT_SUPPORTED", "supported": LIST}}
    assert await world.sql("SELECT id FROM wallet_entries") == []
    assert (await _transfer(world, currency="usd")).status_code == 400


async def test_a_withdrawal_in_eur_without_eur_balance_fails_even_with_usd(world):
    assert (await _transfer(world, currency="USD", amount=5000)).status_code == 201
    resp = await _transfer(world, operation="send", user_id="agent_a", currency="EUR", amount=100, concept="Envio")
    assert resp.status_code == 409 and resp.json() == {"error": {"code": "INSUFFICIENT_BALANCE"}}
    assert [r["currency"] for r in await world.sql("SELECT currency FROM wallet_entries")] == ["USD"]  # solo la recarga
    # con saldo EUR alcanza, y nunca mezcla monedas en el mismo movimiento
    assert (await _transfer(world, currency="EUR", amount=300)).status_code == 201
    assert (await _transfer(world, operation="send", user_id="agent_a", currency="EUR", amount=300, concept="Envio")).status_code == 201
    assert (await _transfer(world, operation="send", user_id="agent_a", currency="EUR", amount=1, concept="Envio")).status_code == 409
    rows = await world.sql("SELECT currency, kind, amount FROM wallet_entries ORDER BY rowid")
    assert all(r["currency"] in ("USD", "EUR") for r in rows) and len(rows) == 4


async def test_a_withdrawal_replay_with_the_same_key_is_still_a_duplicate(world):
    await _transfer(world, amount=1000)
    headers = {**H(world, "admin_a"), "Idempotency-Key": "k1"}
    payload = {"operation": "send", "user_id": "agent_a", "amount": 1000, "currency": "USD", "concept": "Envio"}
    first = await world.ac.post(WALLET + "/transfer", json=payload, headers=headers)
    again = await world.ac.post(WALLET + "/transfer", json=payload, headers=headers)
    assert first.status_code == 201 and again.status_code == 200 and again.json()["duplicate"] is True


async def test_entries_filter_by_currency_and_totals_are_per_currency(world):
    await _transfer(world, currency="USD", amount=1000)
    await _transfer(world, currency="EUR", amount=700)
    await _transfer(world, operation="send", user_id="agent_a", currency="EUR", amount=200, concept="Envio")
    allrows = (await world.ac.get(WALLET + "/entries", headers=H(world, "admin_a"))).json()
    assert allrows["total"] == 3
    assert allrows["totals"] == [
        {"currency": "EUR", "balance": 500, "assets": 700, "liabilities": 200, "entries": 2},
        {"currency": "USD", "balance": 1000, "assets": 1000, "liabilities": 0, "entries": 1},
    ]
    eur = (await world.ac.get(WALLET + "/entries?currency=EUR", headers=H(world, "admin_a"))).json()
    assert eur["total"] == 2 and {e["currency"] for e in eur["entries"]} == {"EUR"}
    assert eur["totals"] == [{"currency": "EUR", "balance": 500, "assets": 700, "liabilities": 200, "entries": 2}]
    assert (await world.ac.get(WALLET + "/entries?currency=GBP", headers=H(world, "admin_a"))).json()["total"] == 0
    assert (await world.ac.get(WALLET + "/entries?currency=usd", headers=H(world, "admin_a"))).status_code == 400


async def test_void_reverses_in_the_entry_currency_even_after_a_default_change(world):
    await _order(world, OID, details={"currency": "EUR"})
    await _pay(world, {"state": "paid", "amount": 400}, OID)
    await world.ac.put(PROJECTS + "/currency", json={"default": "GBP"}, headers=H(world, "admin_a"))
    assert (await _pay(world, {"state": "voided"}, OID)).status_code == 201
    rows = await world.sql("SELECT currency, kind, amount FROM wallet_entries WHERE user_id = 'agent_a' ORDER BY rowid")
    assert rows == [
        {"currency": "EUR", "kind": "asset", "amount": 400},
        {"currency": "EUR", "kind": "liability", "amount": 400},
    ]
    assert wallet.DEFAULT_CURRENCY == "USD"
