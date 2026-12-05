"""
Aislamiento extremo a extremo entre proyectos (b21 seccion 7b): dos proyectos, cada uno con admin, agente, cliente y clave de
servidor, y ordenes en ambos con el MISMO payment.id, el MISMO Idempotency-Key y el MISMO correo de comprador.
"""
from unittest.mock import AsyncMock

import pytest

import app.api.v1.orders as orders_module
from app.sockets.rooms import validate_room_access
from app.database import get_db
from intake_world import BASE, bearer, body, skey, world  # noqa: F401  (fixture)

ORDERS = BASE + "/orders"


@pytest.fixture
def emit(monkeypatch):
    mock = AsyncMock()
    monkeypatch.setattr(orders_module.sio, "emit", mock)
    return mock


async def _setup(world):
    keys = {"a": (await world.make_key(admin="admin_a"))["key"], "b": (await world.make_key(admin="admin_b"))["key"]}
    orders = {}
    for project, key in keys.items():
        for n in (1, 2):
            resp = await world.ac.post(
                ORDERS, json=body(title="Orden %s%d" % (project, n)), headers=skey(key, **{"Idempotency-Key": "K%d" % n})
            )
            assert resp.status_code == 201, resp.text
            orders[project + str(n)] = resp.json()["order"]
    return keys, orders


async def test_same_payment_id_idempotency_key_and_email_create_independent_orders(world, emit):
    keys, orders = await _setup(world)
    assert len({o["id"] for o in orders.values()}) == 4
    assert {orders["a1"]["project_id"], orders["a2"]["project_id"]} == {"proj-a"}
    assert {orders["b1"]["project_id"], orders["b2"]["project_id"]} == {"proj-b"}
    assert orders["b1"]["payment_id"] == orders["a1"]["payment_id"]
    # Ninguna orden por endpoint se vincula a una cuenta de chat (el correo no esta verificado)
    assert orders["a1"]["client_id"] is None and orders["b1"]["client_id"] is None
    # Los mismos Idempotency-Key en cada proyecto son reintentos solo dentro de su proyecto
    for project in ("a", "b"):
        again = await world.ac.post(
            ORDERS, json=body(title="Orden %s1" % project), headers=skey(keys[project], **{"Idempotency-Key": "K1"})
        )
        assert again.status_code == 200 and again.json()["order"]["id"] == orders[project + "1"]["id"]


async def test_server_key_never_reads_or_finds_other_project_orders(world, emit):
    keys, orders = await _setup(world)
    for mine, theirs in (("a", "b"), ("b", "a")):
        key = keys[mine]
        my_project = "proj-" + mine
        other_project = "proj-" + theirs
        for victim in (orders[theirs + "1"], orders[theirs + "2"]):
            by_id = await world.ac.get(ORDERS + "/" + victim["id"], headers=skey(key))
            by_ref = await world.ac.get(ORDERS + "/" + victim["reference"], headers=skey(key))
            assert by_id.status_code == by_ref.status_code == 404
            assert by_id.json() == {"error": {"code": "NOT_FOUND"}}
        listing = await world.ac.get(ORDERS, params={"payment_id": "pi_3NxABC"}, headers=skey(key))
        assert {o["id"] for o in listing.json()["orders"]} == {orders[mine + "1"]["id"], orders[mine + "2"]["id"]}
        # Un project_id en parametros o cuerpo no elige proyecto: se ignora o se rechaza
        spoof = await world.ac.get(ORDERS, params={"payment_id": "pi_3NxABC", "project_id": other_project}, headers=skey(key))
        assert {o["project_id"] for o in spoof.json()["orders"]} == {my_project}
        extra = await world.ac.post(ORDERS, json=body(project_id=other_project), headers=skey(key))
        assert extra.status_code == 400
    rows = await world.sql("SELECT project_id, title FROM orders")
    assert len(rows) == 4 and all(r["title"].endswith(r["project_id"][-1] + r["title"][-1]) for r in rows)


async def test_staff_jwt_of_one_project_cannot_touch_the_other(world, emit):
    _keys, orders = await _setup(world)
    for staff, theirs in (("agent_a", "b"), ("admin_a", "b"), ("agent_b", "a"), ("admin_b", "a")):
        headers = bearer(world.users[staff])
        mine = "a" if theirs == "b" else "b"
        listing = (await world.ac.get("/api/v1/orders", headers=headers)).json()["orders"]
        assert {o["project_id"] for o in listing} == {"proj-" + mine} and len(listing) == 2
        victim = orders[theirs + "1"]["id"]
        assert (await world.ac.get("/api/v1/orders/" + victim, headers=headers)).status_code == 404
        assert (await world.ac.patch("/api/v1/orders/" + victim, json={"status": "active"}, headers=headers)).status_code == 404
        assert (await world.ac.delete("/api/v1/orders/" + victim, headers=headers)).status_code in (403, 404)
        victim_client = "client_b" if theirs == "b" else "client_ana"
        filtered = await world.ac.get("/api/v1/orders", params={"client_id": victim_client}, headers=headers)
        assert filtered.json()["orders"] == []
    rows = await world.sql("SELECT id, status FROM orders")
    assert len(rows) == 4 and {r["status"] for r in rows} == {"pending"}


async def test_client_sees_only_own_project_orders(world, emit):
    _keys, orders = await _setup(world)
    # Las ordenes por endpoint son de invitado: ningun cliente las ve, ni siquiera con el mismo correo (b21 A1)
    for user in ("client_ana", "client_b"):
        assert (await world.ac.get("/api/v1/orders", headers=bearer(world.users[user]))).json()["orders"] == []
    staff_a = (await world.ac.get("/api/v1/orders", headers=bearer(world.users["agent_a"]))).json()["orders"]
    staff_b = (await world.ac.get("/api/v1/orders", headers=bearer(world.users["agent_b"]))).json()["orders"]
    assert {o["id"] for o in staff_a} == {orders["a1"]["id"], orders["a2"]["id"]}
    assert {o["id"] for o in staff_b} == {orders["b1"]["id"], orders["b2"]["id"]}


async def test_token_with_forged_project_id_is_rejected(world, emit):
    await _setup(world)
    forged = bearer({"id": "admin_a", "project": "proj-b", "role": "admin"})
    assert (await world.ac.get("/api/v1/orders", headers=forged)).status_code == 403
    assert (await world.ac.get(BASE + "/keys", headers=forged)).status_code == 403


async def test_keys_are_scoped_per_project(world, emit):
    keys, _orders = await _setup(world)
    list_a = (await world.ac.get(BASE + "/keys", headers=bearer(world.users["admin_a"]))).json()["keys"]
    list_b = (await world.ac.get(BASE + "/keys", headers=bearer(world.users["admin_b"]))).json()["keys"]
    assert len(list_a) == len(list_b) == 1 and list_a[0]["id"] != list_b[0]["id"]
    assert (await world.ac.delete(BASE + "/keys/" + list_b[0]["id"], headers=bearer(world.users["admin_a"]))).status_code == 404
    assert (await world.ac.get(ORDERS, params={"payment_id": "pi_3NxABC"}, headers=skey(keys["b"]))).status_code == 200


async def test_revoked_key_and_inactive_project_open_nothing_not_even_reads(world, emit):
    keys, orders = await _setup(world)
    key_a = (await world.ac.get(BASE + "/keys", headers=bearer(world.users["admin_a"]))).json()["keys"][0]["id"]
    await world.ac.delete(BASE + "/keys/" + key_a, headers=bearer(world.users["admin_a"]))
    await world.exec("UPDATE projects SET is_active = 0 WHERE id = 'proj-b'")
    for key in (keys["a"], keys["b"]):
        for path, params in ((ORDERS + "/" + orders["a1"]["id"], {}), (ORDERS, {"payment_id": "pi_3NxABC"})):
            resp = await world.ac.get(path, params=params, headers=skey(key))
            assert resp.status_code == 401 and resp.json() == {"error": {"code": "AUTH_TOKEN_INVALID"}}


async def test_events_go_only_to_the_namespace_and_room_of_the_project(world, emit):
    keys, _orders = await _setup(world)
    assert emit.await_count == 4
    seen = {}
    for call in emit.await_args_list:
        args, kwargs = call
        assert args[0] == "order:updated" and args[1]["action"] == "created" and kwargs["room"] == "orders:board"
        seen.setdefault(kwargs["namespace"], set()).add(args[1]["order"]["project_id"])
    # Namespace = api_key del proyecto: cada uno solo recibe ordenes de su proyecto
    assert seen == {"/sproj_key_a": {"proj-a"}, "/sproj_key_b": {"proj-b"}}

    emit.reset_mock()
    agent = bearer(world.users["agent_a"])
    order_a = (await world.ac.get("/api/v1/orders", headers=agent)).json()["orders"][0]
    await world.ac.patch("/api/v1/orders/" + order_a["id"], json={"status": "active"}, headers=agent)
    args, kwargs = emit.await_args
    assert kwargs["namespace"] == "/sproj_key_a" and args[1]["order"]["project_id"] == "proj-a"
    assert args[1]["action"] == "updated"

    # Un reintento idempotente no emite nada a nadie
    emit.reset_mock()
    await world.ac.post(ORDERS, json=body(title="Orden a1"), headers=skey(keys["a"], **{"Idempotency-Key": "K1"}))
    emit.assert_not_awaited()


async def test_orders_board_room_is_staff_only(world, emit):
    # Los rooms viven dentro del namespace del proyecto (el namespace es el api_key): un socket de B jamas comparte room con A.
    # Aqui se comprueba la regla de acceso al room dentro de cada proyecto: solo agent y admin.
    db = await get_db()
    for project in ("proj-a", "proj-b"):
        assert await validate_room_access(project, "u", "agent", "orders:board", db) is True
        assert await validate_room_access(project, "u", "admin", "orders:board", db) is True
        assert await validate_room_access(project, "u", "client", "orders:board", db) is False
