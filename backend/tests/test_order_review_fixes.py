"""
Regresiones de la revision de b21 (A1, A2, M1, M2, M3, B1, B4 y hash fuera del event loop).
"""
import asyncio
import inspect
import threading
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient
from starlette.requests import Request

import app.api.v1.integrations as integrations
import app.api.v1.orders as orders_module
from app.config import settings
from app.core import client_ip as client_ip_module
from app.core import rate_limit
from intake_world import BASE, KEY_A, _build_app, bearer, body, skey, world  # noqa: F401  (fixture)
from test_setup_no_hints import _body as setup_body, env  # noqa: F401  (fixture)

ORDERS = BASE + "/orders"
EM = chr(0x2014)


@pytest.fixture
def emit(monkeypatch):
    mock = AsyncMock()
    monkeypatch.setattr(orders_module.sio, "emit", mock)
    return mock


def _request(peer, headers=None) -> Request:
    raw = [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()]
    return Request({"type": "http", "headers": raw, "client": (peer, 1234) if peer else None})


async def _api_order(world, **overrides) -> dict:
    key = (await world.make_key())["key"]
    resp = await world.ac.post(ORDERS, json=body(**overrides), headers=skey(key))
    assert resp.status_code == 201, resp.text
    return resp.json()["order"]


# ---------------------------------------------------------------------------
# A2: PATCH de details sobre ordenes api
# ---------------------------------------------------------------------------

async def test_client_cannot_patch_details_of_an_api_order(world, emit):
    order = await _api_order(world)
    # Defensa en profundidad: aunque la orden api quedara atada a un cliente, no puede reescribir su contenido
    await world.exec("UPDATE orders SET client_id = 'client_ana' WHERE id = ?", (order["id"],))
    client = bearer(world.users["client_ana"])
    forged = {"amount": 0.01, "payment": {"id": "x", "status": "refunded"}, "items": [], "reference": "ORD-FAKE"}
    resp = await world.ac.patch("/api/v1/orders/" + order["id"], json={"details": forged}, headers=client)
    assert resp.status_code == 403 and resp.json() == {"error": {"code": "FORBIDDEN"}}
    row = (await world.sql("SELECT details FROM orders WHERE id = ?", (order["id"],)))[0]
    assert '"amount": 49.9' in row["details"] and "refunded" not in row["details"]
    # Sigue pudiendo cancelar su orden (estado, no contenido)
    assert (await world.ac.patch("/api/v1/orders/" + order["id"], json={"status": "cancelled"}, headers=client)).status_code == 200


async def test_staff_patch_keeps_the_reserved_keys_of_an_api_order(world, emit):
    order = await _api_order(world)
    original = order["details"]
    agent = bearer(world.users["agent_a"])
    forged = {
        "reference": "ORD-FAKE", "amount": 0.01, "currency": "EUR", "payment": {"id": "x", "status": "refunded"},
        "items": [], "notes": "nota del staff", "priority": "low", "mine": {"k": 1},
    }
    resp = await world.ac.patch("/api/v1/orders/" + order["id"], json={"details": forged}, headers=agent)
    assert resp.status_code == 200
    details = resp.json()["order"]["details"]
    for key in ("reference", "amount", "currency", "payment", "items"):
        assert details[key] == original[key], key
    assert details["notes"] == "nota del staff" and details["priority"] == "low" and details["mine"] == {"k": 1}
    # Omitir las reservadas tampoco las borra
    resp = await world.ac.patch("/api/v1/orders/" + order["id"], json={"details": {"notes": "otra"}}, headers=agent)
    again = resp.json()["order"]["details"]
    assert again["notes"] == "otra" and again["amount"] == original["amount"] and again["payment"] == original["payment"]
    assert again["items"] == original["items"] and again["reference"] == original["reference"]
    # Una clave reservada que el original no tenia no se puede inyectar
    await world.exec("UPDATE orders SET details = '{}' WHERE id = ?", (order["id"],))
    resp = await world.ac.patch("/api/v1/orders/" + order["id"], json={"details": {"amount": 5, "x": 1}}, headers=agent)
    assert resp.json()["order"]["details"] == {"x": 1}


async def test_client_can_still_edit_details_of_a_chat_order(world, emit):
    client = bearer(world.users["client_ana"])
    created = await world.ac.post("/api/v1/orders", json={"type": "t", "title": "T", "details": {"amount": 1}}, headers=client)
    assert created.status_code == 201
    order = created.json()["order"]
    assert order["source"] == "chat"
    resp = await world.ac.patch("/api/v1/orders/" + order["id"], json={"details": {"amount": 2, "payment": "x"}}, headers=client)
    assert resp.status_code == 200 and resp.json()["order"]["details"] == {"amount": 2, "payment": "x"}


# ---------------------------------------------------------------------------
# M1: IP real solo detras de un proxy de confianza
# ---------------------------------------------------------------------------

def test_client_ip_ignores_headers_when_the_socket_is_not_a_trusted_proxy():
    headers = {"CF-Connecting-IP": "9.9.9.9", "X-Forwarded-For": "7.7.7.7, 1.1.1.1"}
    assert client_ip_module.client_ip(_request("8.8.8.8", headers)) == "8.8.8.8"
    assert client_ip_module.client_ip(_request("testclient", headers)) == "unknown"
    assert client_ip_module.client_ip(_request(None, headers)) == "unknown"


def test_client_ip_respects_headers_from_a_trusted_proxy():
    for peer in ("127.0.0.1", "::1", "10.1.2.3", "172.16.5.5", "192.168.0.9", "::ffff:127.0.0.1"):
        assert client_ip_module.client_ip(_request(peer, {"CF-Connecting-IP": "9.9.9.9"})) == "9.9.9.9", peer
    assert client_ip_module.client_ip(_request("127.0.0.1", {"X-Forwarded-For": "7.7.7.7, 1.1.1.1"})) == "7.7.7.7"
    both = {"CF-Connecting-IP": "9.9.9.9", "X-Forwarded-For": "7.7.7.7"}
    assert client_ip_module.client_ip(_request("127.0.0.1", both)) == "9.9.9.9"
    # Cabecera basura: cae al socket, nunca a un texto libre
    assert client_ip_module.client_ip(_request("127.0.0.1", {"CF-Connecting-IP": "not-an-ip"})) == "127.0.0.1"
    # Sin cabeceras: la IP del socket
    assert client_ip_module.client_ip(_request("127.0.0.1")) == "127.0.0.1"


def test_trusted_proxy_cidrs_are_configurable(monkeypatch):
    monkeypatch.setattr(settings, "TRUSTED_PROXY_CIDRS", "203.0.113.0/24, basura")
    headers = {"CF-Connecting-IP": "9.9.9.9"}
    assert client_ip_module.client_ip(_request("203.0.113.5", headers)) == "9.9.9.9"
    assert client_ip_module.client_ip(_request("127.0.0.1", headers)) == "127.0.0.1"  # el loopback ya no es de confianza
    monkeypatch.setattr(settings, "TRUSTED_PROXY_CIDRS", "")  # vacio = valores por defecto
    assert client_ip_module.client_ip(_request("127.0.0.1", headers)) == "9.9.9.9"


async def test_server_key_ip_allowlist_cannot_be_bypassed_with_forwarded_headers(world):
    created = await world.make_key(ips=["9.9.9.9"])
    app = _build_app()
    async with AsyncClient(transport=ASGITransport(app=app, client=("8.8.8.8", 1)), base_url="http://test") as outside:
        for name in ("X-Forwarded-For", "CF-Connecting-IP"):
            resp = await outside.get(ORDERS + "?payment_id=a", headers=skey(created["key"], **{name: "9.9.9.9"}))
            assert resp.status_code == 403 and resp.json() == {"error": {"code": "IP_NOT_ALLOWED"}}, name
    # Detras del proxy de confianza (loopback) la cabecera si vale
    ok = await world.ac.get(ORDERS + "?payment_id=a", headers=skey(created["key"], **{"X-Forwarded-For": "9.9.9.9"}))
    assert ok.status_code == 200


async def test_failure_cap_cannot_be_evaded_by_varying_the_header(world):
    app = _build_app()
    async with AsyncClient(transport=ASGITransport(app=app, client=("8.8.8.8", 1)), base_url="http://test") as outside:
        codes = []
        for i in range(25):
            resp = await outside.get(
                ORDERS + "?payment_id=a", headers=skey("sk_live_" + ("%043d" % i), **{"X-Forwarded-For": "10.0.0.%d" % i})
            )
            codes.append(resp.status_code)
    assert codes[:20] == [401] * 20 and set(codes[20:]) == {429}


async def test_setup_rate_limit_uses_the_socket_ip_when_untrusted_and_hashes_off_the_loop(env, monkeypatch):
    import app.api.v1.setup as setup_module

    seen = []
    real = setup_module.hash_password

    def spy(plain):
        seen.append(threading.get_ident())
        return real(plain)

    monkeypatch.setattr(setup_module, "hash_password", spy)
    loop_thread = threading.get_ident()
    async with AsyncClient(transport=ASGITransport(app=env["app"], client=("8.8.8.8", 1)), base_url="http://test") as outside:
        codes = []
        for n in range(4):
            resp = await outside.post("/api/v1/setup", json=setup_body(n=n), headers={"CF-Connecting-IP": "10.8.0.%d" % n})
            codes.append(resp.status_code)
    assert codes == [201, 201, 201, 429]
    assert len(seen) == 3 and all(ident != loop_thread for ident in seen)


# ---------------------------------------------------------------------------
# M2: GET /orders con limit y offset
# ---------------------------------------------------------------------------

async def _seed_orders(world, n: int) -> None:
    for i in range(n):
        await world.exec(
            "INSERT INTO orders (id, project_id, type, title, status, client_id, created_at)"
            " VALUES (?, 'proj-a', 't', ?, 'pending', 'client_ana', '2026-01-01T00:00:00Z')",
            ("id-%03d" % i, "O%d" % i),
        )


async def test_list_orders_limit_offset_and_stable_order(world, emit):
    await _seed_orders(world, 7)
    agent = bearer(world.users["agent_a"])
    full = (await world.ac.get("/api/v1/orders", headers=agent)).json()["orders"]
    assert [o["id"] for o in full] == ["id-%03d" % i for i in range(6, -1, -1)]  # mismo created_at: desempata id DESC
    page1 = (await world.ac.get("/api/v1/orders", params={"limit": 3}, headers=agent)).json()["orders"]
    page2 = (await world.ac.get("/api/v1/orders", params={"limit": 3, "offset": 3}, headers=agent)).json()["orders"]
    page3 = (await world.ac.get("/api/v1/orders", params={"limit": 3, "offset": 6}, headers=agent)).json()["orders"]
    assert [o["id"] for o in page1 + page2 + page3] == [o["id"] for o in full]
    assert len(page3) == 1
    beyond = (await world.ac.get("/api/v1/orders", params={"offset": 50}, headers=agent)).json()["orders"]
    assert beyond == []
    # El cliente tambien pagina dentro de lo suyo
    mine = (await world.ac.get("/api/v1/orders", params={"limit": 2}, headers=bearer(world.users["client_ana"]))).json()["orders"]
    assert len(mine) == 2


async def test_list_orders_limit_validation_and_defaults(world, emit):
    agent = bearer(world.users["agent_a"])
    for params in ({"limit": 0}, {"limit": 1001}, {"limit": -1}, {"offset": -1}, {"limit": "x"}, {"offset": "y"}):
        resp = await world.ac.get("/api/v1/orders", params=params, headers=agent)
        assert resp.status_code in (400, 422), params
        assert "message" not in resp.text
    assert (await world.ac.get("/api/v1/orders", params={"limit": 1000}, headers=agent)).status_code == 200
    assert orders_module.DEFAULT_LIST_LIMIT == 500 and orders_module.MAX_LIST_LIMIT == 1000
    # Sin parametros el tope es 500
    await world.exec(
        "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 509)"
        " INSERT INTO orders (id, project_id, type, title, status, client_id)"
        " SELECT 'bulk-' || i, 'proj-a', 't', 'T', 'pending', 'client_ana' FROM n"
    )
    assert len((await world.ac.get("/api/v1/orders", headers=agent)).json()["orders"]) == 500
    assert len((await world.ac.get("/api/v1/orders", params={"limit": 1000}, headers=agent)).json()["orders"]) == 510


# ---------------------------------------------------------------------------
# M3: sin rollback sobre la conexion compartida
# ---------------------------------------------------------------------------

def test_intake_module_never_rolls_back_the_shared_connection():
    assert "rollback" not in inspect.getsource(integrations).replace("Sin rollback", "").replace("un rollback", "")


async def test_duplicate_idempotency_races_do_not_lose_other_inserts(world, emit):
    key = (await world.make_key())["key"]
    others = [
        world.ac.post(ORDERS, json=body(payment={"id": "p%d" % i, "status": "paid", "amount": 5, "currency": "USD"}), headers=skey(key))
        for i in range(10)
    ]
    dups = [world.ac.post(ORDERS, json=body(), headers=skey(key, **{"Idempotency-Key": "same"})) for _ in range(4)]
    responses = await asyncio.gather(*(others + dups))
    assert [r.status_code for r in responses[:10]] == [201] * 10
    assert sorted(r.status_code for r in responses[10:]) in ([200, 200, 200, 201],)
    assert (await world.sql("SELECT count(*) AS c FROM orders"))[0]["c"] == 11


# ---------------------------------------------------------------------------
# B1 y B4: moneda y due_at
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("currency", ["USD\n", "usd", "US", "USDX", " USD", "USD\n", ""])
async def test_currency_must_be_exactly_three_uppercase_letters(world, emit, currency):
    key = (await world.make_key())["key"]
    payload = body()
    payload["payment"]["currency"] = currency
    resp = await world.ac.post(ORDERS, json=payload, headers=skey(key))
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}


@pytest.mark.parametrize(
    "sent, stored",
    [
        ("2026-12-10", "2026-12-10"),
        ("2026-12-10T10:30", "2026-12-10T10:30"),
        ("2026-12-10T10:30:15", "2026-12-10T10:30:15"),
        ("2026-12-10T10:30:15+00:00", "2026-12-10T10:30:15+00:00"),
        ("2026-12-10T10:30:15-05:30", "2026-12-10T10:30:15-05:30"),
        ("2026-12-10T10:30:15Z", "2026-12-10T10:30:15+00:00"),
        ("2026-12-10T10:30:15z", "2026-12-10T10:30:15+00:00"),
        ("2026-12-10T10:30:15.5Z", "2026-12-10T10:30:15.5+00:00"),
        ("2026-12-10T10:30:15.123456789Z", "2026-12-10T10:30:15.123456789+00:00"),
        ("  2026-12-10T00:00:00Z  ", "2026-12-10T00:00:00+00:00"),
    ],
)
async def test_due_at_accepted_formats(world, emit, sent, stored):
    key = (await world.make_key())["key"]
    resp = await world.ac.post(ORDERS, json=body(due_at=sent), headers=skey(key))
    assert resp.status_code == 201, resp.text
    assert resp.json()["order"]["details"]["due_at"] == stored


@pytest.mark.parametrize(
    "sent",
    ["", "hoy", "2026-13-01", "2026-02-30", "2026-12-10T25:00", "2026-12-10T10:61", "2026-12-10T10", "20261210",
     "2026-12-10 10:30:00", "2026-12-10T10:30:15.Z", "2026-12-10T10:30:15.1234567890", "2026-12-10T10:30:15+0000",
     "2026-12-10T10:30:15+25:00", "2026-12-10T10:30:15ZZ", "٢026-12-10", "2026-12-10Z"],
)
async def test_due_at_rejected_formats(world, emit, sent):
    key = (await world.make_key())["key"]
    resp = await world.ac.post(ORDERS, json=body(due_at=sent), headers=skey(key))
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}


def test_no_em_dash_in_this_file():
    assert EM not in open(__file__, encoding="utf-8").read()
