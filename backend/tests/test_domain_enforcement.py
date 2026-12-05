"""
b23 T5: con `enforce_domain = 1` el dominio tambien se exige en login, registro y handshake de sockets (helper unico en
`core/domain.py`). Con `0` solo cuenta la api_key. El rechazo es identico al de una api_key invalida.
Bases temporales via el mundo de pruebas de intake (dos proyectos).
"""
import json
from typing import Any, Dict, Optional

import pytest

from app.config import settings
from app.core import rate_limit, security_events
from app.core.auth import create_access_token, hash_password
from app.core.domain import (
    domain_allowed,
    enforce_project_domain,
    extract_environ_domain,
)
from app.database import get_db
from app.sockets import events
from intake_world import KEY_A, KEY_B, PA, PB, world  # noqa: F401  (fixture)

LOGIN = "/api/v1/auth/login"
REGISTER = "/api/v1/auth/register"
VERIFY = "/api/v1/projects/verify"
SITE = "https://site.example"
EVIL = "https://evil.example"
PASSWORD = "supersecret123"
REJECTED = {"error": {"code": "AUTH_INVALID_CREDENTIALS"}}


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    rate_limit._buckets.clear()
    monkeypatch.setattr(settings, "REGISTER_CAPTCHA_ENABLED", False)
    yield
    rate_limit._buckets.clear()


async def _prepare(world, domain: Optional[str] = "site.example", enforce: int = 1, project: str = PA) -> None:
    db = await get_db()
    await db.execute("UPDATE projects SET domain = ?, enforce_domain = ? WHERE id = ?", (domain, enforce, project))
    await db.execute("UPDATE users SET password = ?, email = id || '@example.com' WHERE id IN ('admin_a', 'admin_b')", (hash_password(PASSWORD),))
    await db.commit()


def _login_body(key: str = KEY_A, email: str = "admin_a@example.com") -> Dict[str, str]:
    return {"email": email, "password": PASSWORD, "api_key": key}


_counter = {"n": 0}


def _register_body(key: str = KEY_A) -> Dict[str, str]:
    _counter["n"] += 1
    n = _counter["n"]
    return {"email": "new%d@example.com" % n, "username": "newuser%d" % n, "password": PASSWORD, "api_key": key}


async def _domain_of(project: str = PA) -> Optional[str]:
    db = await get_db()
    async with db.execute("SELECT domain FROM projects WHERE id = ?", (project,)) as cur:
        return (await cur.fetchone())["domain"]


# ---------------------------------------------------------------------------
# Helper unico
# ---------------------------------------------------------------------------

def test_domain_allowed_rules():
    strict = {"domain": "site.example", "enforce_domain": 1}
    assert domain_allowed(strict, "site.example") is True
    assert domain_allowed(strict, "evil.example") is False
    assert domain_allowed(strict, None) is False
    assert domain_allowed({"domain": None, "enforce_domain": 1}, "site.example") is False  # sin dominio enlazado: nunca se enlaza aqui
    assert domain_allowed({"domain": "site.example"}, "evil.example") is False  # ausente cuenta como estricto
    off = {"domain": "site.example", "enforce_domain": 0}
    assert domain_allowed(off, "evil.example") is True and domain_allowed(off, None) is True
    assert domain_allowed({"domain": None, "enforce_domain": 0}, None) is True


def test_extract_environ_domain():
    assert extract_environ_domain({"HTTP_ORIGIN": "https://site.example:8443"}) == "site.example"
    assert extract_environ_domain({"HTTP_REFERER": "https://site.example/page?x=1"}) == "site.example"
    assert extract_environ_domain({"HTTP_ORIGIN": "https://a.example", "HTTP_REFERER": "https://b.example/"}) == "a.example"
    assert extract_environ_domain({}) is None
    assert extract_environ_domain({"HTTP_ORIGIN": "null"}) is None
    assert extract_environ_domain({"HTTP_ORIGIN": ""}) is None
    assert extract_environ_domain(None) is None


# ---------------------------------------------------------------------------
# Login y registro con enforce_domain = 1
# ---------------------------------------------------------------------------

async def test_login_and_register_with_the_project_domain_are_allowed(world):
    await _prepare(world)
    ok = await world.ac.post(LOGIN, json=_login_body(), headers={"Origin": SITE})
    assert ok.status_code == 200 and ok.json()["project_id"] == PA
    reg = await world.ac.post(REGISTER, json=_register_body(), headers={"Origin": SITE})
    assert reg.status_code == 201
    # el Referer hace de respaldo cuando no hay Origin
    via_referer = await world.ac.post(LOGIN, json=_login_body(), headers={"Referer": SITE + "/app/page"})
    assert via_referer.status_code == 200


async def test_another_domain_is_rejected_in_login_and_register(world):
    await _prepare(world)
    login = await world.ac.post(LOGIN, json=_login_body(), headers={"Origin": EVIL})
    assert login.status_code == 401 and login.json() == REJECTED
    reg = await world.ac.post(REGISTER, json=_register_body(), headers={"Origin": EVIL})
    assert reg.status_code == 401 and reg.json() == REJECTED
    assert await world.sql("SELECT id FROM users WHERE username LIKE 'newuser%'") == []


async def test_a_request_without_origin_or_referer_is_rejected(world):
    await _prepare(world)
    login = await world.ac.post(LOGIN, json=_login_body())
    reg = await world.ac.post(REGISTER, json=_register_body())
    assert login.status_code == 401 and login.json() == REJECTED
    assert reg.status_code == 401 and reg.json() == REJECTED
    assert await world.sql("SELECT id FROM users WHERE username LIKE 'newuser%'") == []


async def test_all_rejections_are_identical_to_an_invalid_api_key(world):
    await _prepare(world)
    for url, make in ((LOGIN, _login_body), (REGISTER, _register_body)):
        wrong_domain = await world.ac.post(url, json=make(), headers={"Origin": EVIL})
        no_origin = await world.ac.post(url, json=make())
        bad_key = await world.ac.post(url, json=make("sproj_nope"), headers={"Origin": SITE})
        responses = [wrong_domain, no_origin, bad_key]
        assert {r.status_code for r in responses} == {401}
        assert {json.dumps(r.json(), sort_keys=True) for r in responses} == {json.dumps(REJECTED, sort_keys=True)}
        assert {r.headers.get("content-type") for r in responses} == {"application/json"}
        assert len({r.headers.get("content-length") for r in responses}) == 1
        assert not any(r.headers.get("set-cookie") for r in responses)


async def test_a_project_without_a_bound_domain_is_not_bound_by_login_or_register(world):
    await _prepare(world, domain=None)
    login = await world.ac.post(LOGIN, json=_login_body(), headers={"Origin": SITE})
    reg = await world.ac.post(REGISTER, json=_register_body(), headers={"Origin": SITE})
    assert login.status_code == 401 and reg.status_code == 401
    assert await _domain_of() is None  # solo /projects/verify y /setup enlazan


async def test_verify_binds_and_then_login_works(world):
    await _prepare(world, domain=None)
    verify = await world.ac.get(VERIFY, params={"api_key": KEY_A}, headers={"Origin": SITE})
    assert verify.status_code == 200 and verify.json()["status"] == "ready"
    assert await _domain_of() == "site.example"
    assert (await world.ac.post(LOGIN, json=_login_body(), headers={"Origin": SITE})).status_code == 200
    other = await world.ac.get(VERIFY, params={"api_key": KEY_A}, headers={"Origin": EVIL})
    assert other.json()["status"] == "domain_mismatch"


# ---------------------------------------------------------------------------
# enforce_domain = 0
# ---------------------------------------------------------------------------

async def test_with_the_switch_off_any_origin_or_none_is_allowed_and_domain_is_not_written(world):
    await _prepare(world, domain=None, enforce=0)
    for headers in ({"Origin": EVIL}, {"Origin": SITE}, {}):
        assert (await world.ac.post(LOGIN, json=_login_body(), headers=headers)).status_code == 200
    # el registro tiene su propio limite por IP y minuto: dos altas bastan
    for headers in ({"Origin": EVIL}, {}):
        assert (await world.ac.post(REGISTER, json=_register_body(), headers=headers)).status_code == 201
    assert await _domain_of() is None
    # con dominio ya enlazado tampoco se compara ni se cambia
    await _prepare(world, domain="site.example", enforce=0)
    assert (await world.ac.post(LOGIN, json=_login_body(), headers={"Origin": EVIL})).status_code == 200
    assert await _domain_of() == "site.example"


async def test_turning_the_switch_off_and_on_only_affects_new_logins(world):
    await _prepare(world)
    assert (await world.ac.post(LOGIN, json=_login_body())).status_code == 401
    db = await get_db()
    await db.execute("UPDATE projects SET enforce_domain = 0 WHERE id = ?", (PA,))
    await db.commit()
    first = await world.ac.post(LOGIN, json=_login_body())
    assert first.status_code == 200
    await db.execute("UPDATE projects SET enforce_domain = 1 WHERE id = ?", (PA,))
    await db.commit()
    # el JWT ya emitido sigue valiendo: el proyecto sale del token, no se revalida dominio
    me = await world.ac.get("/api/v1/projects/me", headers={"Authorization": "Bearer " + first.json()["access_token"]})
    assert me.status_code == 200
    assert (await world.ac.post(LOGIN, json=_login_body())).status_code == 401


async def test_projects_are_isolated_from_each_other(world):
    await _prepare(world, domain="site.example", enforce=1, project=PA)
    await _prepare(world, domain=None, enforce=0, project=PB)
    assert (await world.ac.post(LOGIN, json=_login_body(KEY_A), headers={"Origin": EVIL})).status_code == 401
    assert (await world.ac.post(LOGIN, json=_login_body(KEY_B, "admin_b@example.com"), headers={"Origin": EVIL})).status_code == 200
    # cambiar el interruptor del proyecto A no toca a B
    db = await get_db()
    await db.execute("UPDATE projects SET enforce_domain = 0 WHERE id = ?", (PA,))
    await db.commit()
    assert (await world.ac.post(LOGIN, json=_login_body(KEY_A), headers={"Origin": EVIL})).status_code == 200
    assert await _domain_of(PB) is None


async def test_integrations_and_setup_are_not_affected(world):
    await _prepare(world, domain="site.example", enforce=1)
    key = await world.make_key()
    from intake_world import BASE, body, skey

    created = await world.ac.post(BASE + "/orders", json=body(), headers=skey(key["key"], **{"Idempotency-Key": "d-1"}))
    assert created.status_code == 201, created.text
    with_origin = await world.ac.post(BASE + "/orders", json=body(), headers=skey(key["key"], Origin=EVIL))
    assert with_origin.status_code == 403  # las claves de servidor siguen rechazando Origin, como antes


# ---------------------------------------------------------------------------
# Evento domain_mismatch
# ---------------------------------------------------------------------------

async def test_mismatch_is_audited_aggregated_without_storing_the_received_domain(world):
    await _prepare(world)
    for _ in range(3):
        await world.ac.post(LOGIN, json=_login_body(), headers={"Origin": "https://secret-attacker.example"})
    await world.ac.post(REGISTER, json=_register_body(), headers={"Origin": "https://secret-attacker.example"})
    db = await get_db()
    await security_events.flush_pending(db)
    rows = await world.sql("SELECT kind, severity, ip, payload FROM security_events WHERE kind = 'domain_mismatch' ORDER BY rowid")
    assert len(rows) == 2  # una fila por (ip, superficie) y hora
    payloads = [json.loads(r["payload"]) for r in rows]
    assert {p["scope"] for p in payloads} == {"login", "register"}
    login_row = next(p for p in payloads if p["scope"] == "login")
    assert login_row["hits"] == 3 and login_row["project_id"] == PA
    assert all(r["severity"] == "warning" for r in rows)
    dump = json.dumps([dict(r) for r in rows])
    assert "secret-attacker" not in dump and "site.example" not in dump
    assert security_events.KIND_DOMAIN_MISMATCH == "domain_mismatch"


async def test_allowed_requests_and_disabled_projects_write_no_event(world):
    await _prepare(world)
    await world.ac.post(LOGIN, json=_login_body(), headers={"Origin": SITE})
    await _prepare(world, enforce=0)
    await world.ac.post(LOGIN, json=_login_body(), headers={"Origin": EVIL})
    assert await world.sql("SELECT id FROM security_events WHERE kind = 'domain_mismatch'") == []


async def test_an_unknown_api_key_writes_no_domain_event(world):
    await world.ac.post(LOGIN, json=_login_body("sproj_nope"), headers={"Origin": EVIL})
    assert await world.sql("SELECT id FROM security_events WHERE kind = 'domain_mismatch'") == []


# ---------------------------------------------------------------------------
# Handshake de Socket.IO
# ---------------------------------------------------------------------------

class _FakeSio:
    def __init__(self) -> None:
        self.emitted = []
        self.entered = []
        self.session = None

    async def emit(self, event, data, **kwargs):
        self.emitted.append((event, data, kwargs))

    async def save_session(self, sid, session, namespace=None):
        self.session = session

    async def enter_room(self, sid, room, namespace=None):
        self.entered.append(room)


def _token(user: str = "client_ana", project: str = PA, role: str = "client") -> str:
    return create_access_token({"sub": user, "project_id": project, "role": role}, 15)


async def _connect(monkeypatch, key: str, environ: Dict[str, Any], project: str = PA) -> Any:
    fake = _FakeSio()
    monkeypatch.setattr(events, "sio", fake)
    monkeypatch.setattr(events, "schedule_expiry", lambda *a, **k: None)
    accepted = await events.on_connect("/" + key, "sid-1", environ, {"token": _token(project=project)})
    events._connected.pop("/" + key, None)
    return accepted, fake


async def test_socket_handshake_with_the_project_domain_is_accepted(world, monkeypatch):
    await _prepare(world)
    accepted, fake = await _connect(monkeypatch, KEY_A, {"HTTP_ORIGIN": SITE})
    assert accepted is True and "user:client_ana" in fake.entered
    accepted, _ = await _connect(monkeypatch, KEY_A, {"HTTP_REFERER": SITE + "/x"})
    assert accepted is True


async def test_socket_handshake_rejections_look_like_an_invalid_key(world, monkeypatch):
    await _prepare(world)
    wrong, fake_wrong = await _connect(monkeypatch, KEY_A, {"HTTP_ORIGIN": EVIL})
    none, fake_none = await _connect(monkeypatch, KEY_A, {})
    bad_key, fake_bad = await _connect(monkeypatch, "sproj_nope", {"HTTP_ORIGIN": SITE})
    assert wrong is False and none is False and bad_key is False
    for fake in (fake_wrong, fake_none, fake_bad):
        assert [(e, d) for e, d, _k in fake.emitted] == [("error", {"code": "PROJECT_NOT_FOUND"})]
        assert fake.entered == [] and fake.session is None


async def test_socket_handshake_with_the_switch_off_accepts_any_origin(world, monkeypatch):
    await _prepare(world, domain=None, enforce=0)
    for environ in ({"HTTP_ORIGIN": EVIL}, {}):
        accepted, _ = await _connect(monkeypatch, KEY_A, environ)
        assert accepted is True
    assert await _domain_of() is None


async def test_socket_handshake_of_a_project_without_bound_domain_is_rejected_and_not_bound(world, monkeypatch):
    await _prepare(world, domain=None)
    accepted, _ = await _connect(monkeypatch, KEY_A, {"HTTP_ORIGIN": SITE})
    assert accepted is False and await _domain_of() is None


async def test_socket_mismatch_is_audited_by_ip_with_trusted_proxy_rules(world, monkeypatch):
    await _prepare(world)
    environ = {
        "HTTP_ORIGIN": "https://secret-attacker.example", "HTTP_X_FORWARDED_FOR": "203.0.113.9",
        "asgi.scope": {"client": ("127.0.0.1", 5000)},
    }
    await _connect(monkeypatch, KEY_A, environ)
    db = await get_db()
    await security_events.flush_pending(db)
    rows = await world.sql("SELECT ip, payload FROM security_events WHERE kind = 'domain_mismatch'")
    assert len(rows) == 1 and rows[0]["ip"] == "203.0.113.9"
    assert json.loads(rows[0]["payload"])["scope"] == "socket"
    assert "secret-attacker" not in rows[0]["payload"]
    # un peer que no es proxy de confianza no puede falsear la IP con la cabecera
    public = {"HTTP_ORIGIN": EVIL, "HTTP_X_FORWARDED_FOR": "203.0.113.50", "asgi.scope": {"client": ("198.51.100.7", 5000)}}
    await _connect(monkeypatch, KEY_A, public)
    await security_events.flush_pending(db)
    ips = {r["ip"] for r in await world.sql("SELECT ip FROM security_events WHERE kind = 'domain_mismatch'")}
    assert ips == {"203.0.113.9", "198.51.100.7"}


async def test_enforce_project_domain_never_writes_domain(world):
    await _prepare(world, domain=None)
    db = await get_db()
    project = {"id": PA, "domain": None, "enforce_domain": 1}
    assert await enforce_project_domain(db, project, "site.example", "1.2.3.4", "login") is False
    assert await _domain_of() is None
