"""
b41: la cookie de refresh queda ligada al sitio donde se inicio la sesion (claim `org` del JWT de refresh).
Una peticion de navegador (con Origin) solo puede usar la cookie desde ese mismo origen; sin Origin se permite.
"""
from typing import Any, Dict, Optional

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from jose import jwt

from app.config import settings
from app.core import origin as origin_binding
from app.core import security_events
from app.core.auth import ALGORITHM, create_access_token, create_refresh_token
from app.database import close_db, get_db
from tests.test_login_rate_limit import _build_test_app, _create_project_with_user

EMAIL = "user@example.com"
PASSWORD = "supersecret123"
SITE_A = "http://localhost:5173"
SITE_B = "http://localhost:3000"  # mismo hostname que el dominio vinculado, otro origen
EVIL = "https://evil.example"


# ---------------------------------------------------------------------------
# Unitarios: normalize_origin y decision de la cookie
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "value, expected",
    [
        ("https://Example.COM", "https://example.com"),
        ("HTTP://LocalHost:5173", "http://localhost:5173"),
        ("https://example.com/", "https://example.com"),
        ("https://example.com:443", "https://example.com"),
        ("http://example.com:80", "http://example.com"),
        ("http://example.com:443", "http://example.com:443"),
        ("https://example.com:80", "https://example.com:80"),
        ("https://example.com:8443", "https://example.com:8443"),
        ("http://127.0.0.1:8001", "http://127.0.0.1:8001"),
        ("http://[::1]:3000", "http://[::1]:3000"),
        ("http://[0:0:0:0:0:0:0:1]", "http://[::1]"),
        ("  https://example.com  ", "https://example.com"),
        ("https://sub.example.co.uk", "https://sub.example.co.uk"),
        ("null", None),
        ("NULL", None),
        ("", None),
        ("   ", None),
        (None, None),
        (123, None),
        ("ftp://example.com", None),
        ("file:///etc/passwd", None),
        ("chrome-extension://abcdef", None),
        ("javascript:alert(1)", None),
        ("//example.com", None),
        ("example.com", None),
        ("https://example.com/path", None),
        ("https://example.com/path/", None),
        ("https://example.com?x=1", None),
        ("https://example.com/?x=1", None),
        ("https://example.com#frag", None),
        ("https://user@example.com", None),
        ("https://user:pass@example.com", None),
        ("https://exa mple.com", None),
        ("https://example.com:", None),
        ("https://example.com:abc", None),
        ("https://example.com:0", None),
        ("https://example.com:65536", None),
        ("https://", None),
        ("https://.example.com", None),
        ("https://example.com.", None),
        ("http://[::1", None),
        ("http://[zzzz]", None),
        ("https://example.com\r\nX: y", None),
        ("https://" + "a" * 400 + ".com", None),
    ],
)
def test_normalize_origin(value: Any, expected: Optional[str]):
    assert origin_binding.normalize_origin(value) == expected


def test_refresh_claims_only_with_a_valid_origin():
    assert origin_binding.refresh_claims("https://Site.example/") == {"org": "https://site.example"}
    assert origin_binding.refresh_claims(None) == {}
    assert origin_binding.refresh_claims("null") == {}
    assert origin_binding.refresh_claims("") == {}


def test_cookie_origin_allowed_rules():
    allowed = origin_binding.cookie_origin_allowed
    # Sin encabezado Origin: se permite, lleve o no `org`
    assert allowed("https://a.example", None) is True
    assert allowed(None, None) is True
    # Con encabezado: igual al claim (comparando normalizado)
    assert allowed("https://a.example", "https://A.example/") is True
    assert allowed("https://a.example", "https://b.example") is False
    assert allowed("https://a.example", "http://a.example") is False
    assert allowed("https://a.example", "https://a.example:8443") is False
    # Sin claim, claim invalido, origen nulo, vacio o raro: se rechaza
    assert allowed(None, "https://a.example") is False
    assert allowed("", "https://a.example") is False
    assert allowed(5, "https://a.example") is False
    assert allowed("https://a.example", "null") is False
    assert allowed("https://a.example", "") is False
    assert allowed("https://a.example", "https://a.example/path") is False
    assert allowed(None, "null") is False


def test_origin_mismatch_throttle_is_per_user_and_origin_and_bounded(monkeypatch):
    security_events.reset()
    due = security_events._origin_mismatch_due
    window = security_events.ORIGIN_MISMATCH_THROTTLE_SECONDS
    assert due("u1", "https://a", 1000.0) is True
    assert due("u1", "https://a", 1001.0) is False
    assert due("u1", "https://b", 1001.0) is True
    assert due("u2", "https://a", 1001.0) is True
    assert due("u1", "https://a", 1000.0 + window - 1) is False
    assert due("u1", "https://a", 1000.0 + window + 1) is True
    # Memoria acotada: nunca supera el tope de claves aunque lleguen muchas
    monkeypatch.setattr(security_events, "ORIGIN_MISMATCH_MAX_KEYS", 50)
    security_events.reset()
    for i in range(500):
        due("u%d" % i, "https://x", 5000.0 + i * 0.001)
        assert len(security_events._origin_seen) <= 50
    # Las vencidas se podan al llegar una nueva
    security_events.reset()
    for i in range(10):
        due("u%d" % i, "https://x", 100.0)
    assert due("late", "https://x", 100.0 + window + 1) is True
    assert len(security_events._origin_seen) == 1
    security_events.reset()


# ---------------------------------------------------------------------------
# REST
# ---------------------------------------------------------------------------

@pytest_asyncio.fixture
async def env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_URL", str(tmp_path / "test.db"))
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path / "uploads"))
    (tmp_path / "uploads").mkdir(parents=True, exist_ok=True)
    await close_db()
    from app.database import run_migrations
    await run_migrations()
    test_app = _build_test_app()
    api_key, project_id = await _create_project_with_user(test_app, email=EMAIL, password=PASSWORD)
    yield {"app": test_app, "api_key": api_key, "project_id": project_id}
    await close_db()


async def _request(
    app: Any,
    method: str,
    path: str,
    origin: Optional[str] = None,
    cookie: Optional[str] = None,
    bearer: Optional[str] = None,
    json_body: Optional[Dict[str, Any]] = None,
):
    headers: Dict[str, str] = {}
    if origin is not None:
        headers["Origin"] = origin
    if cookie is not None:
        headers["Cookie"] = "refresh_token=" + cookie
    if bearer is not None:
        headers["Authorization"] = "Bearer " + bearer
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        return await ac.request(method, path, headers=headers, json=json_body)


async def _login(env: Dict[str, Any], origin: Optional[str]):
    return await _request(
        env["app"], "POST", "/api/v1/auth/login", origin=origin,
        json_body={"email": EMAIL, "password": PASSWORD, "api_key": env["api_key"]},
    )


def _cookie_of(resp: Any) -> str:
    for header in resp.headers.get_list("set-cookie"):
        if header.startswith("refresh_token=") and "Max-Age=0" not in header:
            return header.split("=", 1)[1].split(";", 1)[0]
    raise AssertionError("la respuesta no fijo la cookie de refresh")


def _claims(token: str) -> Dict[str, Any]:
    return jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])


async def _events(kind: str = security_events.KIND_REFRESH_ORIGIN_MISMATCH):
    return await security_events.list_events(await get_db(), kind=kind)


async def _disable_domain_enforcement() -> None:
    db = await get_db()
    await db.execute("UPDATE projects SET enforce_domain = 0")
    await db.commit()


async def test_login_binds_the_cookie_and_refresh_from_the_same_origin_works(env):
    login = await _login(env, SITE_A)
    assert login.status_code == 200, login.text
    cookie = _cookie_of(login)
    assert _claims(cookie)["org"] == SITE_A
    assert "org" not in _claims(login.json()["access_token"])

    resp = await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=SITE_A, cookie=cookie)
    assert resp.status_code == 200
    assert resp.json()["user_id"] == login.json()["user_id"]
    # El origen se compara normalizado (mayusculas y barra final)
    resp = await _request(env["app"], "POST", "/api/v1/auth/refresh", origin="HTTP://LOCALHOST:5173/", cookie=cookie)
    assert resp.status_code == 200
    assert await _events() == []


async def test_refresh_from_another_origin_is_rejected_like_an_expired_cookie(env):
    login = await _login(env, SITE_A)
    cookie = _cookie_of(login)

    for foreign in (SITE_B, EVIL, "null", "https://localhost:5173", "http://localhost:5173/x"):
        resp = await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=foreign, cookie=cookie)
        assert resp.status_code == 401, foreign
        assert resp.json() == {"error": {"code": "AUTH_REFRESH_EXPIRED"}}
        assert "access_token" not in resp.text
        # La cookie del usuario legitimo no se borra ni se reemplaza
        assert resp.headers.get_list("set-cookie") == []

    # Misma respuesta que sin cookie, para que no haya pistas
    nocookie = await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=EVIL)
    assert nocookie.status_code == 401
    assert nocookie.json() == {"error": {"code": "AUTH_REFRESH_EXPIRED"}}

    # El usuario legitimo sigue pudiendo renovar con la misma cookie
    ok = await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=SITE_A, cookie=cookie)
    assert ok.status_code == 200


async def test_session_with_the_cookie_from_another_origin_does_not_renew(env):
    login = await _login(env, SITE_A)
    cookie = _cookie_of(login)
    expired = create_access_token(
        {"sub": login.json()["user_id"], "project_id": env["project_id"], "role": "admin"}, -1
    )

    resp = await _request(env["app"], "GET", "/api/v1/auth/session", origin=EVIL, cookie=cookie)
    assert resp.status_code == 401
    assert resp.json() == {"error": {"code": "AUTH_REFRESH_EXPIRED"}}
    resp = await _request(env["app"], "GET", "/api/v1/auth/session", origin=EVIL, cookie=cookie, bearer=expired)
    assert resp.status_code == 401
    assert resp.json() == {"error": {"code": "AUTH_REFRESH_EXPIRED"}}
    assert resp.headers.get_list("set-cookie") == []

    ok = await _request(env["app"], "GET", "/api/v1/auth/session", origin=SITE_A, cookie=cookie)
    assert ok.status_code == 200 and ok.json()["renewed"] is True


async def test_token_without_org_is_rejected_when_the_request_has_origin(env):
    login = await _login(env, SITE_A)
    uid = login.json()["user_id"]
    legacy = create_refresh_token({"sub": uid, "project_id": env["project_id"], "role": "admin"})
    assert "org" not in _claims(legacy)

    resp = await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=SITE_A, cookie=legacy)
    assert resp.status_code == 401
    assert resp.json() == {"error": {"code": "AUTH_REFRESH_EXPIRED"}}
    resp = await _request(env["app"], "GET", "/api/v1/auth/session", origin=SITE_A, cookie=legacy)
    assert resp.status_code == 401

    # Sin Origin (cliente que no es navegador) se permite como hoy
    resp = await _request(env["app"], "POST", "/api/v1/auth/refresh", cookie=legacy)
    assert resp.status_code == 200
    resp = await _request(env["app"], "GET", "/api/v1/auth/session", cookie=legacy)
    assert resp.status_code == 200 and resp.json()["renewed"] is True


async def test_without_origin_the_bound_cookie_is_still_accepted(env):
    login = await _login(env, SITE_A)
    cookie = _cookie_of(login)
    resp = await _request(env["app"], "POST", "/api/v1/auth/refresh", cookie=cookie)
    assert resp.status_code == 200
    assert await _events() == []


async def test_register_binds_the_cookie_to_the_registering_origin(env, monkeypatch):
    monkeypatch.setattr(settings, "REGISTER_CAPTCHA_ENABLED", False)
    resp = await _request(
        env["app"], "POST", "/api/v1/auth/register", origin=SITE_A,
        json_body={"email": "new@example.com", "username": "newuser", "password": PASSWORD, "api_key": env["api_key"]},
    )
    assert resp.status_code == 201, resp.text
    cookie = _cookie_of(resp)
    assert _claims(cookie)["org"] == SITE_A

    assert (await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=SITE_A, cookie=cookie)).status_code == 200
    other = await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=SITE_B, cookie=cookie)
    assert other.status_code == 401 and other.json() == {"error": {"code": "AUTH_REFRESH_EXPIRED"}}


async def test_null_or_missing_origin_does_not_bind_the_cookie(env):
    # Sin validacion de dominio, un origen `null` o la falta de Origin llegan a emitir la cookie
    await _disable_domain_enforcement()
    for origin in ("null", None):
        login = await _login(env, origin)
        assert login.status_code == 200, login.text
        cookie = _cookie_of(login)
        assert "org" not in _claims(cookie)
        # Sin org y desde un navegador (con Origin): rechazada. Sin Origin: permitida.
        assert (await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=SITE_A, cookie=cookie)).status_code == 401
        assert (await _request(env["app"], "POST", "/api/v1/auth/refresh", origin="null", cookie=cookie)).status_code == 401
        assert (await _request(env["app"], "POST", "/api/v1/auth/refresh", cookie=cookie)).status_code == 200


async def test_binding_works_with_enforce_domain_off(env):
    # La defensa no depende del interruptor: con la validacion de dominio apagada tambien se liga al origen
    await _disable_domain_enforcement()
    login = await _login(env, EVIL)
    assert login.status_code == 200, login.text
    cookie = _cookie_of(login)
    assert _claims(cookie)["org"] == EVIL
    assert (await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=SITE_A, cookie=cookie)).status_code == 401
    assert (await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=EVIL, cookie=cookie)).status_code == 200


async def test_mismatch_event_is_recorded_and_throttled(env):
    login = await _login(env, SITE_A)
    uid = login.json()["user_id"]
    cookie = _cookie_of(login)

    for _ in range(4):
        resp = await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=EVIL, cookie=cookie)
        assert resp.status_code == 401
    events = await _events()
    assert len(events) == 1
    event = events[0]
    assert event["severity"] == "warning"
    assert event["project_id"] == env["project_id"]
    assert event["ip"]
    assert event["payload"]["user_id"] == uid
    assert event["payload"]["origin"] == EVIL
    assert cookie not in str(event) and login.json()["access_token"] not in str(event)

    # Otro origen del mismo usuario es otra fila; repetirlo no agrega mas
    await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=SITE_B, cookie=cookie)
    await _request(env["app"], "GET", "/api/v1/auth/session", origin=SITE_B, cookie=cookie)
    assert len(await _events()) == 2


async def test_mismatch_event_truncates_the_received_origin(env):
    login = await _login(env, SITE_A)
    cookie = _cookie_of(login)
    long_origin = "https://" + "a" * 250 + ".example"
    resp = await _request(env["app"], "POST", "/api/v1/auth/refresh", origin=long_origin, cookie=cookie)
    assert resp.status_code == 401
    events = await _events()
    assert len(events) == 1
    assert len(events[0]["payload"]["origin"]) == security_events.ORIGIN_MISMATCH_MAX_ORIGIN_CHARS


async def test_bearer_keeps_working_from_any_origin_without_the_cookie(env):
    login = await _login(env, SITE_A)
    token = login.json()["access_token"]

    me = await _request(env["app"], "GET", "/api/v1/auth/me", origin=EVIL, bearer=token)
    assert me.status_code == 200
    session = await _request(env["app"], "GET", "/api/v1/auth/session", origin=EVIL, bearer=token)
    assert session.status_code == 200 and session.json()["renewed"] is False
    assert await _events() == []


async def test_logout_still_clears_the_cookie(env):
    login = await _login(env, SITE_A)
    resp = await _request(env["app"], "POST", "/api/v1/auth/logout", origin=SITE_A, cookie=_cookie_of(login))
    assert resp.status_code == 204
    assert any("Max-Age=0" in h for h in resp.headers.get_list("set-cookie"))
