"""
Ingreso de ordenes server a server (b21): contrato, mapeo, visibilidad por rol, idempotencia, validaciones y migracion 012.
"""
import json
import sqlite3
from pathlib import Path
from unittest.mock import AsyncMock

import aiosqlite
import pytest

import app.api.v1.integrations as integrations
import app.api.v1.orders as orders_module
import app.database as database
from intake_world import BASE, KEY_B, bearer, body, skey, world  # noqa: F401  (fixture)

ORDERS = BASE + "/orders"


@pytest.fixture
def emit(monkeypatch):
    mock = AsyncMock()
    monkeypatch.setattr(orders_module.sio, "emit", mock)
    return mock


async def _post(world, key, payload=None, **headers):
    return await world.ac.post(ORDERS, json=body() if payload is None else payload, headers=skey(key, **headers))


async def _key(world):
    return (await world.make_key())["key"]


# ---------------------------------------------------------------------------
# Ingreso feliz y mapeo
# ---------------------------------------------------------------------------

async def test_happy_path_creates_order_and_emits_event(world, emit):
    key = await _key(world)
    resp = await _post(world, key)
    assert resp.status_code == 201
    data = resp.json()
    assert data["duplicate"] is False
    order = data["order"]
    assert order["source"] == "api" and order["status"] == "pending"
    assert order["payment_id"] == "pi_3NxABC" and order["external_order_id"] == "SHOP-1042"
    assert order["customer_email"] == "ana@correo.com"
    assert order["id"] != "pi_3NxABC" and len(order["id"]) == 36
    assert order["reference"] == "ORD-" + order["id"][:8].upper()
    assert data["warnings"] == []
    assert order["type"] == "boosting" and order["project_id"] == "proj-a"
    assert order["agent_id"] is None and order["agent_name"] is None

    details = order["details"]
    assert details["reference"] == order["reference"]  # referencia de Suportum, NO el id de pago
    assert details["amount"] == 49.9 and details["currency"] == "USD" and details["priority"] == "high"
    assert details["due_at"] == "2026-12-10T00:00:00+00:00"  # la Z se normaliza and details["notes"] == "Cuenta en servidor EU"
    assert details["payment"] == {"id": "pi_3NxABC", "provider": "stripe", "status": "paid"}
    assert details["items"][0]["sku"] == "WOW-BOOST-15"
    # Claves del negocio pasan; las reservadas y las `_` del cliente se ignoran
    assert details["server"] == "EU"
    assert details["amount"] != 1 and details["reference"] != "pisado" and "_secret" not in details

    emit.assert_awaited_once()
    args, kwargs = emit.await_args
    assert args[0] == "order:updated" and args[1]["action"] == "created" and args[1]["order"]["id"] == order["id"]
    assert kwargs["room"] == "orders:board" and kwargs["namespace"] == "/sproj_key_a"

    row = (await world.sql("SELECT * FROM orders"))[0]
    assert row["source"] == "api" and row["customer_name"] == "Ana Perez" and row["customer_external_id"] == "user_881"
    assert row["payment_id"] == "pi_3NxABC" and row["idempotency_key"] is None


async def test_minimal_body_and_defaults(world, emit):
    key = await _key(world)
    minimal = {
        "type": "t", "title": "T",
        "customer": {"email": "x@y.co"}, "payment": {"id": "A-1", "status": "paid", "amount": 5, "currency": "EUR"},
    }
    resp = await _post(world, key, minimal)
    assert resp.status_code == 201
    details = resp.json()["order"]["details"]
    assert details["priority"] == "normal" and "items" not in details and "notes" not in details


async def test_agent_sees_it_in_the_list_and_gets_it_by_id(world, emit):
    key = await _key(world)
    order = (await _post(world, key)).json()["order"]
    listing = await world.ac.get("/api/v1/orders", headers=bearer(world.users["agent_a"]))
    assert [o["id"] for o in listing.json()["orders"]] == [order["id"]]
    one = await world.ac.get("/api/v1/orders/" + order["id"], headers=bearer(world.users["agent_a"]))
    assert one.status_code == 200 and one.json()["order"]["source"] == "api"


async def test_order_is_never_linked_to_a_chat_account_by_email(world, emit):
    # El registro del chat no verifica el correo: una cuenta con el correo del comprador NO ve su orden (b21 A1)
    key = await _key(world)
    order = (await _post(world, key)).json()["order"]  # ana@correo.com == Ana@Correo.com (cuenta client_ana)
    assert order["client_id"] is None and order["customer_email"] == "ana@correo.com"
    assert (await world.sql("SELECT client_id FROM orders"))[0]["client_id"] is None
    # Cuenta registrada DESPUES con el correo del comprador (no verificado): tampoco la ve
    await world.exec(
        "INSERT INTO users (id, project_id, email, username, password, role)"
        " VALUES ('late', 'proj-a', 'ANA@correo.com', 'late', 'x', 'client')"
    )
    late = {"id": "late", "project": "proj-a", "role": "client"}
    for user in (world.users["client_ana"], late, world.users["client_otro"]):
        listing = await world.ac.get("/api/v1/orders", headers=bearer(user))
        assert listing.status_code == 200 and listing.json()["orders"] == []
        assert (await world.ac.get("/api/v1/orders/" + order["id"], headers=bearer(user))).status_code == 404
    staff = await world.ac.get("/api/v1/orders", headers=bearer(world.users["agent_a"]))
    assert [o["id"] for o in staff.json()["orders"]] == [order["id"]]


async def test_guest_order_has_null_client_and_only_staff_sees_it(world, emit):
    key = await _key(world)
    payload = body()
    payload["customer"] = {"email": "invitado@nuevo.com", "name": "Invitado"}
    order = (await _post(world, key, payload)).json()["order"]
    assert order["client_id"] is None and order["client_name"] == "Invitado"

    for user in ("client_ana", "client_otro"):
        resp = await world.ac.get("/api/v1/orders", headers=bearer(world.users[user]))
        assert resp.json()["orders"] == []
    for user in ("agent_a", "admin_a"):
        resp = await world.ac.get("/api/v1/orders", headers=bearer(world.users[user]))
        assert [o["id"] for o in resp.json()["orders"]] == [order["id"]]


async def test_guest_without_name_shows_the_email(world, emit):
    key = await _key(world)
    payload = body()
    payload["customer"] = {"email": "solo@correo.com"}
    assert (await _post(world, key, payload)).json()["order"]["client_name"] == "solo@correo.com"


async def test_staff_can_still_patch_an_api_order(world, emit):
    key = await _key(world)
    order = (await _post(world, key)).json()["order"]
    resp = await world.ac.patch(
        "/api/v1/orders/" + order["id"], json={"status": "active"}, headers=bearer(world.users["agent_a"])
    )
    assert resp.status_code == 200 and resp.json()["order"]["status"] == "active"
    status = await world.ac.get(ORDERS + "/" + order["id"], headers=skey(key))
    assert status.json()["order"]["status"] == "active"


# ---------------------------------------------------------------------------
# Idempotencia
# ---------------------------------------------------------------------------

async def test_same_payment_id_twice_creates_two_orders_with_a_warning(world, emit):
    key = await _key(world)
    first = (await _post(world, key)).json()
    second_resp = await _post(world, key)
    second = second_resp.json()
    assert second_resp.status_code == 201 and second["duplicate"] is False
    assert first["warnings"] == [] and second["warnings"] == ["PAYMENT_ID_REPEATED"]
    assert first["order"]["id"] != second["order"]["id"]
    assert first["order"]["reference"] != second["order"]["reference"]
    assert first["order"]["payment_id"] == second["order"]["payment_id"] == "pi_3NxABC"
    assert len(await world.sql("SELECT id FROM orders")) == 2
    assert emit.await_count == 2
    # Con otro importe tambien se crea: payment.id no es llave y no se valida
    third = await _post(world, key, body(payment={"id": "pi_3NxABC", "status": "paid", "amount": 1, "currency": "EUR"}))
    assert third.status_code == 201 and third.json()["warnings"] == ["PAYMENT_ID_REPEATED"]


async def test_payment_id_is_stored_as_is_and_free_text(world, emit):
    key = await _key(world)
    weird = " 123 / ab;DROP TABLE orders -- \u00f1 "
    resp = await _post(world, key, body(payment={"id": weird, "status": "paid", "amount": 5, "currency": "USD"}))
    assert resp.status_code == 201
    assert resp.json()["order"]["payment_id"] == weird.strip()
    assert len(await world.sql("SELECT id FROM orders")) == 1


async def test_repeated_payment_id_in_another_project_is_not_a_warning(world, emit):
    key_a = await _key(world)
    key_b = (await world.make_key(admin="admin_b"))["key"]
    await _post(world, key_a)
    other = await _post(world, key_b)
    assert other.status_code == 201 and other.json()["warnings"] == []


async def test_idempotency_key_same_body_is_a_replay_without_a_second_event(world, emit):
    key = await _key(world)
    first = await _post(world, key, **{"Idempotency-Key": "intento-1"})
    second = await _post(world, key, **{"Idempotency-Key": "intento-1"})
    assert first.status_code == 201
    assert second.status_code == 200 and second.json()["duplicate"] is True and second.json()["warnings"] == []
    assert second.json()["order"]["id"] == first.json()["order"]["id"]
    assert len(await world.sql("SELECT id FROM orders")) == 1
    assert emit.await_count == 1


async def test_idempotency_key_with_other_body_is_a_conflict(world, emit):
    key = await _key(world)
    await _post(world, key, **{"Idempotency-Key": "intento-1"})
    resp = await _post(world, key, body(title="Otro titulo"), **{"Idempotency-Key": "intento-1"})
    assert resp.status_code == 409 and resp.json() == {"error": {"code": "IDEMPOTENCY_CONFLICT"}}
    assert len(await world.sql("SELECT id FROM orders")) == 1 and emit.await_count == 1


async def test_without_idempotency_key_each_request_creates_an_order(world, emit):
    key = await _key(world)
    await _post(world, key)
    await _post(world, key)
    assert len(await world.sql("SELECT id FROM orders")) == 2


async def test_invalid_idempotency_key_is_rejected(world, emit):
    key = await _key(world)
    for bad in ("x" * 121, " ", "con\x01control"):
        resp = await _post(world, key, **{"Idempotency-Key": bad})
        assert resp.status_code == 400, repr(bad)
    assert (await _post(world, key, **{"Idempotency-Key": "x" * 120})).status_code == 201


async def test_same_idempotency_key_in_two_projects_is_independent(world, emit):
    key_a = await _key(world)
    key_b = (await world.make_key(admin="admin_b"))["key"]
    first = await _post(world, key_a, **{"Idempotency-Key": "K"})
    second = await _post(world, key_b, **{"Idempotency-Key": "K"})
    assert first.status_code == 201 and second.status_code == 201
    assert first.json()["order"]["id"] != second.json()["order"]["id"]
    assert first.json()["order"]["project_id"] == "proj-a" and second.json()["order"]["project_id"] == "proj-b"


async def test_simulated_race_is_answered_as_replay(world, emit, monkeypatch):
    key = await _key(world)
    first = await _post(world, key, **{"Idempotency-Key": "carrera"})
    real = integrations.find_order_by_idempotency_key
    calls = {"n": 0}

    async def blind_first_time(db, project_id, idem):
        calls["n"] += 1
        return None if calls["n"] == 1 else await real(db, project_id, idem)

    monkeypatch.setattr(integrations, "find_order_by_idempotency_key", blind_first_time)
    raced = await _post(world, key, **{"Idempotency-Key": "carrera"})
    assert raced.status_code == 200 and raced.json()["duplicate"] is True
    assert raced.json()["order"]["id"] == first.json()["order"]["id"]
    assert len(await world.sql("SELECT id FROM orders")) == 1
    assert emit.await_count == 1


# ---------------------------------------------------------------------------
# Validaciones
# ---------------------------------------------------------------------------

async def test_non_paid_status_is_422(world, emit):
    key = await _key(world)
    for status in ("pending", "failed", "refunded", "PAID"):
        payload = body()
        payload["payment"]["status"] = status
        resp = await _post(world, key, payload)
        assert resp.status_code == 422 and resp.json() == {"error": {"code": "PAYMENT_NOT_CONFIRMED"}}
    assert await world.sql("SELECT id FROM orders") == []
    emit.assert_not_awaited()


def _with(path, value):
    payload = body()
    target = payload
    *parents, last = path.split(".")
    for part in parents:
        target = target[part]
    if value is KeyError:
        del target[last]
    else:
        target[last] = value
    return payload


@pytest.mark.parametrize("path,value", [
    ("payment.amount", 0), ("payment.amount", -5), ("payment.amount", 1_000_000_001), ("payment.amount", "49.90"),
    ("payment.amount", True), ("payment.amount", 10 ** 400), ("payment.amount", None),
    ("payment.currency", "usd"), ("payment.currency", "US"), ("payment.currency", "USDX"),
    ("customer.email", "no-es-correo"), ("customer.email", "a@b"), ("customer.email", "a" * 250 + "@b.co"),
    ("customer.extra", 1), ("payment.extra", 1), ("extra", 1),
    ("payment.id", ""), ("payment.id", "x" * 201), ("payment.id", KeyError), ("payment.id", 123),
    ("payment.transaction_id", "ch_1"), ("external_ref", "x"), ("external_order_id", "x" * 121),
    ("customer.email", KeyError), ("customer.email", ""),
    ("type", ""), ("title", "t" * 201), ("customer", KeyError), ("payment", KeyError),
    ("priority", "critica"), ("due_at", "no-es-fecha"), ("notes", "n" * 2001),
    ("items", [{"name": "x", "quantity": 0, "unit_amount": 1}]),
    ("items", [{"name": "x", "quantity": 1, "unit_amount": -1}]),
    ("items", [{"name": "x", "quantity": 1, "unit_amount": 1, "otro": 1}]),
    ("items", [{"name": "x", "quantity": 1, "unit_amount": 1}] * 51),
    ("details", ["lista"]),
    ("title", "con\x00nulo"),
])
async def test_invalid_bodies_are_rejected_without_leaking(world, emit, path, value):
    key = await _key(world)
    resp = await _post(world, key, _with(path, value))
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert await world.sql("SELECT id FROM orders") == []


async def test_nan_and_infinity_are_rejected(world, emit):
    key = await _key(world)
    for token in ("NaN", "Infinity", "-Infinity"):
        raw = json.dumps(body()).replace("49.9,", token + ",", 1)
        assert token in raw
        resp = await world.ac.post(ORDERS, content=raw, headers=skey(key, **{"Content-Type": "application/json"}))
        assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}


async def test_not_json_and_not_an_object(world, emit):
    key = await _key(world)
    for raw in ("no es json", "[1,2]", "", "\xff\xfe"):
        resp = await world.ac.post(ORDERS, content=raw.encode("latin-1"), headers=skey(key, **{"Content-Type": "application/json"}))
        assert resp.status_code == 400


async def test_body_over_50kb_is_413_by_header_and_by_real_size(world, emit):
    key = await _key(world)
    big = body()
    big["details"] = {"blob": "x" * (51 * 1024)}
    resp = await _post(world, key, big)
    assert resp.status_code == 413 and resp.json() == {"error": {"code": "UPLOAD_TOO_LARGE"}}

    # Content-Length que miente (declara poco): se corta por el tamano real
    async def stream():
        yield b'{"a":"' + b"x" * (60 * 1024) + b'"}'

    lying = await world.ac.post(
        ORDERS, content=stream(), headers=skey(key, **{"Content-Type": "application/json", "Content-Length": "100"})
    )
    assert lying.status_code in (413, 400)
    assert await world.sql("SELECT id FROM orders") == []


async def test_deeply_nested_or_huge_details_are_rejected(world, emit):
    key = await _key(world)
    deep = {"a": 1}
    for _ in range(10):
        deep = {"n": deep}
    assert (await _post(world, key, body(details=deep))).status_code == 400

    many = {"k%d" % i: i for i in range(1100)}
    assert (await _post(world, key, body(details=many))).status_code == 400

    # 50 KB de corchetes anidados: la recursion del parser no debe tumbar el servidor
    nested = ('{"details":' + "[" * 20000 + "]" * 20000 + "}").encode()
    resp = await world.ac.post(ORDERS, content=nested, headers=skey(key, **{"Content-Type": "application/json"}))
    assert resp.status_code == 400


# ---------------------------------------------------------------------------
# Consulta y aislamiento entre proyectos
# ---------------------------------------------------------------------------

async def test_email_is_stored_lowercase_and_required(world, emit):
    key = await _key(world)
    payload = body()
    payload["customer"] = {"email": "  Nuevo.Cliente@Correo.COM "}
    order = (await _post(world, key, payload)).json()["order"]
    assert order["customer_email"] == "nuevo.cliente@correo.com" and order["client_id"] is None
    assert (await world.sql("SELECT customer_email FROM orders"))[0]["customer_email"] == "nuevo.cliente@correo.com"


async def test_get_by_order_id_by_reference_and_by_payment_id(world, emit):
    key_a = await _key(world)
    created = (await _post(world, key_a)).json()["order"]
    await _post(world, key_a)

    mine = await world.ac.get(ORDERS + "/" + created["id"], headers=skey(key_a))
    assert mine.status_code == 200 and mine.json()["order"]["id"] == created["id"] and set(mine.json()) == {"order"}
    for ref in (created["reference"], created["reference"][4:], created["reference"].lower()):
        by_ref = await world.ac.get(ORDERS + "/" + ref, headers=skey(key_a))
        assert by_ref.status_code == 200 and by_ref.json()["order"]["id"] == created["id"], ref

    listing = await world.ac.get(ORDERS, params={"payment_id": "pi_3NxABC"}, headers=skey(key_a))
    assert listing.status_code == 200 and len(listing.json()["orders"]) == 2
    empty = await world.ac.get(ORDERS, params={"payment_id": "nada"}, headers=skey(key_a))
    assert empty.json() == {"orders": []}
    for params in ({}, {"payment_id": " "}, {"payment_id": "x" * 201}):
        assert (await world.ac.get(ORDERS, params=params, headers=skey(key_a))).status_code == 400


async def test_payment_id_lookup_returns_at_most_50(world, emit):
    key = await _key(world)
    for _ in range(55):
        await world.exec(
            "INSERT INTO orders (id, project_id, type, title, payment_id, source) VALUES (?, 'proj-a', 't', 'T', 'dup', 'api')",
            (str(__import__("uuid").uuid4()),),
        )
    resp = await world.ac.get(ORDERS, params={"payment_id": "dup"}, headers=skey(key))
    assert len(resp.json()["orders"]) == 50


async def test_cross_project_lookups_find_nothing(world, emit):
    key_a = await _key(world)
    key_b = (await world.make_key(admin="admin_b"))["key"]
    order_a = (await _post(world, key_a)).json()["order"]

    cross = await world.ac.get(ORDERS + "/" + order_a["id"], headers=skey(key_b))
    by_ref = await world.ac.get(ORDERS + "/" + order_a["reference"], headers=skey(key_b))
    missing = await world.ac.get(ORDERS + "/no-existe", headers=skey(key_b))
    assert cross.status_code == by_ref.status_code == 404
    assert cross.json() == {"error": {"code": "NOT_FOUND"}} and cross.text == missing.text == by_ref.text
    assert (await world.ac.get(ORDERS, params={"payment_id": "pi_3NxABC"}, headers=skey(key_b))).json() == {"orders": []}


async def test_chat_orders_are_not_reachable_through_the_integration(world, emit):
    key = await _key(world)
    created = await world.ac.post(
        "/api/v1/orders", json={"type": "t", "title": "manual"}, headers=bearer(world.users["client_ana"])
    )
    assert created.status_code == 201
    order = created.json()["order"]
    assert order["source"] == "chat" and order["payment_id"] is None and order["customer_email"] is None
    assert order["reference"] == "ORD-" + order["id"][:8].upper()
    # Las ordenes del chat tambien se consultan por id con la clave del mismo proyecto (misma tabla, mismo filtro)
    assert (await world.ac.get(ORDERS, params={"payment_id": "x"}, headers=skey(key))).json() == {"orders": []}


async def test_public_api_key_cannot_create_paid_orders(world, emit):
    for token in ("sproj_key_a", "sk_live_" + "a" * 43):
        resp = await _post(world, token)
        assert resp.status_code == 401
    assert await world.sql("SELECT id FROM orders") == []


# ---------------------------------------------------------------------------
# Migracion 012
# ---------------------------------------------------------------------------

MIGRATIONS_DIR = Path(database.__file__).resolve().parent.parent / "migrations"


@pytest.fixture
async def conn(monkeypatch):
    connection = await aiosqlite.connect(":memory:")
    await connection.execute("PRAGMA foreign_keys=ON")

    async def fake_get_db():
        return connection

    monkeypatch.setattr(database, "get_db", fake_get_db)
    yield connection
    await connection.close()


async def _apply_until(connection, last_file):
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        await connection.executescript(path.read_text(encoding="utf-8"))
        if path.name == last_file:
            break
    await connection.commit()


async def _info(connection, table):
    async with connection.execute("PRAGMA table_info(" + table + ")") as cur:
        return {row[1]: row for row in await cur.fetchall()}


async def test_migration_012_keeps_existing_orders_and_is_idempotent(conn):
    await _apply_until(conn, "011_account_creations_uuid.sql")
    assert (await _info(conn, "orders"))["client_id"][3] == 1  # NOT NULL antes de la 012
    await conn.execute("INSERT INTO projects (id, name, slug, api_key) VALUES ('p1', 'P', 'p', 'k')")
    await conn.execute("INSERT INTO users (id, project_id, email, username, password, role) VALUES ('c1', 'p1', 'a@a.com', 'a', 'x', 'client')")
    await conn.execute(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id, agent_id, created_at, updated_at)"
        " VALUES ('o1', 'p1', 'purchase', 'Vieja', '{\"_seed\": \"orders-v1\"}', 'taken', 'c1', NULL, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')"
    )
    await conn.commit()

    await database.run_migrations()
    await database.run_migrations()  # la segunda vez se omite

    info = await _info(conn, "orders")
    assert info["client_id"][3] == 0  # ahora admite NULL
    assert {"source", "payment_id", "external_order_id", "customer_email", "customer_name", "customer_external_id",
            "idempotency_key", "idempotency_hash"} <= set(info)
    assert "external_ref" not in info
    async with conn.execute("SELECT id, title, details, status, client_id, created_at, updated_at, source, payment_id FROM orders") as cur:
        rows = [tuple(r) for r in await cur.fetchall()]
    assert rows == [("o1", "Vieja", '{"_seed": "orders-v1"}', "taken", "c1", "2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z", "chat", None)]

    async with conn.execute("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='orders'") as cur:
        names = {r[0] for r in await cur.fetchall()}
    assert {"idx_orders_project", "idx_orders_project_created", "idx_orders_project_payment", "idx_orders_project_email",
            "uq_orders_idem"} <= names
    assert "uq_orders_external_ref" not in names
    async with conn.execute("SELECT name FROM sqlite_master WHERE name IN ('orders_new')") as cur:
        assert await cur.fetchone() is None
    assert "key_hash" in await _info(conn, "project_server_keys")

    # payment_id NO es unico (lo trae el cliente); solo la Idempotency-Key lo es, por proyecto y cuando existe
    insert = "INSERT INTO orders (id, project_id, type, title, payment_id, idempotency_key) VALUES (?, 'p1', 't', 'T', ?, ?)"
    await conn.execute(insert, ("n1", "X", None))
    await conn.execute(insert, ("n2", "X", None))
    await conn.execute(insert, ("n3", "X", "K"))
    with pytest.raises(sqlite3.IntegrityError):
        await conn.execute(insert, ("n4", "Y", "K"))


async def test_migration_012_on_fresh_database_twice(conn):
    await database.run_migrations()
    await database.run_migrations()
    assert (await _info(conn, "orders"))["client_id"][3] == 0
    assert "revoked_at" in await _info(conn, "project_server_keys")
