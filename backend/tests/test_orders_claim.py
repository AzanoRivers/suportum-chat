"""
Reclamo de compras por el comprador (b22 seccion 1): POST /api/v1/orders/claim.

El comprador vincula una orden de invitado probando posesion del comprobante (referencia + id de pago) con la cuenta cuyo
correo es el de la compra. Todo fallo responde exactamente igual (404 NOT_FOUND), con topes de fallos por usuario e IP.
"""
import json
from unittest.mock import AsyncMock

import pytest

import app.api.v1.orders as orders_module
from app.core import rate_limit, security_events
from app.database import get_db
from intake_world import bearer, world  # noqa: F401  (fixture)

CLAIM = "/api/v1/orders/claim"
NOT_FOUND = {"error": {"code": "NOT_FOUND"}}

ORDER_A = "1a2b3c4d-0000-4000-8000-000000000001"
ORDER_B = "9f8e7d6c-0000-4000-8000-000000000002"
REF_A = "ORD-1A2B3C4D"


@pytest.fixture
def emit(monkeypatch):
    mock = AsyncMock()
    monkeypatch.setattr(orders_module.sio, "emit", mock)
    return mock


async def _order(world, order_id=ORDER_A, project="proj-a", payment="pi_A1", email="ana@correo.com", source="api",
                 client=None, title="Compra"):
    await world.exec(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id, source, payment_id, customer_email)"
        " VALUES (?, ?, 'purchase', ?, ?, 'pending', ?, ?, ?, ?)",
        (order_id, project, title, json.dumps({"amount": 10}), client, source, payment, email),
    )


async def _claim(world, user="client_ana", reference=REF_A, payment="pi_A1", headers=None):
    hdrs = bearer(world.users[user])
    hdrs.update(headers or {})
    return await world.ac.post(CLAIM, json={"reference": reference, "payment_id": payment}, headers=hdrs)


async def _owner(world, order_id=ORDER_A, project="proj-a"):
    rows = await world.sql("SELECT client_id FROM orders WHERE id = ? AND project_id = ?", (order_id, project))
    return rows[0]["client_id"]


async def _add_clients(world, count):
    for i in range(count):
        uid = "extra_%d" % i
        await world.exec(
            "INSERT INTO users (id, project_id, email, username, password, role) VALUES (?, 'proj-a', ?, ?, 'x', 'client')",
            (uid, "extra%d@correo.com" % i, uid),
        )
        world.users[uid] = {"id": uid, "project": "proj-a", "role": "client"}


# ---------------------------------------------------------------------------
# Exito
# ---------------------------------------------------------------------------

async def test_claim_links_the_order_and_returns_it(world, emit):
    await _order(world)
    resp = await _claim(world)
    assert resp.status_code == 200
    order = resp.json()["order"]
    assert order["id"] == ORDER_A and order["client_id"] == "client_ana" and order["reference"] == REF_A
    assert order["source"] == "api" and order["project_id"] == "proj-a"
    assert await _owner(world) == "client_ana"


async def test_claim_is_lenient_with_case_prefix_spaces_and_email_case(world, emit):
    # El correo de la cuenta es Ana@Correo.com y el de la compra ana@correo.com: coinciden sin distinguir mayusculas
    await _order(world)
    resp = await _claim(world, reference=" 1a2b3c4d ", payment="  pi_A1  ")
    assert resp.status_code == 200


async def test_claim_emits_order_updated_only_to_the_project(world, emit):
    await _order(world)
    assert (await _claim(world)).status_code == 200
    assert emit.await_count == 1
    args, kwargs = emit.await_args
    assert args[0] == "order:updated" and args[1]["action"] == "updated"
    assert args[1]["order"]["client_id"] == "client_ana" and args[1]["order"]["project_id"] == "proj-a"
    assert kwargs["namespace"] == "/sproj_key_a" and kwargs["room"] == "orders:board"


async def test_claimed_order_is_visible_to_its_buyer_and_not_to_others(world, emit):
    await _order(world)
    ana, otro = bearer(world.users["client_ana"]), bearer(world.users["client_otro"])
    assert (await world.ac.get("/api/v1/orders", headers=ana)).json()["orders"] == []
    assert (await world.ac.get("/api/v1/orders/" + ORDER_A, headers=ana)).status_code == 404
    assert (await _claim(world)).status_code == 200
    assert [o["id"] for o in (await world.ac.get("/api/v1/orders", headers=ana)).json()["orders"]] == [ORDER_A]
    assert (await world.ac.get("/api/v1/orders/" + ORDER_A, headers=ana)).status_code == 200
    assert (await world.ac.get("/api/v1/orders", headers=otro)).json()["orders"] == []
    assert (await world.ac.get("/api/v1/orders/" + ORDER_A, headers=otro)).status_code == 404


async def test_success_event_has_user_and_order_but_not_receipt_data(world, emit):
    await _order(world)
    await _claim(world)
    events = await security_events.list_events(await get_db(), kind=security_events.KIND_ORDER_CLAIM_SUCCESS)
    assert len(events) == 1 and events[0]["payload"] == {"user_id": "client_ana", "order_id": ORDER_A}
    assert events[0]["project_id"] == "proj-a"


# ---------------------------------------------------------------------------
# Fallos: todos iguales
# ---------------------------------------------------------------------------

async def _failures(world):
    """Un caso de fallo por cada motivo posible. Devuelve (nombre, respuesta)."""
    await _order(world)                                                                       # ORDER_A: reclamable
    await _order(world, order_id="2b2b2b2b-0000-4000-8000-000000000003", payment="pi_X", email="tercero@correo.com")
    await _order(world, order_id="3c3c3c3c-0000-4000-8000-000000000004", payment="pi_C", source="chat")
    await _order(world, order_id="4d4d4d4d-0000-4000-8000-000000000005", payment="pi_L", client="client_otro")
    await _order(world, order_id=ORDER_B, project="proj-b", payment="pi_B1", email="ana@correo.com")
    cases = [
        ("wrong_payment", dict(payment="pi_OTRO")),
        ("wrong_email", dict(reference="ORD-2B2B2B2B", payment="pi_X")),
        ("malformed", dict(reference="ORD-123")),
        ("malformed_chars", dict(reference="ORD-ZZZZZZZZ")),
        ("not_hex_length", dict(reference="1A2B3C4D5")),
        ("unknown", dict(reference="ORD-AAAAAAAA")),
        ("chat_order", dict(reference="ORD-3C3C3C3C", payment="pi_C")),
        ("already_linked", dict(reference="ORD-4D4D4D4D", payment="pi_L")),
        ("other_project", dict(reference="ORD-9F8E7D6C", payment="pi_B1")),
        ("empty_payment", dict(payment="")),
    ]
    out = []
    for name, kwargs in cases:
        rate_limit._buckets.clear()  # cada caso parte sin fallos previos: el tope por usuario no interfiere con la comparacion
        user = "client_otro" if name == "wrong_email" else "client_ana"
        out.append((name, await _claim(world, user=user, **kwargs)))
    return out


async def test_every_failure_is_the_same_404(world, emit):
    results = await _failures(world)
    assert len(results) == 10
    for name, resp in results:
        assert resp.status_code == 404, name
        assert resp.json() == NOT_FOUND, name
        assert "retry-after" not in resp.headers, name
    assert len({(r.status_code, r.text) for _n, r in results}) == 1
    # Nada se vinculo ni se emitio
    assert await _owner(world) is None and await _owner(world, ORDER_B, "proj-b") is None
    emit.assert_not_awaited()


async def test_wrong_email_account_fails(world, emit):
    # La cuenta es otra persona del mismo proyecto que conoce referencia e id de pago: el correo no coincide
    await _order(world)
    assert (await _claim(world, user="client_otro")).json() == NOT_FOUND
    assert await _owner(world) is None


async def test_already_claimed_order_cannot_be_claimed_again(world, emit):
    await _order(world)
    assert (await _claim(world)).status_code == 200
    again = await _claim(world)
    assert again.status_code == 404 and again.json() == NOT_FOUND
    assert await _owner(world) == "client_ana"


async def test_ambiguous_prefix_needs_the_payment_id_to_be_unique(world, emit):
    await _order(world)
    await _order(world, order_id="1a2b3c4d-1111-4000-8000-000000000009", payment="pi_A2")
    resp = await _claim(world, payment="pi_A2")
    assert resp.status_code == 200 and resp.json()["order"]["id"] == "1a2b3c4d-1111-4000-8000-000000000009"
    assert await _owner(world) is None  # la otra con el mismo prefijo sigue libre

    # Mismo prefijo, mismo pago y mismo correo en dos ordenes: ambiguo, falla
    await world.exec("UPDATE orders SET client_id = NULL WHERE id = ?", ("1a2b3c4d-1111-4000-8000-000000000009",))
    await world.exec("UPDATE orders SET payment_id = 'pi_A2' WHERE id = ?", (ORDER_A,))
    assert (await _claim(world, payment="pi_A2")).json() == NOT_FOUND


async def test_a_banned_client_cannot_claim(world, emit):
    await _order(world)
    await world.exec("UPDATE users SET banned = 1, banned_until = NULL WHERE id = 'client_ana'")
    resp = await _claim(world)
    assert resp.status_code == 404 and resp.json() == NOT_FOUND
    assert await _owner(world) is None


async def test_a_client_of_project_b_cannot_claim_an_order_of_a(world, emit):
    # client_b tiene el mismo correo que la compra de A y conoce ambos datos: el proyecto sale de su JWT (B)
    await _order(world)
    resp = await _claim(world, user="client_b")
    assert resp.status_code == 404 and resp.json() == NOT_FOUND
    assert await _owner(world) is None
    # Y aunque el cuerpo traiga un project_id, se rechaza el esquema
    forged = await world.ac.post(
        CLAIM, json={"reference": REF_A, "payment_id": "pi_A1", "project_id": "proj-a"}, headers=bearer(world.users["client_b"])
    )
    assert forged.status_code == 400 and forged.json() == {"error": {"code": "VALIDATION_ERROR"}}
    # En su propio proyecto, el mismo comprobante de B funciona solo para B
    await _order(world, order_id=ORDER_B, project="proj-b", payment="pi_A1", email="ana@correo.com")
    ok = await _claim(world, user="client_b", reference="ORD-9F8E7D6C")
    assert ok.status_code == 200 and ok.json()["order"]["project_id"] == "proj-b"
    assert emit.await_args[1]["namespace"] == "/sproj_key_b"
    assert await _owner(world) is None  # la de A sigue libre


async def test_failures_leave_no_receipt_data_in_events(world, emit):
    await _order(world)
    await _claim(world, payment="pi_SECRETO", reference="ORD-1A2B3C4D")
    events = await security_events.list_events(await get_db(), kind=security_events.KIND_ORDER_CLAIM_FAILED)
    assert len(events) == 1
    text = json.dumps(events[0])
    assert "pi_SECRETO" not in text and "1A2B3C4D" not in text.upper().replace("1A2B3C4D-", "")
    assert events[0]["payload"]["user_id"] == "client_ana" and events[0]["payload"]["hits"] == 1


# ---------------------------------------------------------------------------
# Roles y esquema
# ---------------------------------------------------------------------------

async def test_staff_cannot_claim(world, emit):
    await _order(world)
    for user in ("agent_a", "admin_a"):
        resp = await _claim(world, user=user)
        assert resp.status_code == 403 and resp.json() == {"error": {"code": "FORBIDDEN"}}
    assert await _owner(world) is None


async def test_claim_requires_a_token(world, emit):
    resp = await world.ac.post(CLAIM, json={"reference": REF_A, "payment_id": "pi_A1"})
    assert resp.status_code == 401


async def test_claim_body_validation(world, emit):
    headers = bearer(world.users["client_ana"])
    for payload in (
        {}, {"reference": REF_A}, {"payment_id": "x"}, {"reference": "ORD-1A2B3C4D5", "payment_id": "x"},
        {"reference": REF_A, "payment_id": "x" * 201}, {"reference": REF_A, "payment_id": "x", "extra": 1},
        {"reference": 5, "payment_id": "x"},
    ):
        resp = await world.ac.post(CLAIM, json=payload, headers=headers)
        assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}, payload


# ---------------------------------------------------------------------------
# Limites
# ---------------------------------------------------------------------------

async def test_user_limit_is_5_failures_per_hour_and_blocks_even_the_right_answer(world, emit):
    await _order(world)
    for _ in range(5):
        assert (await _claim(world, payment="mal")).status_code == 404
    blocked = await _claim(world)  # los datos correctos, pero el usuario ya agoto sus fallos
    assert blocked.status_code == 429 and blocked.json() == {"error": {"code": "RATE_LIMITED"}}
    assert blocked.headers["retry-after"] == "3600"
    assert await _owner(world) is None
    # Otro usuario del mismo proyecto no esta limitado por este
    await world.exec("UPDATE users SET email = 'otro@correo.com' WHERE id = 'client_otro'")
    await world.exec("UPDATE orders SET customer_email = 'otro@correo.com' WHERE id = ?", (ORDER_A,))
    assert (await _claim(world, user="client_otro")).status_code == 200


async def test_successes_do_not_count_and_do_not_reset_failures(world, emit):
    await _order(world)
    for i in range(4):
        await _order(world, order_id="5e5e5e5%d-0000-4000-8000-00000000010%d" % (i, i), payment="pi_S%d" % i)
    # 4 fallos y luego varios exitos: los exitos no suman
    for _ in range(4):
        assert (await _claim(world, payment="mal")).status_code == 404
    for i in range(4):
        resp = await _claim(world, reference="5e5e5e5%d" % i, payment="pi_S%d" % i)
        assert resp.status_code == 200
    # Un exito no reinicio los fallos: el quinto fallo todavia entra y el sexto intento ya es 429
    assert (await _claim(world, payment="mal")).status_code == 404
    assert (await _claim(world, payment="mal")).status_code == 429


async def test_ip_limit_is_20_failures_per_hour(world, emit):
    await _add_clients(world, 6)
    ip = {"X-Forwarded-For": "203.0.113.7"}
    for n in range(20):
        user = "extra_%d" % (n // 4)  # 4 fallos por usuario: ninguno llega a su tope de 5
        assert (await _claim(world, user=user, payment="mal", headers=ip)).status_code == 404
    resp = await _claim(world, user="extra_5", payment="mal", headers=ip)
    assert resp.status_code == 429 and resp.headers["retry-after"] == "3600"
    # Otra IP si puede intentar
    assert (await _claim(world, user="extra_5", payment="mal", headers={"X-Forwarded-For": "203.0.113.8"})).status_code == 404


async def test_failed_attempts_are_aggregated_by_ip_and_hour(world, emit):
    for _ in range(3):
        await _claim(world, payment="mal", headers={"X-Forwarded-For": "198.51.100.9"})
    events = await security_events.list_events(await get_db(), kind=security_events.KIND_ORDER_CLAIM_FAILED)
    assert len(events) == 1 and events[0]["ip"] == "198.51.100.9" and events[0]["payload"]["hits"] == 3


async def test_claim_never_logs_receipt_data(world, emit, caplog):
    await _order(world)
    with caplog.at_level("DEBUG"):
        await _claim(world, payment="pi_SECRETO")
        await _claim(world)
    # Solo los logs de la app (los de aiosqlite en DEBUG imprimen parametros SQL en pruebas y no se emiten en produccion)
    own = " ".join(r.getMessage() for r in caplog.records if r.name.startswith("suportum"))
    assert "pi_SECRETO" not in own and "pi_A1" not in own and "1A2B3C4D" not in own.upper()


async def test_parallel_burst_of_failures_never_exceeds_the_user_cap(world, emit):
    import asyncio
    await _order(world)
    rate_limit._buckets.clear()
    results = await asyncio.gather(*[_claim(world, payment="pi_MAL_%d" % i) for i in range(20)])
    codes = [r.status_code for r in results]
    assert codes.count(404) == orders_module.CLAIM_USER_MAX_FAILS
    assert codes.count(429) == 20 - orders_module.CLAIM_USER_MAX_FAILS
    assert await _owner(world) is None


async def test_success_is_not_counted_and_keeps_previous_failures(world, emit):
    await _order(world)
    rate_limit._buckets.clear()
    for i in range(4):
        assert (await _claim(world, payment="pi_MAL_%d" % i)).status_code == 404
    assert len(rate_limit._buckets["order_claim_fail:user:client_ana"]) == 4
    ok = await _claim(world)
    assert ok.status_code == 200
    # El exito no sumo ni reinicio: siguen 4 fallos, queda exactamente 1 intento mas
    assert len(rate_limit._buckets["order_claim_fail:user:client_ana"]) == 4
    await _order(world, order_id=ORDER_B, payment="pi_B", title="Otra")
    assert (await _claim(world, reference="ORD-9F8E7D6C", payment="pi_MAL")).status_code == 404
    assert (await _claim(world, reference="ORD-9F8E7D6C", payment="pi_B")).status_code == 429
