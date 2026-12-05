"""
b27: modo mantenimiento. Bases temporales via el mundo de pruebas de intake (dos proyectos, usuarios de cada rol).
"""
import json
import time
from typing import Any, Dict, List, Optional

import pytest
from jose import jwt

import app.api.v1.projects as projects_module
import app.sockets.events as events
from app.config import settings
from app.core import maintenance, rate_limit, security_events
from app.core.auth import hash_password
from app.sockets.connections import connected
from intake_world import KEY_A, KEY_B, PA, PB, VALID_BODY, bearer, skey, world  # noqa: F401  (fixture)

PROJECTS = "/api/v1/projects"
PASSWORD = "Passw0rd-123"
ORIGIN = {"Origin": "http://site.example"}


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    rate_limit._buckets.clear()
    monkeypatch.setattr(settings, "REGISTER_CAPTCHA_ENABLED", False)
    yield
    rate_limit._buckets.clear()


def H(world, user: str) -> Dict[str, str]:
    return bearer(world.users[user])


def token(world, user: str, iat: Optional[int] = None, with_iat: bool = True) -> Dict[str, str]:
    """Bearer con `iat` explicito (o sin `iat`)."""
    data: Dict[str, Any] = {
        "sub": user, "project_id": world.users[user]["project"], "role": world.users[user]["role"],
        "exp": int(time.time()) + 900,
    }
    if with_iat:
        data["iat"] = int(time.time()) if iat is None else iat
    return {"Authorization": "Bearer " + jwt.encode(data, settings.SECRET_KEY, algorithm="HS256")}


async def _put(world, enabled: bool, message: Any = None, user: str = "admin_a"):
    payload: Dict[str, Any] = {"enabled": enabled}
    if message is not None:
        payload["message"] = message
    return await world.ac.put(PROJECTS + "/maintenance", json=payload, headers=H(world, user))


async def _real_logins(world) -> None:
    """Correos con dominio real y contrasena conocida para probar el login; dominio sin exigir."""
    pw = hash_password(PASSWORD)
    await world.exec("UPDATE projects SET enforce_domain = 0")
    for uid, email in (("admin_a", "admin@acme.com"), ("client_ana", "ana@acme.com"), ("agent_a", "agent@acme.com"),
                       ("admin_b", "admin@beta.com")):
        await world.exec("UPDATE users SET email = ?, password = ? WHERE id = ?", (email, pw, uid))


async def _login(world, email: str, key: str = KEY_A, password: str = PASSWORD):
    return await world.ac.post(
        "/api/v1/auth/login", json={"email": email, "password": password, "api_key": key}, headers=ORIGIN
    )


# ---------------------------------------------------------------------------
# Migracion y datos
# ---------------------------------------------------------------------------

async def test_migration_adds_columns_with_safe_defaults(world):
    rows = await world.sql("SELECT maintenance_enabled, maintenance_message, sessions_valid_after FROM projects")
    assert all(r == {"maintenance_enabled": 0, "maintenance_message": None, "sessions_valid_after": 0} for r in rows)


# ---------------------------------------------------------------------------
# PUT /projects/maintenance
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_can_change_maintenance(world, user):
    resp = await _put(world, True, user=user)
    assert resp.status_code == 403 and resp.json() == {"error": {"code": "FORBIDDEN"}}
    assert (await world.sql("SELECT maintenance_enabled FROM projects WHERE id = ?", (PA,)))[0]["maintenance_enabled"] == 0


async def test_requires_a_session(world):
    resp = await world.ac.put(PROJECTS + "/maintenance", json={"enabled": True})
    assert resp.status_code == 401


async def test_enable_stores_message_and_cuts_sessions_then_disable_clears_message_only(world):
    before = int(time.time())
    resp = await _put(world, True, "  Volvemos a las 18:00  ")
    assert resp.status_code == 200
    assert resp.json() == {"maintenance": True, "message": "Volvemos a las 18:00"}
    row = (await world.sql("SELECT * FROM projects WHERE id = ?", (PA,)))[0]
    assert row["maintenance_enabled"] == 1 and row["maintenance_message"] == "Volvemos a las 18:00"
    cut = row["sessions_valid_after"]
    assert before <= cut <= int(time.time())

    off = await _put(world, False, "ignorado")
    assert off.status_code == 200 and off.json() == {"maintenance": False, "message": None}
    row = (await world.sql("SELECT * FROM projects WHERE id = ?", (PA,)))[0]
    assert row["maintenance_enabled"] == 0 and row["maintenance_message"] is None
    assert row["sessions_valid_after"] == cut  # desactivar no toca el corte


async def test_enable_without_message_and_blank_message_are_null(world):
    assert (await _put(world, True)).json() == {"maintenance": True, "message": None}
    assert (await _put(world, True, "   ")).json() == {"maintenance": True, "message": None}


async def test_message_length_limit_is_200(world):
    assert (await _put(world, True, "x" * 200)).status_code == 200
    long = await _put(world, True, "x" * 201)
    assert long.status_code == 422 and long.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert (await _put(world, True, "a\x00b")).status_code == 422


@pytest.mark.parametrize("payload", [{}, {"enabled": "yes"}, {"enabled": 1}, {"enabled": True, "message": 5}, {"enabled": True, "x": 1}])
async def test_invalid_bodies_are_rejected(world, payload):
    resp = await world.ac.put(PROJECTS + "/maintenance", json=payload, headers=H(world, "admin_a"))
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}


async def test_security_event_has_no_message_text(world):
    await _put(world, True, "texto secreto del admin")
    await _put(world, False)
    db = await projects_module.get_db()
    events_ = await security_events.list_events(db, kind=security_events.KIND_MAINTENANCE_CHANGED)
    assert len(events_) == 2
    assert {e["payload"]["enabled"] for e in events_} == {True, False}
    assert all(e["project_id"] == PA and e["payload"]["user_id"] == "admin_a" for e in events_)
    assert "secreto" not in json.dumps(events_)


# ---------------------------------------------------------------------------
# Guard comun de REST
# ---------------------------------------------------------------------------

async def test_client_with_a_previous_token_gets_503_then_401_after_disabling_and_a_new_login_works(world):
    await _real_logins(world)
    old = token(world, "client_ana", iat=int(time.time()) - 60)
    assert (await world.ac.get("/api/v1/notes", headers=old)).status_code == 200

    await _put(world, True, "En mantenimiento")
    resp = await world.ac.get("/api/v1/notes", headers=old)
    assert resp.status_code == 503
    assert resp.json() == {"error": {"code": "MAINTENANCE", "message": "En mantenimiento"}}

    await _put(world, False)
    stale = await world.ac.get("/api/v1/notes", headers=old)
    assert stale.status_code == 401 and stale.json() == {"error": {"code": "AUTH_SESSION_EXPIRED"}}

    fresh = await _login(world, "ana@acme.com")
    assert fresh.status_code == 200
    ok = await world.ac.get("/api/v1/notes", headers={"Authorization": "Bearer " + fresh.json()["access_token"]})
    assert ok.status_code == 200


async def test_503_without_message_carries_a_null_message(world):
    await _put(world, True)
    resp = await world.ac.get("/api/v1/notes", headers=H(world, "client_ana"))
    assert resp.status_code == 503 and resp.json() == {"error": {"code": "MAINTENANCE", "message": None}}


async def test_agent_is_also_blocked(world):
    await _put(world, True)
    assert (await world.ac.get("/api/v1/orders", headers=H(world, "agent_a"))).status_code == 503


async def test_admin_always_gets_in_even_with_an_old_token(world):
    old = token(world, "admin_a", iat=int(time.time()) - 600)
    await _put(world, True, "x")
    assert (await world.ac.get("/api/v1/notes", headers=old)).status_code == 200
    assert (await world.ac.get(PROJECTS + "/me", headers=H(world, "admin_a"))).status_code == 200
    await _put(world, False)
    assert (await world.ac.get("/api/v1/notes", headers=old)).status_code == 200


async def test_token_without_iat_is_stale_once_a_cut_exists_for_non_admin(world):
    await _put(world, True)
    await _put(world, False)
    resp = await world.ac.get("/api/v1/notes", headers=token(world, "client_ana", with_iat=False))
    assert resp.status_code == 401 and resp.json() == {"error": {"code": "AUTH_SESSION_EXPIRED"}}
    # el admin sin iat sigue entrando
    assert (await world.ac.get("/api/v1/notes", headers=token(world, "admin_a", with_iat=False))).status_code == 200


async def test_token_without_iat_is_fine_while_there_is_no_cut(world):
    # sessions_valid_after = 0: nada vence (tokens ya emitidos antes de esta feature)
    assert (await world.ac.get("/api/v1/notes", headers=token(world, "client_ana", with_iat=False))).status_code == 200


async def test_issued_tokens_carry_iat():
    from app.core.auth import create_access_token, create_refresh_token, decode_token
    for make in (lambda: create_access_token({"sub": "u"}, 5), lambda: create_refresh_token({"sub": "u"})):
        payload = decode_token(make())
        assert isinstance(payload["iat"], int) and abs(payload["iat"] - int(time.time())) <= 2


async def test_me_still_answers_during_maintenance_for_a_current_token(world):
    await world.exec("UPDATE users SET username = 'ana' WHERE id = 'client_ana'")
    await _put(world, True)
    # token emitido DESPUES del corte (por ejemplo de antes del 503 de otra llamada): me responde para que el widget decida
    fresh = token(world, "client_ana", iat=int(time.time()) + 5)
    resp = await world.ac.get("/api/v1/auth/me", headers=fresh)
    assert resp.status_code == 200 and resp.json()["role"] == "client"
    # y con un token anterior al corte, sesion vencida (nunca 503)
    old = await world.ac.get("/api/v1/auth/me", headers=token(world, "client_ana", iat=int(time.time()) - 60))
    assert old.status_code == 401 and old.json() == {"error": {"code": "AUTH_SESSION_EXPIRED"}}


# ---------------------------------------------------------------------------
# Login, registro y renovacion
# ---------------------------------------------------------------------------

async def test_login_during_maintenance_validates_credentials_first(world):
    await _real_logins(world)
    await _put(world, True, "Mantenimiento")
    assert (await _login(world, "admin@acme.com")).status_code == 200
    # credenciales invalidas: el error normal, nunca 503
    for resp in (
        await _login(world, "ana@acme.com", password="otra-clave-123"),
        await _login(world, "nadie@acme.com"),
        await _login(world, "admin@acme.com", password="otra-clave-123"),
    ):
        assert resp.status_code == 401 and resp.json() == {"error": {"code": "AUTH_INVALID_CREDENTIALS"}}
    # credenciales validas de client o agent: 503 con el mensaje y sin token ni cookie
    for email in ("ana@acme.com", "agent@acme.com"):
        resp = await _login(world, email)
        assert resp.status_code == 503
        assert resp.json() == {"error": {"code": "MAINTENANCE", "message": "Mantenimiento"}}
        assert "access_token" not in resp.text and "refresh_token" not in resp.headers.get("set-cookie", "")


async def test_login_outside_maintenance_is_unchanged(world):
    await _real_logins(world)
    assert (await _login(world, "ana@acme.com")).status_code == 200
    bad = await _login(world, "ana@acme.com", password="otra-clave-123")
    assert bad.status_code == 401 and bad.json() == {"error": {"code": "AUTH_INVALID_CREDENTIALS"}}
    assert (await _login(world, "ana@acme.com", key="clave-inexistente")).status_code == 401


async def test_register_during_maintenance_is_503_and_creates_nothing(world):
    await _real_logins(world)
    await _put(world, True)
    resp = await world.ac.post(
        "/api/v1/auth/register",
        json={"email": "nuevo@acme.com", "username": "nuevo", "password": "Passw0rd-123", "api_key": KEY_A},
        headers=ORIGIN,
    )
    assert resp.status_code == 503 and resp.json()["error"]["code"] == "MAINTENANCE"
    assert await world.sql("SELECT id FROM users WHERE email = 'nuevo@acme.com'") == []
    await _put(world, False)
    ok = await world.ac.post(
        "/api/v1/auth/register",
        json={"email": "nuevo@acme.com", "username": "nuevo", "password": "Passw0rd-123", "api_key": KEY_A},
        headers=ORIGIN,
    )
    assert ok.status_code == 201


async def test_refresh_cookie_of_a_client_cannot_renew_during_or_after_maintenance(world):
    await _real_logins(world)
    login = await _login(world, "ana@acme.com")
    assert login.status_code == 200
    cookie = login.cookies.get("refresh_token") or login.headers["set-cookie"].split("refresh_token=")[1].split(";")[0]
    # el corte cae en el siguiente segundo: el refresh emitido en este mismo segundo ya no sobrevive
    await world.exec("UPDATE projects SET sessions_valid_after = ? WHERE id = ?", (int(time.time()) + 5, PA))
    renew = await world.ac.post("/api/v1/auth/refresh", headers={"Cookie": "refresh_token=" + cookie})
    assert renew.status_code == 401 and renew.json() == {"error": {"code": "AUTH_SESSION_EXPIRED"}}
    await _put(world, True)
    assert (await world.ac.post("/api/v1/auth/refresh", headers={"Cookie": "refresh_token=" + cookie})).status_code == 503


async def test_admin_refresh_cookie_renews_during_maintenance(world):
    await _real_logins(world)
    login = await _login(world, "admin@acme.com")
    cookie = login.cookies.get("refresh_token") or login.headers["set-cookie"].split("refresh_token=")[1].split(";")[0]
    await _put(world, True)
    renew = await world.ac.post("/api/v1/auth/refresh", headers={"Cookie": "refresh_token=" + cookie})
    assert renew.status_code == 200


async def test_session_endpoint_respects_maintenance_for_non_admin(world):
    await _put(world, True)
    resp = await world.ac.get("/api/v1/auth/session", headers=H(world, "client_ana"))
    assert resp.status_code == 503
    assert (await world.ac.get("/api/v1/auth/session", headers=H(world, "admin_a"))).status_code == 200


# ---------------------------------------------------------------------------
# Estado publico y verify
# ---------------------------------------------------------------------------

async def test_public_status_with_valid_and_invalid_key(world):
    await world.exec("UPDATE projects SET enforce_domain = 0")
    url = PROJECTS + "/maintenance-status"
    assert (await world.ac.get(url, params={"api_key": KEY_A})).json() == {"maintenance": False, "message": None}
    await _put(world, True, "Volvemos pronto")
    on = await world.ac.get(url, params={"api_key": KEY_A})
    assert on.status_code == 200 and on.json() == {"maintenance": True, "message": "Volvemos pronto"}
    # otro proyecto no afectado
    assert (await world.ac.get(url, params={"api_key": KEY_B})).json() == {"maintenance": False, "message": None}
    # clave invalida: respuesta generica, sin revelar nada
    bad = await world.ac.get(url, params={"api_key": "sproj_nope"})
    assert bad.status_code == 200 and bad.json() == {"maintenance": False, "message": None}
    assert (await world.ac.get(url)).status_code == 400  # api_key es obligatoria


async def test_public_status_validates_the_domain_like_verify(world):
    url = PROJECTS + "/maintenance-status"
    await _put(world, True, "Texto")
    await world.exec("UPDATE projects SET enforce_domain = 1, domain = 'site.example' WHERE id = ?", (PA,))
    other = await world.ac.get(url, params={"api_key": KEY_A}, headers={"Origin": "http://evil.example"})
    assert other.json() == {"maintenance": False, "message": None}
    nothing = await world.ac.get(url, params={"api_key": KEY_A})
    assert nothing.json() == {"maintenance": False, "message": None}
    same = await world.ac.get(url, params={"api_key": KEY_A}, headers=ORIGIN)
    assert same.json() == {"maintenance": True, "message": "Texto"}
    # nunca enlaza dominio
    await world.exec("UPDATE projects SET domain = NULL WHERE id = ?", (PA,))
    await world.ac.get(url, params={"api_key": KEY_A}, headers=ORIGIN)
    assert (await world.sql("SELECT domain FROM projects WHERE id = ?", (PA,)))[0]["domain"] is None


async def test_public_status_is_rate_limited(world):
    await world.exec("UPDATE projects SET enforce_domain = 0")
    url = PROJECTS + "/maintenance-status"
    codes = [(await world.ac.get(url, params={"api_key": KEY_A})).status_code for _ in range(61)]
    assert codes[:60] == [200] * 60 and codes[60] == 429


async def test_verify_includes_maintenance(world):
    await world.exec("UPDATE projects SET enforce_domain = 0")
    url = PROJECTS + "/verify"
    assert (await world.ac.get(url, params={"api_key": KEY_A})).json() == {"status": "ready", "maintenance": False}
    await _put(world, True)
    assert (await world.ac.get(url, params={"api_key": KEY_A})).json() == {"status": "ready", "maintenance": True}
    assert (await world.ac.get(url, params={"api_key": "sproj_nope"})).json() == {"status": "not_found", "maintenance": False}
    assert (await world.ac.get(url, params={"api_key": KEY_B})).json() == {"status": "ready", "maintenance": False}


# ---------------------------------------------------------------------------
# Aislamiento por proyecto y server keys
# ---------------------------------------------------------------------------

async def test_other_project_is_not_affected(world):
    await _put(world, True)
    assert (await world.ac.get("/api/v1/notes", headers=H(world, "client_b"))).status_code == 200
    assert (await world.ac.get("/api/v1/notes", headers=H(world, "agent_b"))).status_code == 200
    rows = await world.sql("SELECT id, maintenance_enabled, sessions_valid_after FROM projects ORDER BY id")
    assert {r["id"]: (r["maintenance_enabled"], r["sessions_valid_after"]) for r in rows}[PB] == (0, 0)
    # el admin de B apaga o enciende solo lo suyo
    assert (await _put(world, True, user="admin_b")).status_code == 200
    assert (await world.ac.get("/api/v1/notes", headers=H(world, "client_b"))).status_code == 503


async def test_server_key_intake_is_not_blocked(world):
    key = await world.make_key()
    await _put(world, True)
    resp = await world.ac.post("/api/v1/integrations/orders", json=VALID_BODY, headers=skey(key["key"]))
    assert resp.status_code == 201, resp.text


# ---------------------------------------------------------------------------
# Sockets
# ---------------------------------------------------------------------------

class FakeSio:
    def __init__(self, sessions: Dict[str, Optional[dict]]) -> None:
        self.sessions = sessions
        self.emitted: List[Any] = []
        self.disconnected: List[Any] = []
        outer = self

        class _Manager:
            def get_participants(self, namespace, room):
                assert room is None
                for sid in outer.sessions:
                    yield sid, "eio-" + sid

        self.manager = _Manager()

    async def get_session(self, sid: str, namespace: Optional[str] = None) -> Optional[dict]:
        return self.sessions.get(sid)

    async def save_session(self, sid: str, session: dict, namespace: Optional[str] = None) -> None:
        self.sessions[sid] = session

    async def emit(self, event: str, data: Any = None, **kwargs: Any) -> None:
        self.emitted.append((event, data, kwargs))

    async def enter_room(self, sid: str, room: str, namespace: Optional[str] = None) -> None:
        pass

    async def disconnect(self, sid: str, namespace: Optional[str] = None) -> None:
        self.disconnected.append(sid)


async def _handshake(world, monkeypatch, user: str, extra: Optional[Dict[str, Any]] = None):
    sio = FakeSio({})
    monkeypatch.setattr(events, "sio", sio)
    headers = token(world, user, **(extra or {}))
    ns = "/" + KEY_A
    try:
        accepted = await events.on_connect(ns, "sid-" + user, {}, {"token": headers["Authorization"][7:]})
    finally:
        connected.pop(ns, None)
    codes = [d.get("code") for ev, d, _ in sio.emitted if ev == "error"]
    return accepted, codes


async def test_handshake_of_non_admin_is_rejected_during_maintenance_admin_is_not(world, monkeypatch):
    await world.exec("UPDATE projects SET enforce_domain = 0")
    assert await _handshake(world, monkeypatch, "client_ana") == (True, [])
    await _put(world, True)
    assert await _handshake(world, monkeypatch, "client_ana", {"iat": int(time.time()) + 5}) == (False, ["MAINTENANCE"])
    assert await _handshake(world, monkeypatch, "agent_a", {"iat": int(time.time()) + 5}) == (False, ["MAINTENANCE"])
    assert await _handshake(world, monkeypatch, "admin_a") == (True, [])
    await _put(world, False)
    assert await _handshake(world, monkeypatch, "client_ana", {"iat": int(time.time()) - 60}) == (False, ["AUTH_SESSION_EXPIRED"])
    assert await _handshake(world, monkeypatch, "client_ana", {"iat": int(time.time()) + 5}) == (True, [])


async def test_enabling_disconnects_connected_non_admin_sockets_and_disabling_notifies_admins(world, monkeypatch):
    sio = FakeSio({
        "s-admin": {"role": "admin", "user_id": "admin_a"},
        "s-client": {"role": "client", "user_id": "client_ana"},
        "s-agent": {"role": "agent", "user_id": "agent_a"},
        "s-nosession": None,
    })
    monkeypatch.setattr(projects_module, "sio", sio)
    assert (await _put(world, True)).status_code == 200
    started = sorted(kw["to"] for ev, _d, kw in sio.emitted if ev == "maintenance:started")
    assert started == ["s-agent", "s-client", "s-nosession"]
    assert sorted(sio.disconnected) == ["s-agent", "s-client", "s-nosession"]
    assert all(kw["namespace"] == "/" + KEY_A for _ev, _d, kw in sio.emitted)

    sio.emitted.clear()
    assert (await _put(world, False)).status_code == 200
    ended = [kw["to"] for ev, _d, kw in sio.emitted if ev == "maintenance:ended"]
    assert ended == ["s-admin"]


async def test_pure_evaluation_rules():
    state = maintenance.State(True, "m", 100)
    assert maintenance.evaluate(state, "admin", None) is None
    assert maintenance.evaluate(state, "client", 200).code == "MAINTENANCE"  # type: ignore[union-attr]
    off = maintenance.State(False, None, 100)
    assert maintenance.evaluate(off, "client", 99).code == "AUTH_SESSION_EXPIRED"  # type: ignore[union-attr]
    assert maintenance.evaluate(off, "client", 100) is None
    assert maintenance.evaluate(off, "client", None).code == "AUTH_SESSION_EXPIRED"  # type: ignore[union-attr]
    assert maintenance.evaluate(maintenance.State(False, None, 0), "client", None) is None
    assert maintenance.evaluate(None, "client", None) is None
