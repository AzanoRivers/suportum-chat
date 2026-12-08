"""
Control de sesion desde el backend: REFRESH_TOKEN_EXPIRE_MINUTES, SESSIONS_VALID_AFTER (revocacion por iat),
GET /api/v1/auth/session y el aviso proactivo `session:expired` del socket.
"""
import asyncio
import time
from datetime import timedelta
from typing import Any, Dict, List, Optional

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

import app.sockets.auth_guard as guard
import app.sockets.events as events
from app.config import settings
from app.core.auth import (
    _build_token,
    create_access_token,
    create_refresh_token,
    decode_token,
    is_revoked,
    refresh_cookie_max_age,
    refresh_token_ttl,
)
from app.database import close_db
from tests.test_login_rate_limit import _build_test_app, _create_project_with_user

NS = "/key123"
SID = "sid1"
EMAIL = "user@example.com"
PASSWORD = "supersecret123"


@pytest_asyncio.fixture
async def app_env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_URL", str(tmp_path / "test.db"))
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path / "uploads"))
    (tmp_path / "uploads").mkdir(parents=True, exist_ok=True)
    await close_db()
    import app.core.rate_limit as rl
    rl._buckets.clear()
    from app.database import run_migrations
    await run_migrations()
    test_app = _build_test_app()
    api_key, project_id = await _create_project_with_user(test_app, email=EMAIL, password=PASSWORD)
    yield {"app": test_app, "api_key": api_key, "project_id": project_id}
    await close_db()


async def _login(app: Any, api_key: str) -> Dict[str, Any]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers={"Origin": "http://localhost:5173"}) as ac:
        resp = await ac.post("/api/v1/auth/login", json={"email": EMAIL, "password": PASSWORD, "api_key": api_key})
    assert resp.status_code == 200, resp.text
    return {"body": resp.json(), "resp": resp}


async def _call(app: Any, path: str, bearer: Optional[str] = None, cookie: Optional[str] = None, post: bool = False):
    headers: Dict[str, str] = {}
    if bearer:
        headers["Authorization"] = "Bearer " + bearer
    if cookie:
        headers["Cookie"] = "refresh_token=" + cookie
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers={"Origin": "http://localhost:5173"}) as ac:
        return await (ac.post(path, headers=headers) if post else ac.get(path, headers=headers))


def _payload(user_id: str, project_id: str) -> Dict[str, str]:
    return {"sub": user_id, "project_id": project_id, "role": "admin"}


def _bound_refresh(user_id: str, project_id: str) -> str:
    """Refresh como el que emite el login desde el cliente de prueba (Origin http://localhost:5173): lleva el claim `org`."""
    return create_refresh_token({**_payload(user_id, project_id), "org": "http://localhost:5173"})


def _expired_refresh(uid: str, pid: str) -> str:
    return _build_token(_payload(uid, pid), timedelta(minutes=-1))


# ---------------------------------------------------------------------------
# Unitarios: iat, TTL del refresh, revocacion
# ---------------------------------------------------------------------------

def test_tokens_carry_integer_iat_and_exp():
    payload = decode_token(create_access_token({"sub": "u", "project_id": "p"}, 15))
    assert isinstance(payload["iat"], int)
    assert payload["exp"] - payload["iat"] == 15 * 60


def test_refresh_minutes_override_days(monkeypatch):
    monkeypatch.setattr(settings, "REFRESH_TOKEN_EXPIRE_DAYS", 1)
    monkeypatch.setattr(settings, "REFRESH_TOKEN_EXPIRE_MINUTES", None)
    assert refresh_token_ttl() == timedelta(days=1)
    assert refresh_cookie_max_age() == 86400
    monkeypatch.setattr(settings, "REFRESH_TOKEN_EXPIRE_MINUTES", 10)
    assert refresh_token_ttl() == timedelta(minutes=10)
    assert refresh_cookie_max_age() == 600
    payload = decode_token(create_refresh_token({"sub": "u", "project_id": "p"}))
    assert payload["exp"] - payload["iat"] == 600


def test_is_revoked_rules(monkeypatch):
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", 0)
    assert is_revoked(None) is False
    assert is_revoked(5) is False
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", 1000)
    assert is_revoked(999) is True
    assert is_revoked(1000) is False
    assert is_revoked(2000) is False
    assert is_revoked(None) is True  # token antiguo sin iat con el corte activo


def test_decode_rejects_revoked_token(monkeypatch):
    token = create_access_token({"sub": "u", "project_id": "p"}, 15)
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", int(time.time()) + 100)
    with pytest.raises(Exception) as exc:
        decode_token(token)
    assert exc.value.detail == "AUTH_SESSION_REVOKED"


# ---------------------------------------------------------------------------
# REST
# ---------------------------------------------------------------------------

async def test_cookie_max_age_follows_refresh_minutes(app_env, monkeypatch):
    monkeypatch.setattr(settings, "REFRESH_TOKEN_EXPIRE_MINUTES", 7)
    login = await _login(app_env["app"], app_env["api_key"])
    set_cookies = login["resp"].headers.get_list("set-cookie")
    mine = [c for c in set_cookies if c.startswith("refresh_token=") and "Max-Age=420" in c]
    assert len(mine) == 1
    assert "Path=/api/v1/auth" in mine[0]
    assert "Path=/api/v1/auth/refresh" not in mine[0]


async def test_rest_rejects_revoked_access_token(app_env, monkeypatch):
    login = await _login(app_env["app"], app_env["api_key"])
    token = login["body"]["access_token"]
    ok = await _call(app_env["app"], "/api/v1/auth/me", bearer=token)
    assert ok.status_code == 200
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", int(time.time()) + 100)
    resp = await _call(app_env["app"], "/api/v1/auth/me", bearer=token)
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "AUTH_SESSION_REVOKED"


async def test_refresh_rejects_revoked_cookie(app_env, monkeypatch):
    login = await _login(app_env["app"], app_env["api_key"])
    refresh_tok = _bound_refresh(login["body"]["user_id"], app_env["project_id"])
    ok = await _call(app_env["app"], "/api/v1/auth/refresh", cookie=refresh_tok, post=True)
    assert ok.status_code == 200
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", int(time.time()) + 100)
    resp = await _call(app_env["app"], "/api/v1/auth/refresh", cookie=refresh_tok, post=True)
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "AUTH_SESSION_REVOKED"


async def test_session_valid_without_renewal(app_env):
    login = await _login(app_env["app"], app_env["api_key"])
    resp = await _call(app_env["app"], "/api/v1/auth/session", bearer=login["body"]["access_token"])
    assert resp.status_code == 200
    data = resp.json()
    assert data["valid"] is True and data["renewed"] is False and data["access_token"] is None
    assert data["user_id"] == login["body"]["user_id"]
    assert data["project_id"] == app_env["project_id"]


async def test_session_renews_when_access_expired(app_env):
    login = await _login(app_env["app"], app_env["api_key"])
    uid = login["body"]["user_id"]
    expired = create_access_token(_payload(uid, app_env["project_id"]), -1)
    refresh_tok = _bound_refresh(uid, app_env["project_id"])
    resp = await _call(app_env["app"], "/api/v1/auth/session", bearer=expired, cookie=refresh_tok)
    assert resp.status_code == 200
    data = resp.json()
    assert data["renewed"] is True and data["valid"] is True
    assert decode_token(data["access_token"])["sub"] == uid


async def test_session_renews_without_bearer(app_env):
    login = await _login(app_env["app"], app_env["api_key"])
    refresh_tok = _bound_refresh(login["body"]["user_id"], app_env["project_id"])
    resp = await _call(app_env["app"], "/api/v1/auth/session", cookie=refresh_tok)
    assert resp.status_code == 200 and resp.json()["renewed"] is True


async def test_session_expired_everything_is_401(app_env):
    login = await _login(app_env["app"], app_env["api_key"])
    uid = login["body"]["user_id"]
    expired = create_access_token(_payload(uid, app_env["project_id"]), -1)

    no_cookie = await _call(app_env["app"], "/api/v1/auth/session", bearer=expired)
    assert no_cookie.status_code == 401
    assert no_cookie.json()["error"]["code"] == "AUTH_REFRESH_EXPIRED"
    assert "message" not in no_cookie.json()["error"]

    old_cookie = await _call(
        app_env["app"], "/api/v1/auth/session", bearer=expired, cookie=_expired_refresh(uid, app_env["project_id"])
    )
    assert old_cookie.status_code == 401
    assert old_cookie.json()["error"]["code"] == "AUTH_TOKEN_EXPIRED"


async def test_session_revoked_is_401_and_does_not_renew(app_env, monkeypatch):
    login = await _login(app_env["app"], app_env["api_key"])
    uid = login["body"]["user_id"]
    access = login["body"]["access_token"]
    refresh_tok = _bound_refresh(uid, app_env["project_id"])
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", int(time.time()) + 100)
    resp = await _call(app_env["app"], "/api/v1/auth/session", bearer=access, cookie=refresh_tok)
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "AUTH_SESSION_REVOKED"
    only_cookie = await _call(app_env["app"], "/api/v1/auth/session", cookie=refresh_tok)
    assert only_cookie.status_code == 401
    assert only_cookie.json()["error"]["code"] == "AUTH_SESSION_REVOKED"


async def test_session_valid_does_not_touch_db(app_env):
    login = await _login(app_env["app"], app_env["api_key"])
    token = login["body"]["access_token"]
    import app.api.v1.auth as auth_module

    class ExplodingDb:
        def execute(self, *args: Any, **kwargs: Any) -> None:
            raise AssertionError("db queried")

    async def exploding_db() -> ExplodingDb:
        return ExplodingDb()

    app_env["app"].dependency_overrides[auth_module.get_db] = exploding_db
    try:
        resp = await _call(app_env["app"], "/api/v1/auth/session", bearer=token)
    finally:
        app_env["app"].dependency_overrides.clear()
    assert resp.status_code == 200


# ---------------------------------------------------------------------------
# Socket: revocacion y aviso proactivo
# ---------------------------------------------------------------------------

class FakeSio:
    def __init__(self, session: Optional[dict]) -> None:
        self.session = session
        self.emitted: List[Any] = []
        self.disconnected: List[Any] = []

    async def get_session(self, sid: str, namespace: Optional[str] = None) -> Optional[dict]:
        return self.session

    async def save_session(self, sid: str, session: dict, namespace: Optional[str] = None) -> None:
        self.session = session

    async def emit(self, event: str, data: Any, **kwargs: Any) -> None:
        self.emitted.append((event, data, kwargs))

    async def leave_room(self, sid: str, room: str, namespace: Optional[str] = None) -> None:
        pass

    async def disconnect(self, sid: str, namespace: Optional[str] = None) -> None:
        self.disconnected.append((sid, namespace))


def _session(exp: float, iat: Any = None) -> Dict[str, Any]:
    return {"user_id": "u1", "project_id": "p1", "role": "client", "namespace": NS,
            "exp": exp, "iat": iat, "rooms": []}


@pytest_asyncio.fixture
async def fake(monkeypatch):
    fake_sio = FakeSio(_session(time.time() + 3600, int(time.time())))
    monkeypatch.setattr(events, "sio", fake_sio)
    monkeypatch.setattr(guard, "sio", fake_sio)
    monkeypatch.setattr(settings, "SOCKET_AUTH_GRACE_SECONDS", 0.05)
    yield fake_sio
    for key in list(guard._grace_tasks):
        guard.cancel_grace(*key)
    for key in list(guard._expiry_tasks):
        guard.cancel_expiry(*key)
    await asyncio.sleep(0)


def _errors(fake_sio: FakeSio) -> list:
    return [d for ev, d, _ in fake_sio.emitted if ev == "error"]


def _expired_events(fake_sio: FakeSio) -> list:
    return [d for ev, d, _ in fake_sio.emitted if ev == "session:expired"]


def _client_token() -> str:
    return create_access_token({"sub": "u1", "project_id": "p1", "role": "client"}, 15)


async def test_guard_rejects_revoked_session_event(fake, monkeypatch):
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", int(time.time()) + 100)
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    assert _errors(fake) == [{"code": "AUTH_SESSION_REVOKED", "event": "room:leave"}]
    assert guard.pending_grace_count() == 1


async def test_guard_old_token_without_iat_is_revoked_when_cutoff_active(fake, monkeypatch):
    fake.session = _session(time.time() + 3600, None)
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", 1)
    await events.on_room_leave(NS, SID, {"room_id": "general"})
    assert _errors(fake)[0]["code"] == "AUTH_SESSION_REVOKED"


async def test_auth_refresh_rejects_revoked_token(fake, monkeypatch):
    token = _client_token()
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", int(time.time()) + 100)
    ack = await events.on_auth_refresh(NS, SID, {"token": token})
    assert ack == {"ok": False, "code": "AUTH_SESSION_REVOKED"}


async def test_connect_rejects_revoked_token(fake, monkeypatch):
    async def fake_project(api_key: str, db: Any) -> Dict[str, str]:
        return {"id": "p1", "enforce_domain": 0}  # el test no trata de dominio

    async def fake_db() -> None:
        return None

    monkeypatch.setattr(events, "get_project_by_api_key", fake_project)
    monkeypatch.setattr(events, "get_db", fake_db)
    token = _client_token()
    monkeypatch.setattr(settings, "SESSIONS_VALID_AFTER", int(time.time()) + 100)
    assert await events.on_connect(NS, SID, {}, {"token": token}) is False
    assert fake.emitted[-1][1] == {"code": "AUTH_SESSION_REVOKED"}
    assert guard.pending_expiry_count() == 0


async def test_proactive_session_expired_then_disconnect(fake):
    exp = time.time() + 0.1
    fake.session = _session(exp, int(time.time()))
    guard.schedule_expiry(NS, SID, exp)
    assert guard.pending_expiry_count() == 1
    await asyncio.sleep(0.25)
    assert _expired_events(fake) == [{"code": "AUTH_TOKEN_EXPIRED"}]
    assert guard.pending_expiry_count() == 0
    await asyncio.sleep(0.2)
    assert fake.disconnected == [(SID, NS)]
    assert guard.pending_grace_count() == 0


async def test_valid_refresh_during_grace_reschedules_and_prevents_disconnect(fake, monkeypatch):
    # Linea de tiempo (s): el aviso sale en 0.1 y la gracia vence en 0.1 + 0.4 = 0.5. El refresh llega en ~0.2, con
    # 0.3 s de margen real. Antes la gracia era 0.05 y el refresh llegaba en 0.15: exactamente el instante en que
    # vencia la gracia (carrera de reloj, fallaba ~20 % de las veces incluso aislado).
    monkeypatch.setattr(settings, "SOCKET_AUTH_GRACE_SECONDS", 0.4)
    exp = time.time() + 0.1
    fake.session = _session(exp, int(time.time()))
    guard.schedule_expiry(NS, SID, exp)
    await asyncio.sleep(0.2)
    assert len(_expired_events(fake)) == 1
    assert guard.pending_grace_count() == 1
    assert await events.on_auth_refresh(NS, SID, {"token": _client_token()}) == {"ok": True}
    await asyncio.sleep(0.5)  # pasa de largo el instante en que habria vencido la gracia
    assert fake.disconnected == []
    assert guard.pending_expiry_count() == 1  # reprogramado al nuevo exp
    assert guard.pending_grace_count() == 0


async def test_refresh_before_expiry_cancels_old_timer_and_keeps_single(fake):
    exp = time.time() + 0.1
    fake.session = _session(exp, int(time.time()))
    guard.schedule_expiry(NS, SID, exp)
    await events.on_auth_refresh(NS, SID, {"token": _client_token()})
    assert guard.pending_expiry_count() == 1
    await asyncio.sleep(0.25)
    assert _expired_events(fake) == []
    assert fake.disconnected == []


async def test_schedule_replaces_instead_of_stacking(fake):
    for _ in range(5):
        guard.schedule_expiry(NS, SID, time.time() + 60)
    assert guard.pending_expiry_count() == 1
    guard.schedule_expiry(NS, SID, None)
    assert guard.pending_expiry_count() == 0


async def test_disconnect_clears_expiry_timer(fake):
    guard.schedule_expiry(NS, SID, time.time() + 60)
    assert guard.pending_expiry_count() == 1
    fake.session = None
    await events.on_disconnect(NS, SID)
    assert guard.pending_expiry_count() == 0
    assert guard.pending_grace_count() == 0
