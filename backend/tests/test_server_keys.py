"""
Claves de servidor (b21): gestion por el admin y defensas de la autenticacion server a server.
"""
import json
import logging

from app.core import rate_limit, security_events
from app.core.server_keys import hash_key
from app.database import get_db
from intake_world import BASE, KEY_A, bearer, body, skey, world  # noqa: F401  (fixture)

ORDERS = BASE + "/orders"


# ---------------------------------------------------------------------------
# Gestion de claves
# ---------------------------------------------------------------------------

async def test_admin_creates_key_shown_once_and_list_has_only_prefix(world):
    created = await world.make_key(label="Tienda web", ips=["203.0.113.7"])
    key = created["key"]
    assert key.startswith("sk_live_") and len(key) >= 40
    assert created["key_prefix"] == key[:12]
    assert created["allowed_ips"] == ["203.0.113.7"]

    listing = await world.ac.get(BASE + "/keys", headers=bearer(world.users["admin_a"]))
    assert listing.status_code == 200
    assert key not in listing.text
    item = listing.json()["keys"][0]
    assert set(item) == {"id", "label", "key_prefix", "allowed_ips", "created_at", "last_used_at", "revoked_at"}
    assert item["key_prefix"] == key[:12] and item["revoked_at"] is None

    # En la base solo vive el hash
    rows = await world.sql("SELECT key_hash, key_prefix FROM project_server_keys")
    assert rows[0]["key_hash"] == hash_key(key)
    assert key not in json.dumps(rows)


async def test_create_response_is_not_cacheable(world):
    resp = await world.ac.post(BASE + "/keys", json={"label": "x"}, headers=bearer(world.users["admin_a"]))
    assert resp.headers["cache-control"] == "no-store"


async def test_agent_and_client_cannot_manage_keys(world):
    for user in ("agent_a", "client_ana"):
        headers = bearer(world.users[user])
        assert (await world.ac.post(BASE + "/keys", json={"label": "x"}, headers=headers)).status_code == 403
        assert (await world.ac.get(BASE + "/keys", headers=headers)).status_code == 403
        assert (await world.ac.delete(BASE + "/keys/abc", headers=headers)).status_code == 403
    assert (await world.ac.get(BASE + "/keys")).status_code == 401


async def test_maximum_five_active_keys_and_revoked_ones_free_a_slot(world):
    keys = [await world.make_key(label="k%d" % i) for i in range(5)]
    over = await world.ac.post(BASE + "/keys", json={"label": "sexta"}, headers=bearer(world.users["admin_a"]))
    assert over.status_code == 409 and over.json() == {"error": {"code": "LIMIT_REACHED"}}

    assert (await world.ac.delete(BASE + "/keys/" + keys[0]["id"], headers=bearer(world.users["admin_a"]))).status_code == 204
    assert (await world.ac.post(BASE + "/keys", json={"label": "otra"}, headers=bearer(world.users["admin_a"]))).status_code == 201
    # El limite es por proyecto: el otro proyecto no se ve afectado
    assert (await world.ac.post(BASE + "/keys", json={"label": "b"}, headers=bearer(world.users["admin_b"]))).status_code == 201


async def test_revoke_keeps_the_row_and_blocks_the_key(world):
    created = await world.make_key()
    headers = bearer(world.users["admin_a"])
    assert (await world.ac.delete(BASE + "/keys/" + created["id"], headers=headers)).status_code == 204
    assert (await world.ac.delete(BASE + "/keys/" + created["id"], headers=headers)).status_code == 204  # idempotente

    item = (await world.ac.get(BASE + "/keys", headers=headers)).json()["keys"][0]
    assert item["revoked_at"] is not None
    resp = await world.ac.post(ORDERS, json=body(), headers=skey(created["key"]))
    assert resp.status_code == 401


async def test_admin_cannot_revoke_a_key_of_another_project(world):
    created = await world.make_key(admin="admin_a")
    resp = await world.ac.delete(BASE + "/keys/" + created["id"], headers=bearer(world.users["admin_b"]))
    assert resp.status_code == 404 and resp.json() == {"error": {"code": "NOT_FOUND"}}
    assert (await world.sql("SELECT revoked_at FROM project_server_keys"))[0]["revoked_at"] is None
    assert (await world.ac.get(BASE + "/keys", headers=bearer(world.users["admin_b"]))).json() == {"keys": []}


async def test_key_validation(world):
    headers = bearer(world.users["admin_a"])
    bad = [
        {},
        {"label": ""},
        {"label": "x" * 61},
        {"label": "ok", "allowed_ips": ["10.0.0.0/24"]},
        {"label": "ok", "allowed_ips": ["no-es-ip"]},
        {"label": "ok", "allowed_ips": ["10.0.0.%d" % i for i in range(21)]},
        {"label": "ok", "extra": 1},
    ]
    for payload in bad:
        resp = await world.ac.post(BASE + "/keys", json=payload, headers=headers)
        assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}, payload
    ipv6 = await world.ac.post(BASE + "/keys", json={"label": "v6", "allowed_ips": ["2001:DB8::1", "::ffff:1.2.3.4"]}, headers=headers)
    assert ipv6.status_code == 201 and ipv6.json()["allowed_ips"] == ["2001:db8::1", "1.2.3.4"]


async def test_create_and_revoke_leave_security_events_without_the_key(world):
    created = await world.make_key()
    await world.ac.delete(BASE + "/keys/" + created["id"], headers=bearer(world.users["admin_a"]))
    events = await security_events.list_events(await get_db())
    kinds = {e["kind"] for e in events}
    assert {"server_key_created", "server_key_revoked"} <= kinds
    assert created["key"] not in json.dumps(events)
    assert all(e["payload"]["key_prefix"] == created["key_prefix"] for e in events)


# ---------------------------------------------------------------------------
# Autenticacion server a server
# ---------------------------------------------------------------------------

async def _assert_generic_401(resp):
    assert resp.status_code == 401
    assert resp.json() == {"error": {"code": "AUTH_TOKEN_INVALID"}}


async def test_every_bad_credential_answers_the_same(world):
    created = await world.make_key()
    revoked = await world.make_key(label="vieja")
    await world.ac.delete(BASE + "/keys/" + revoked["id"], headers=bearer(world.users["admin_a"]))
    key_b = await world.make_key(admin="admin_b")
    await world.exec("UPDATE projects SET is_active = 0 WHERE id = 'proj-b'")

    responses = [
        await world.ac.post(ORDERS, json=body()),                                           # sin cabecera
        await world.ac.post(ORDERS, json=body(), headers={"Authorization": "Basic abc"}),   # esquema malo
        await world.ac.post(ORDERS, json=body(), headers=skey("sproj_" + "a" * 40)),        # formato malo
        await world.ac.post(ORDERS, json=body(), headers=skey("sk_live_" + "a" * 43)),      # inexistente
        await world.ac.post(ORDERS, json=body(), headers=skey(revoked["key"])),             # revocada
        await world.ac.post(ORDERS, json=body(), headers=skey(key_b["key"])),               # proyecto inactivo
    ]
    for resp in responses:
        await _assert_generic_401(resp)
    assert len({r.text for r in responses}) == 1
    # La clave valida si funciona
    assert (await world.ac.post(ORDERS, json=body(), headers=skey(created["key"]))).status_code == 201


async def test_request_with_origin_is_forbidden_even_with_a_valid_key(world):
    created = await world.make_key()
    resp = await world.ac.post(ORDERS, json=body(), headers=skey(created["key"], Origin="https://tienda.com"))
    assert resp.status_code == 403 and resp.json() == {"error": {"code": "SERVER_KEY_IN_BROWSER"}}
    assert await world.sql("SELECT id FROM orders") == []


async def test_allowed_ips(world):
    created = await world.make_key(ips=["203.0.113.7"])
    denied = await world.ac.post(ORDERS, json=body(), headers=skey(created["key"]))  # 127.0.0.1
    assert denied.status_code == 403 and denied.json() == {"error": {"code": "IP_NOT_ALLOWED"}}
    ok = await world.ac.post(ORDERS, json=body(), headers=skey(created["key"], **{"CF-Connecting-IP": "203.0.113.7"}))
    assert ok.status_code == 201
    kinds = [e["kind"] for e in await security_events.list_events(await get_db())]
    assert "server_key_ip_denied" in kinds


async def test_rate_limit_per_key_answers_429_with_retry_after(world):
    created = await world.make_key()
    codes = []
    for i in range(61):
        resp = await world.ac.get(ORDERS + "/nada-%d" % i, headers=skey(created["key"]))
        codes.append(resp.status_code)
    assert codes[:60] == [404] * 60
    assert codes[60] == 429
    last = await world.ac.get(ORDERS + "/x", headers=skey(created["key"]))
    assert last.json() == {"error": {"code": "RATE_LIMITED"}} and last.headers["retry-after"] == "60"


async def test_rate_limit_per_ip_slows_brute_force(world):
    codes = []
    for i in range(22):
        resp = await world.ac.post(ORDERS, json=body(), headers=skey("sk_live_" + ("%043d" % i)))
        codes.append(resp.status_code)
    assert codes[:20] == [401] * 20
    assert codes[20] == 429
    assert "retry-after" in (await world.ac.post(ORDERS, json=body())).headers
    # Otra IP no queda bloqueada
    other = await world.ac.post(ORDERS, json=body(), headers={"CF-Connecting-IP": "198.51.100.9"})
    assert other.status_code == 401


async def test_invalid_attempts_are_aggregated_security_events_with_prefix_only(world):
    attempt = "sk_live_" + "Z" * 43
    for _ in range(3):
        await world.ac.post(ORDERS, json=body(), headers=skey(attempt))
    events = await security_events.list_events(await get_db(), kind="server_key_invalid")
    assert len(events) == 1
    assert events[0]["payload"]["hits"] == 3 and events[0]["payload"]["key_prefix"] == attempt[:12]
    assert events[0]["ip"] == "127.0.0.1"
    assert attempt not in json.dumps(events)


async def test_key_never_appears_in_logs_events_or_later_responses(world, caplog):
    caplog.set_level(logging.DEBUG)
    created = await world.make_key()
    key = created["key"]
    first = await world.ac.post(ORDERS, json=body(), headers=skey(key))
    await world.ac.post(ORDERS, json=body(), headers=skey(key))
    await world.ac.get(ORDERS + "/pi_3NxABC", headers=skey(key))
    await world.ac.post(ORDERS, json=body(), headers=skey(key + "x"))
    listing = await world.ac.get(BASE + "/keys", headers=bearer(world.users["admin_a"]))

    assert key not in first.text and key not in listing.text
    assert key not in caplog.text
    assert key not in json.dumps(await world.sql("SELECT * FROM security_events"))
    assert key not in json.dumps(await world.sql("SELECT * FROM orders"))


async def test_last_used_is_updated_at_most_once_per_minute(world):
    created = await world.make_key()
    assert (await world.sql("SELECT last_used_at FROM project_server_keys"))[0]["last_used_at"] is None
    await world.ac.get(ORDERS + "/a", headers=skey(created["key"]))
    first = (await world.sql("SELECT last_used_at FROM project_server_keys"))[0]["last_used_at"]
    assert first is not None
    await world.exec("UPDATE project_server_keys SET last_used_at = 'marca'")
    await world.ac.get(ORDERS + "/b", headers=skey(created["key"]))
    assert (await world.sql("SELECT last_used_at FROM project_server_keys"))[0]["last_used_at"] == "marca"


async def test_orders_endpoint_gets_no_cors_headers(world):
    pre = await world.ac.options(ORDERS, headers={"Origin": "https://evil.test", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in pre.headers
    denied = await world.ac.post(ORDERS, json=body(), headers={"Origin": "https://evil.test"})
    assert denied.status_code == 403 and "access-control-allow-origin" not in denied.headers
    # Los endpoints de claves si los usa el widget: llevan CORS normal
    keys = await world.ac.get(BASE + "/keys", headers=dict(bearer(world.users["admin_a"]), Origin="https://tienda.com"))
    assert keys.headers["access-control-allow-origin"] == "https://tienda.com"
