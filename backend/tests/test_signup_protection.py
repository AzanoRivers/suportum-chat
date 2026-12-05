"""
Registro seguro (b07 seccion 10): captcha de suma, limites por IP y globales, interruptor de circuito y eventos de
seguridad. Cubre el contrato publico: hacia afuera solo existen RATE_LIMITED (429, Retry-After grueso) y
CAPTCHA_INVALID (400, con un captcha nuevo), sin pistas del motivo real.
"""
import asyncio
import itertools
import json
import random
import time
from uuid import uuid4

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

from app.config import Settings, settings
from app.core import captcha, cleanup, security_events, signup_guard
from app.database import close_db, get_db

_ips = itertools.count(1)
CAPTCHA_KEYS = {"captcha_id", "width", "height", "strokes", "noise", "expires_in"}


def _build_test_app():
    from fastapi import FastAPI
    from fastapi.exceptions import RequestValidationError
    from starlette.exceptions import HTTPException as StarletteHTTPException

    from app.api.v1.router import router as v1_router
    from app.core.errors import http_exception_handler, validation_exception_handler

    app = FastAPI()
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    app.include_router(v1_router, prefix="/api/v1")
    return app


@pytest_asyncio.fixture
async def env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_URL", str(tmp_path / "t.db"))
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path / "up"))
    (tmp_path / "up").mkdir()
    await close_db()
    from app.database import run_migrations
    await run_migrations()
    app = _build_test_app()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers={"Origin": "http://localhost:5173"}) as ac:
        resp = await ac.post("/api/v1/setup", json={
            "name": "Test Project", "admin_email": "admin@example.com", "admin_username": "adminuser",
            "admin_password": "supersecret123", "language": "en"})
        assert resp.status_code == 201, resp.text
        yield {"ac": ac, "api_key": resp.json()["api_key"], "project_id": resp.json()["project_id"]}
    await close_db()


def _ip() -> str:
    return "10.0.%d.%d" % divmod(next(_ips), 250)


def _answer_for(captcha_id: str) -> str:
    return captcha._challenges[captcha_id][0]


async def _new_captcha(ac, ip):
    resp = await ac.get("/api/v1/auth/captcha", headers={"CF-Connecting-IP": ip})
    assert resp.status_code == 200, resp.text
    return resp.json()["captcha_id"]


_emails = itertools.count(1)


async def _register(env, ip=None, with_captcha=True, answer=None, captcha_id=None):
    """Registra una cuenta nueva. Con captcha obtiene y resuelve un desafio valido salvo que se indique otro."""
    ip = ip or _ip()
    n = next(_emails)
    body = {"email": "u%d@example.com" % n, "username": "user%d" % n, "password": "supersecret123",
            "api_key": env["api_key"]}
    if with_captcha:
        cid = captcha_id if captcha_id is not None else await _new_captcha(env["ac"], ip)
        body["captcha_id"] = cid
        body["captcha_answer"] = answer if answer is not None else _answer_for(cid)
    return await env["ac"].post("/api/v1/auth/register", json=body, headers={"CF-Connecting-IP": ip})


async def _events(kind=None):
    return await security_events.list_events(await get_db(), kind=kind)


async def _seed(count, ip="9.9.9.9", age_seconds=0, project_id="p"):
    db = await get_db()
    now = int(time.time())
    for _ in range(count):
        await db.execute(
            "INSERT INTO account_creations (id, ip, project_id, user_id, created_at)"
            " VALUES (?, ?, ?, 'u', datetime(?, 'unixepoch'))",
            (uuid4().hex, ip, project_id, now - age_seconds))
    await db.commit()


def _assert_rate_limited(resp):
    assert resp.status_code == 429
    assert resp.json() == {"error": {"code": "RATE_LIMITED"}}
    retry = int(resp.headers["Retry-After"])
    assert retry % 30 == 0 and 30 <= retry <= 300
    assert not [h for h in resp.headers if h.lower().startswith("x-ratelimit")]


# ------------------------------------------------------------------ glifos

def test_every_symbol_has_strokes_and_stays_in_canvas():
    for ch in "0123456789+=?":
        assert captcha.FONT[ch] and all(len(s) >= 2 for s in captcha.FONT[ch])
    strokes = captcha.render_text("19+9=?", random.Random(1))
    assert strokes
    for poly in strokes:
        for x, y in poly:
            assert 0 <= x <= captcha.WIDTH and 0 <= y <= captcha.HEIGHT


def test_glyph_rendering_is_deterministic_with_seed_and_varies_otherwise():
    assert captcha.render_text("12+3=?", random.Random(7)) == captcha.render_text("12+3=?", random.Random(7))
    assert captcha.render_text("12+3=?", random.Random(7)) != captcha.render_text("12+3=?", random.Random(8))
    assert captcha.render_noise(random.Random(3)) == captcha.render_noise(random.Random(3))


def test_challenge_never_contains_the_text_or_answer_fields():
    ch = captcha.new_challenge("1.1.1.1", random.Random(5))
    assert set(ch) == CAPTCHA_KEYS
    assert ch["width"] == 220 and ch["height"] == 80 and ch["expires_in"] == settings.CAPTCHA_TTL_SECONDS
    for poly in ch["strokes"] + ch["noise"]:
        assert all(isinstance(v, (int, float)) for pt in poly for v in pt)
    dumped = json.dumps(ch)
    assert "answer" not in dumped and "text" not in dumped


# ------------------------------------------------------------------ captcha

async def test_register_with_valid_captcha_succeeds(env):
    resp = await _register(env)
    assert resp.status_code == 201, resp.text


async def test_captcha_endpoint_contract(env):
    resp = await env["ac"].get("/api/v1/auth/captcha")
    assert resp.status_code == 200
    assert set(resp.json()) == CAPTCHA_KEYS
    assert resp.headers["cache-control"] == "no-store"


async def test_wrong_answer_returns_single_code_with_new_captcha_and_old_id_is_dead(env):
    ip = _ip()
    cid = await _new_captcha(env["ac"], ip)
    wrong = str(int(_answer_for(cid)) + 1)
    resp = await _register(env, ip=ip, captcha_id=cid, answer=wrong)
    assert resp.status_code == 400
    err = resp.json()["error"]
    assert err["code"] == "CAPTCHA_INVALID" and set(err) == {"code", "captcha"}
    new_id = err["captcha"]["captcha_id"]
    assert new_id != cid
    # el id viejo no sirve ni con la respuesta correcta (un solo uso)
    again = await _register(env, ip=ip, captcha_id=cid, answer=_answer_for(new_id))
    assert again.json()["error"]["code"] == "CAPTCHA_INVALID"
    # un desafio nuevo si sirve
    fresh = again.json()["error"]["captcha"]["captcha_id"]
    ok = await _register(env, ip=ip, captcha_id=fresh, answer=_answer_for(fresh))
    assert ok.status_code == 201


@pytest.mark.parametrize("case", ["missing", "unknown", "expired", "reused", "nondigit", "toolong"])
async def test_every_captcha_failure_looks_identical(env, monkeypatch, case):
    ip = _ip()
    if case == "missing":
        resp = await _register(env, ip=ip, with_captcha=False)
    elif case == "unknown":
        resp = await _register(env, ip=ip, captcha_id="nope", answer="5")
    elif case == "expired":
        cid = await _new_captcha(env["ac"], ip)
        answer = _answer_for(cid)
        real = captcha._now
        monkeypatch.setattr(captcha, "_now", lambda: real() + settings.CAPTCHA_TTL_SECONDS + 1)
        resp = await _register(env, ip=ip, captcha_id=cid, answer=answer)
    elif case == "reused":
        cid = await _new_captcha(env["ac"], ip)
        answer = _answer_for(cid)
        assert (await _register(env, ip=ip, captcha_id=cid, answer=answer)).status_code == 201
        resp = await _register(env, ip=ip, captcha_id=cid, answer=answer)
    elif case == "nondigit":
        cid = await _new_captcha(env["ac"], ip)
        resp = await _register(env, ip=ip, captcha_id=cid, answer="ab")
    else:
        cid = await _new_captcha(env["ac"], ip)
        resp = await _register(env, ip=ip, captcha_id=cid, answer="1234")
    assert resp.status_code == 400
    err = resp.json()["error"]
    assert err["code"] == "CAPTCHA_INVALID" and set(err) == {"code", "captcha"}
    assert set(err["captcha"]) == CAPTCHA_KEYS


async def test_captcha_id_is_single_use_and_not_bound_to_ip(env):
    cid = await _new_captcha(env["ac"], "1.2.3.4")
    resp = await _register(env, ip="5.6.7.8", captcha_id=cid)
    assert resp.status_code == 201


async def test_captcha_failures_per_ip_block_with_generic_rate_limit_and_abuse_event(env, monkeypatch):
    monkeypatch.setattr(settings, "CAPTCHA_MAX_FAILS_PER_10MIN", 3)
    ip = _ip()
    for _ in range(3):
        assert (await _register(env, ip=ip, captcha_id="x", answer="1")).status_code == 400
    for _ in range(4):
        _assert_rate_limited(await _register(env, ip=ip, with_captcha=False))
    db = await get_db()
    events = await security_events.list_events(db, kind="CAPTCHA_ABUSE")
    assert len(events) == 1 and events[0]["ip"] == ip and events[0]["severity"] == "warning"
    assert events[0]["payload"]["hits"] == 4
    # otra IP no se ve afectada
    assert (await _register(env)).status_code == 201


async def test_captcha_generation_limited_per_ip(env, monkeypatch):
    monkeypatch.setattr(settings, "CAPTCHA_MAX_PER_MINUTE", 3)
    ip = _ip()
    for _ in range(3):
        await _new_captcha(env["ac"], ip)
    _assert_rate_limited(await env["ac"].get("/api/v1/auth/captcha", headers={"CF-Connecting-IP": ip}))
    await _new_captcha(env["ac"], _ip())


def test_active_challenges_are_bounded_and_oldest_evicted(monkeypatch):
    monkeypatch.setattr(settings, "CAPTCHA_MAX_ACTIVE", 5)
    first = captcha.new_challenge("1.1.1.1")["captcha_id"]
    for _ in range(10):
        captcha.new_challenge("1.1.1.1")
    assert captcha.active_count() <= 5 and first not in captcha._challenges


async def test_captcha_can_be_disabled(env, monkeypatch):
    monkeypatch.setattr(settings, "REGISTER_CAPTCHA_ENABLED", False)
    assert (await _register(env, with_captcha=False)).status_code == 201
    assert (await env["ac"].get("/api/v1/auth/captcha")).status_code == 404


# ------------------------------------------------------------------ limites

async def test_ip_per_minute_limit_blocks_third_with_coarse_retry_after(env):
    ip = _ip()
    assert (await _register(env, ip=ip)).status_code == 201
    assert (await _register(env, ip=ip)).status_code == 201
    _assert_rate_limited(await _register(env, ip=ip))
    assert (await _register(env)).status_code == 201  # otra IP sigue


async def test_ip_per_hour_limit_counts_from_table_in_a_moving_window(env, monkeypatch):
    monkeypatch.setattr(settings, "REGISTER_IP_MAX_PER_HOUR", 3)
    ip = _ip()
    await _seed(3, ip=ip, age_seconds=600)  # fuera del minuto, dentro de la hora
    _assert_rate_limited(await _register(env, ip=ip))
    ip2 = _ip()
    await _seed(5, ip=ip2, age_seconds=3700)  # fuera de la hora: no cuentan
    assert (await _register(env, ip=ip2)).status_code == 201


async def test_global_per_minute_limit(env, monkeypatch):
    monkeypatch.setattr(settings, "REGISTER_GLOBAL_MAX_PER_MINUTE", 3)
    await _seed(3, ip="8.8.8.8", age_seconds=5)
    _assert_rate_limited(await _register(env))


async def test_all_block_reasons_return_identical_responses(env, monkeypatch):
    ip = _ip()
    await _seed(2, ip=ip, age_seconds=5)
    r1 = await _register(env, ip=ip)  # ip por minuto
    monkeypatch.setattr(settings, "REGISTER_IP_MAX_PER_HOUR", 2)
    ip2 = _ip()
    await _seed(2, ip=ip2, age_seconds=1000)
    r2 = await _register(env, ip=ip2)  # ip por hora
    monkeypatch.setattr(settings, "REGISTER_IP_MAX_PER_HOUR", 10)
    monkeypatch.setattr(settings, "REGISTER_GLOBAL_MAX_PER_MINUTE", 1)
    r3 = await _register(env)  # global por minuto
    monkeypatch.setattr(settings, "REGISTER_GLOBAL_MAX_PER_MINUTE", 30)
    monkeypatch.setattr(settings, "REGISTER_GLOBAL_MAX_PER_HOUR", 3)
    r4 = await _register(env)  # circuito
    for r in (r1, r2, r3, r4):
        _assert_rate_limited(r)
        assert r.content == r1.content
        assert sorted(r.headers.keys()) == sorted(r1.headers.keys())


async def test_limits_run_before_captcha_so_blocked_requests_do_not_spend_challenges(env):
    ip = _ip()
    await _seed(2, ip=ip, age_seconds=5)
    cid = await _new_captcha(env["ac"], ip)
    resp = await _register(env, ip=ip, captcha_id=cid, answer="1")
    _assert_rate_limited(resp)
    assert cid in captcha._challenges


def test_coarse_retry_after_rounding():
    f = signup_guard.coarse_retry_after
    assert [f(0), f(1), f(30), f(31), f(61), f(299), f(300), f(3600)] == [30, 30, 30, 60, 90, 300, 300, 300]


async def test_parallel_requests_do_not_exceed_global_per_minute(env, monkeypatch):
    monkeypatch.setattr(settings, "REGISTER_GLOBAL_MAX_PER_MINUTE", 3)
    monkeypatch.setattr(settings, "REGISTER_IP_MAX_PER_MINUTE", 100)
    monkeypatch.setattr(settings, "REGISTER_CAPTCHA_ENABLED", False)
    results = await asyncio.gather(*[_register(env, with_captcha=False) for _ in range(10)])
    assert sorted(r.status_code for r in results) == [201] * 3 + [429] * 7
    db = await get_db()
    async with db.execute("SELECT COUNT(*) FROM account_creations") as cur:
        assert (await cur.fetchone())[0] == 3


# ------------------------------------------------------------------ circuito

async def test_circuit_opens_blocks_event_has_full_payload_and_closes_when_window_drops(env, monkeypatch):
    monkeypatch.setattr(settings, "REGISTER_GLOBAL_MAX_PER_HOUR", 5)
    await _seed(3, ip="7.7.7.7", age_seconds=1000, project_id="pa")
    await _seed(2, ip="6.6.6.6", age_seconds=1100, project_id="pb")
    _assert_rate_limited(await _register(env))
    events = await _events("REGISTRATION_CIRCUIT_OPEN")
    assert len(events) == 1 and events[0]["severity"] == "critical" and events[0]["resolved_at"] is None
    p = events[0]["payload"]
    assert {"triggered_at", "window_seconds", "limit", "count_in_window", "top_ips", "top_projects",
            "per_minute_peak", "settings_snapshot", "server_started_at"} <= set(p)
    assert p["limit"] == 5 and p["count_in_window"] == 5 and p["window_seconds"] == 3600
    assert p["top_ips"][0] == {"ip": "7.7.7.7", "count": 3}
    assert p["top_projects"][0] == {"project_id": "pa", "count": 3}
    assert p["settings_snapshot"]["REGISTER_GLOBAL_MAX_PER_HOUR"] == 5
    for _ in range(3):
        _assert_rate_limited(await _register(env))
    # la ventana baja: las filas viejas salen
    db = await get_db()
    await db.execute("UPDATE account_creations SET created_at = datetime('now', '-2 hours')")
    await db.commit()
    signup_guard._circuit.last_eval = 0.0  # saltar el cache de 5 s
    assert (await _register(env)).status_code == 201
    closed = (await _events("REGISTRATION_CIRCUIT_OPEN"))[0]
    assert closed["resolved_at"] is not None
    assert closed["payload"]["blocked_attempts"] == 4
    assert closed["payload"]["duration_seconds"] >= 0 and "closed_at" in closed["payload"]


async def test_circuit_never_exceeds_limit_in_parallel(env, monkeypatch):
    monkeypatch.setattr(settings, "REGISTER_GLOBAL_MAX_PER_HOUR", 3)
    monkeypatch.setattr(settings, "REGISTER_IP_MAX_PER_MINUTE", 100)
    monkeypatch.setattr(settings, "REGISTER_GLOBAL_MAX_PER_MINUTE", 100)
    monkeypatch.setattr(settings, "REGISTER_CAPTCHA_ENABLED", False)
    results = await asyncio.gather(*[_register(env, with_captcha=False) for _ in range(10)])
    assert sorted(r.status_code for r in results) == [201] * 3 + [429] * 7
    db = await get_db()
    async with db.execute("SELECT COUNT(*) FROM account_creations") as cur:
        assert (await cur.fetchone())[0] == 3


async def test_orphan_circuit_event_is_closed_after_restart_when_window_already_dropped(env, monkeypatch):
    db = await get_db()
    await security_events.open_circuit_event(db, {"triggered_at": "2020-01-01T00:00:00Z", "blocked_attempts": 7})
    resp = await _register(env)  # la ventana esta vacia: el evento huerfano se cierra
    assert resp.status_code == 201
    ev = (await _events("REGISTRATION_CIRCUIT_OPEN"))[0]
    assert ev["resolved_at"] is not None and ev["payload"]["closed_reason"] == "restart_reconcile"


# ------------------------------------------------------------------ eventos

async def test_rate_limited_events_are_deduplicated_per_ip(env):
    ip = _ip()
    await _seed(2, ip=ip, age_seconds=5)
    for _ in range(25):
        _assert_rate_limited(await _register(env, ip=ip, with_captcha=False))
    events = await _events("REGISTRATION_RATE_LIMITED")
    assert len(events) == 1
    assert events[0]["payload"]["hits"] == 25 and events[0]["ip"] == ip
    assert events[0]["severity"] == "warning"


async def test_list_events_filters_by_kind_since_and_limit(env):
    db = await get_db()
    for i in range(3):
        await security_events.record_event(db, "X_KIND", "info", {"i": i})
    await security_events.record_event(db, "OTHER", "info", {})
    assert len(await security_events.list_events(db, kind="X_KIND")) == 3
    assert len(await security_events.list_events(db, limit=2)) == 2
    assert len(await security_events.list_events(db, since="2999-01-01T00:00:00Z")) == 0
    assert len(await security_events.list_events(db, since="2000-01-01T00:00:00Z")) == 4


async def test_security_event_log_line_is_structured(env, caplog):
    db = await get_db()
    with caplog.at_level("WARNING", logger="suportum.security"):
        await security_events.record_event(db, "X_KIND", "info", {"hits": 3}, ip="1.2.3.4")
    assert "security_event kind=X_KIND ip=1.2.3.4 count=3" in caplog.text


async def test_event_table_failure_does_not_break_registration_or_blocking(env):
    db = await get_db()
    await db.execute("DROP TABLE security_events")
    await db.commit()
    ip = _ip()
    assert (await _register(env, ip=ip)).status_code == 201
    assert (await _register(env, ip=ip)).status_code == 201
    _assert_rate_limited(await _register(env, ip=ip))


async def test_creations_table_failure_falls_back_to_memory_limits(env):
    db = await get_db()
    await db.execute("DROP TABLE account_creations")
    await db.commit()
    ip = _ip()
    assert (await _register(env, ip=ip)).status_code == 201
    assert (await _register(env, ip=ip)).status_code == 201
    _assert_rate_limited(await _register(env, ip=ip))


# ------------------------------------------------------------------ limpieza y config

async def test_purge_removes_old_records_but_keeps_open_circuit_event(env):
    db = await get_db()
    await db.execute("INSERT INTO account_creations (id, ip, created_at) VALUES ('ida', 'a', datetime('now', '-8 days'))")
    await db.execute("INSERT INTO account_creations (id, ip, created_at) VALUES ('idb', 'b', datetime('now', '-1 days'))")
    old = "datetime('now', '-200 days')"
    await db.execute("INSERT INTO security_events (id, kind, severity, created_at, payload) VALUES"
                     " ('e1', 'CAPTCHA_ABUSE', 'warning', %s, '{}')" % old)
    await db.execute("INSERT INTO security_events (id, kind, severity, created_at, payload) VALUES"
                     " ('e2', 'REGISTRATION_CIRCUIT_OPEN', 'critical', %s, '{}')" % old)
    await db.execute("INSERT INTO security_events (id, kind, severity, created_at, resolved_at, payload) VALUES"
                     " ('e3', 'REGISTRATION_CIRCUIT_OPEN', 'critical', %s, datetime('now', '-199 days'), '{}')" % old)
    await db.commit()
    await cleanup.purge_signup_records()
    async with db.execute("SELECT ip FROM account_creations") as cur:
        assert [r[0] for r in await cur.fetchall()] == ["b"]
    async with db.execute("SELECT id FROM security_events ORDER BY id") as cur:
        assert [r[0] for r in await cur.fetchall()] == ["e2"]


@pytest.mark.parametrize("name", [
    "REGISTER_IP_MAX_PER_HOUR", "REGISTER_IP_MAX_PER_MINUTE", "REGISTER_GLOBAL_MAX_PER_MINUTE",
    "REGISTER_GLOBAL_MAX_PER_HOUR", "CAPTCHA_TTL_SECONDS", "CAPTCHA_MAX_FAILS_PER_10MIN", "CAPTCHA_MAX_PER_MINUTE",
    "CAPTCHA_MAX_ACTIVE", "ACCOUNT_CREATIONS_RETENTION_DAYS", "SECURITY_EVENTS_RETENTION_DAYS"])
def test_invalid_config_values_are_rejected(name):
    for bad in (0, -1):
        with pytest.raises(ValidationError):
            Settings(_env_file=None, SECRET_KEY="x", **{name: bad})


def test_config_defaults():
    s = Settings(_env_file=None, SECRET_KEY="x")
    assert (s.REGISTER_IP_MAX_PER_HOUR, s.REGISTER_IP_MAX_PER_MINUTE, s.REGISTER_GLOBAL_MAX_PER_MINUTE,
            s.REGISTER_GLOBAL_MAX_PER_HOUR) == (10, 2, 30, 1000)
    assert s.REGISTER_CAPTCHA_ENABLED is True and s.CAPTCHA_TTL_SECONDS == 120
    assert (s.CAPTCHA_MAX_FAILS_PER_10MIN, s.CAPTCHA_MAX_PER_MINUTE, s.CAPTCHA_MAX_ACTIVE) == (10, 20, 5000)
    assert (s.ACCOUNT_CREATIONS_RETENTION_DAYS, s.SECURITY_EVENTS_RETENTION_DAYS) == (7, 180)


# ------------------------------------------------------------------ memoria acotada (captcha)

def test_captcha_windows_are_bounded_by_hard_cap(monkeypatch):
    monkeypatch.setattr(captcha, "MAX_TRACKED_KEYS", 50)
    for i in range(500):
        captcha.register_generation("ip%d" % i)
        captcha.record_fail("ip%d" % i)
    assert len(captcha._generation.hits) <= 50 and len(captcha._failures.hits) <= 50
    assert "ip499" in captcha._generation.hits and "ip0" not in captcha._generation.hits  # cae la mas vieja


def test_captcha_windows_sweep_with_their_own_window(monkeypatch):
    clock = {"t": 1000.0}
    monkeypatch.setattr(captcha, "_now", lambda: clock["t"])
    captcha.register_generation("a")
    captcha.record_fail("a")
    clock["t"] += 61  # vence la de generacion (60 s) pero no la de fallos (600 s)
    captcha.register_generation("b")
    captcha.record_fail("b")
    assert "a" not in captcha._generation.hits and "a" in captcha._failures.hits
    clock["t"] += 600
    captcha.register_generation("c")
    captcha.record_fail("c")
    assert list(captcha._failures.hits) == ["c"] and list(captcha._generation.hits) == ["c"]


def test_captcha_add_does_not_scan_whole_dict(monkeypatch):
    for i in range(3000):
        captcha.register_generation("ip%d" % i)
    touched = []
    real = captcha._Window._recent
    monkeypatch.setattr(captcha._Window, "_recent", lambda self, k, n: touched.append(k) or real(self, k, n))
    captcha.register_generation("ip-new")
    assert touched == []  # add no recorre las claves


# ------------------------------------------------------------------ memoria y filas acotadas (eventos)

async def test_aggregated_events_memory_is_bounded_and_hits_not_lost_on_eviction(env, monkeypatch):
    monkeypatch.setattr(security_events, "MAX_AGG_ENTRIES", 5)
    monkeypatch.setattr(security_events, "FLUSH_EVERY", 1000)
    db = await get_db()
    for _ in range(4):
        await security_events.record_aggregated(db, "X_AGG", "victim", "s")
    for i in range(30):
        await security_events.record_aggregated(db, "X_AGG", "ip%d" % i, "s")
        assert len(security_events._agg) <= 5
    rows = [e for e in await security_events.list_events(db, kind="X_AGG", limit=1000) if e["ip"] == "victim"]
    assert len(rows) == 1 and rows[0]["payload"]["hits"] == 4  # el desalojo volco el contador


async def test_aggregated_events_prune_by_window_and_flush_pending(env, monkeypatch):
    monkeypatch.setattr(security_events, "FLUSH_EVERY", 1000)
    db = await get_db()
    for _ in range(3):
        await security_events.record_aggregated(db, "X_AGG", "old", "s")
    st = security_events._agg[("X_AGG", "old", "s")]
    st.started -= security_events.AGG_WINDOW_SECONDS + 5
    security_events._last_prune = 0.0
    await security_events.record_aggregated(db, "X_AGG", "other", "s")
    assert ("X_AGG", "old", "s") not in security_events._agg
    ev = [e for e in await security_events.list_events(db, kind="X_AGG") if e["ip"] == "old"][0]
    assert ev["payload"]["hits"] == 3


async def test_new_aggregated_rows_per_hour_are_capped_and_only_counted_in_memory(env, monkeypatch, caplog):
    monkeypatch.setattr(security_events, "MAX_NEW_AGG_ROWS_PER_HOUR", 5)
    db = await get_db()
    with caplog.at_level("WARNING", logger="suportum.security"):
        for i in range(12):
            await security_events.record_aggregated(db, "X_AGG", "ip%d" % i, "s")
    assert len(await security_events.list_events(db, kind="X_AGG", limit=1000)) == 5
    assert security_events.suppressed_total() == 7
    assert "security_event suppressed" in caplog.text
    # una IP que ya tiene fila sigue acumulando hits
    await security_events.record_aggregated(db, "X_AGG", "ip0", "s")
    assert security_events._agg[("X_AGG", "ip0", "s")].hits == 2


# ------------------------------------------------------------------ circuito, loops, privacidad, Retry-After

async def test_orphan_circuit_event_is_adopted_after_restart_when_window_still_full(env, monkeypatch):
    monkeypatch.setattr(settings, "REGISTER_GLOBAL_MAX_PER_HOUR", 3)
    await _seed(3, ip="7.7.7.7", age_seconds=600)
    db = await get_db()
    event_id = await security_events.open_circuit_event(
        db, {"triggered_at": "2020-01-01T00:00:00Z", "blocked_attempts": 7})
    _assert_rate_limited(await _register(env))  # tras el "reinicio" (estado limpio) adopta el evento abierto
    assert signup_guard._circuit.open and signup_guard._circuit.event_id == event_id
    events = await _events("REGISTRATION_CIRCUIT_OPEN")
    assert len(events) == 1 and events[0]["resolved_at"] is None
    assert signup_guard._circuit.blocked == 8


def test_lock_is_bound_to_the_running_event_loop():
    async def grab():
        return signup_guard._get_lock()

    loop1, loop2 = asyncio.new_event_loop(), asyncio.new_event_loop()
    try:
        a = loop1.run_until_complete(grab())
        a2 = loop1.run_until_complete(grab())
        b = loop2.run_until_complete(grab())
    finally:
        loop1.close()
        loop2.close()
    assert a is a2 and b is not a


async def test_logs_and_bodies_never_contain_challenge_or_answer(env, caplog):
    ip = _ip()
    with caplog.at_level("DEBUG"):
        cid = await _new_captcha(env["ac"], ip)
        answer = _answer_for(cid)
        wrong = str((int(answer) + 1) % 1000)
        resp = await _register(env, ip=ip, captcha_id=cid, answer=wrong)
        ok_cid = await _new_captcha(env["ac"], ip)
        ok_answer = _answer_for(ok_cid)
        ok = await _register(env, ip=ip, captcha_id=ok_cid, answer=ok_answer)
    assert resp.status_code == 400 and ok.status_code == 201
    for secret in (cid, ok_cid):  # ids largos: sin falsos positivos por subcadena
        assert secret not in caplog.text and secret not in ok.text
    assert cid not in resp.text  # el 400 trae un desafio NUEVO, nunca el consumido
    # respuestas (1 a 3 digitos): nunca como token suelto en logs ni como campo de las respuestas
    for answer_value in (answer, wrong, ok_answer):
        assert answer_value not in caplog.text.split()
    assert "captcha_answer" not in caplog.text and "captcha_answer" not in resp.text
    assert "answer" not in resp.json()["error"]["captcha"] and "text" not in resp.json()["error"]["captcha"]


async def test_captcha_generation_429_has_coarse_retry_after(env, monkeypatch):
    monkeypatch.setattr(settings, "CAPTCHA_MAX_PER_MINUTE", 2)
    ip = _ip()
    for _ in range(2):
        await _new_captcha(env["ac"], ip)
    _assert_rate_limited(await env["ac"].get("/api/v1/auth/captcha", headers={"CF-Connecting-IP": ip}))


async def test_captcha_failure_limit_429_has_coarse_retry_after(env, monkeypatch):
    monkeypatch.setattr(settings, "CAPTCHA_MAX_FAILS_PER_10MIN", 2)
    ip = _ip()
    for _ in range(2):
        assert (await _register(env, ip=ip, captcha_id="x", answer="1")).status_code == 400
    resp = await _register(env, ip=ip, with_captcha=False)
    _assert_rate_limited(resp)
    assert int(resp.headers["Retry-After"]) % 30 == 0


async def test_captcha_failure_does_not_consume_generation_quota(env, monkeypatch):
    monkeypatch.setattr(settings, "CAPTCHA_MAX_PER_MINUTE", 3)
    monkeypatch.setattr(settings, "CAPTCHA_MAX_FAILS_PER_10MIN", 100)
    ip = _ip()
    await _new_captcha(env["ac"], ip)  # 1 de 3
    for _ in range(5):  # cada fallo entrega un desafio nuevo en el 400 sin gastar cuota
        assert (await _register(env, ip=ip, captcha_id="x", answer="1")).status_code == 400
    assert len(captcha._generation.hits[ip]) == 1
    await _new_captcha(env["ac"], ip)
    await _new_captcha(env["ac"], ip)



# ------------------------------------------------------------------ DATA_IN_USE y uuid

async def _register_body(env, email, username, ip):
    cid = await _new_captcha(env["ac"], ip)
    return await env["ac"].post("/api/v1/auth/register", json={
        "email": email, "username": username, "password": "supersecret123", "api_key": env["api_key"],
        "captcha_id": cid, "captcha_answer": _answer_for(cid)}, headers={"CF-Connecting-IP": ip})


async def test_duplicate_email_and_username_both_answer_data_in_use(env, monkeypatch):
    monkeypatch.setattr(settings, "REGISTER_IP_MAX_PER_MINUTE", 100)
    monkeypatch.setattr(settings, "REGISTER_IP_MAX_PER_HOUR", 100)
    ip = _ip()
    assert (await _register_body(env, "dup@example.com", "dupuser", ip)).status_code == 201
    same_email = await _register_body(env, "dup@example.com", "other1", ip)
    same_user = await _register_body(env, "other2@example.com", "dupuser", ip)
    for resp in (same_email, same_user):
        assert resp.status_code == 409
        assert resp.json() == {"error": {"code": "DATA_IN_USE"}}
    assert same_email.content == same_user.content


async def test_register_hashes_before_insert_in_success_and_conflict(env, monkeypatch):
    import app.api.v1.auth as auth_api
    monkeypatch.setattr(settings, "REGISTER_IP_MAX_PER_MINUTE", 100)
    monkeypatch.setattr(settings, "REGISTER_IP_MAX_PER_HOUR", 100)
    calls = []
    real = auth_api.hash_password
    monkeypatch.setattr(auth_api, "hash_password", lambda p: calls.append(1) or real(p))
    ip = _ip()
    await _register_body(env, "t@example.com", "tuser", ip)
    await _register_body(env, "t@example.com", "tuser", ip)
    assert len(calls) == 2


async def test_creation_row_gets_a_uuid_text_id_and_is_purged(env):
    await _register(env)
    db = await get_db()
    async with db.execute("SELECT id, typeof(id) FROM account_creations") as cur:
        rows = [tuple(r) for r in await cur.fetchall()]
    assert len(rows) == 1 and rows[0][1] == "text" and len(rows[0][0]) == 32
    await db.execute("UPDATE account_creations SET created_at = datetime('now', '-8 days')")
    await db.commit()
    await cleanup.purge_signup_records()
    async with db.execute("SELECT COUNT(*) FROM account_creations") as cur:
        assert (await cur.fetchone())[0] == 0
