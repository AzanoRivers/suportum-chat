"""
b23: slug generado siempre por el servidor (T1) y rotacion de la api_key publica (T2).
Usa bases temporales (tmp_path), nunca la base real.
"""
import itertools
import json
import re

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

import app.api.v1.setup as setup_api
from app.config import settings
from app.core import security_events
from app.core.rate_limit import _buckets
from app.database import close_db, get_db
from intake_world import bearer, world  # noqa: F401  (fixture)

_ips = itertools.count(1)
SLUG_RE = re.compile(r"^[a-z0-9-]+-[0-9a-f]{6}$")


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
        yield {"ac": ac, "app": app}
    await close_db()


def _body(name="Mi Tienda", n=0, **extra):
    body = {"name": name, "admin_email": "a%d@example.com" % n, "admin_username": "admin%d" % n,
            "admin_password": "supersecret123", "language": "en"}
    body.update(extra)
    return body


async def _setup(env, body):
    ip = "10.8.%d.%d" % divmod(next(_ips), 250)
    return await env["ac"].post("/api/v1/setup", json=body, headers={"CF-Connecting-IP": ip})


async def _slug_of(project_id):
    db = await get_db()
    async with db.execute("SELECT slug FROM projects WHERE id = ?", (project_id,)) as cur:
        return (await cur.fetchone())["slug"]


async def test_slug_has_name_dash_code_format(env):
    resp = await _setup(env, _body(name="Mi Tienda", n=1))
    assert resp.status_code == 201, resp.text
    slug = await _slug_of(resp.json()["project_id"])
    assert SLUG_RE.match(slug) and slug.startswith("mi-tienda-")


async def test_same_name_twice_creates_both_with_different_slugs(env):
    a = await _setup(env, _body(n=1))
    b = await _setup(env, _body(n=2))
    assert a.status_code == b.status_code == 201
    assert a.json().keys() == b.json().keys()
    assert await _slug_of(a.json()["project_id"]) != await _slug_of(b.json()["project_id"])


async def test_client_slug_is_ignored_silently(env):
    resp = await _setup(env, _body(n=1, slug="elegido"))
    assert resp.status_code == 201, resp.text
    assert "slug" not in resp.json()
    slug = await _slug_of(resp.json()["project_id"])
    assert slug != "elegido" and not slug.startswith("elegido")
    bad = await _setup(env, _body(n=2, slug="NO VALIDO!!"))
    assert bad.status_code == 201


@pytest.mark.parametrize("name,prefix", [
    ("Café Ñandú", "caf-and-"),
    ("!!!", "project-"),
    ("  ---  ", "project-"),
    ("A" * 80, "a" * 33 + "-"),
])
async def test_slug_normalization(env, name, prefix):
    resp = await _setup(env, _body(name=name, n=1))
    assert resp.status_code == 201, resp.text
    slug = await _slug_of(resp.json()["project_id"])
    assert slug.startswith(prefix) and SLUG_RE.match(slug)


async def test_forced_collision_retries_with_another_code(env, monkeypatch):
    first = await _setup(env, _body(n=1))
    taken = await _slug_of(first.json()["project_id"])
    codes = iter([taken, taken, "mi-tienda-aaaaaa"])
    monkeypatch.setattr(setup_api, "_generate_slug", lambda name: next(codes))
    resp = await _setup(env, _body(n=2))
    assert resp.status_code == 201, resp.text
    assert await _slug_of(resp.json()["project_id"]) == "mi-tienda-aaaaaa"


async def test_persistent_collision_ends_in_generic_error(env, monkeypatch):
    first = await _setup(env, _body(n=1))
    taken = await _slug_of(first.json()["project_id"])
    calls = []
    monkeypatch.setattr(setup_api, "_generate_slug", lambda name: calls.append(1) or taken)
    resp = await _setup(env, _body(n=2))
    assert resp.status_code == 409 and resp.json() == {"error": {"code": "DATA_IN_USE"}}
    assert len(calls) == setup_api.SLUG_MAX_ATTEMPTS


async def test_patch_cannot_change_slug(env):
    resp = await _setup(env, _body(n=1))
    pid = resp.json()["project_id"]
    before = await _slug_of(pid)
    login = await env["ac"].post("/api/v1/auth/login", json={
        "email": "a1@example.com", "password": "supersecret123", "api_key": resp.json()["api_key"]})
    token = login.json()["access_token"]
    patched = await env["ac"].patch("/api/v1/projects/me", json={"slug": "hack", "name": "Otro"},
                                    headers={"Authorization": "Bearer " + token})
    assert patched.status_code == 200
    assert await _slug_of(pid) == before


# ---------------------------------------------------------------------------
# T2: rotate-key
# ---------------------------------------------------------------------------

ROTATE = "/api/v1/projects/me/rotate-key"


@pytest.fixture(autouse=True)
def _clean_buckets():
    _buckets.clear()
    security_events.reset()
    yield
    _buckets.clear()


async def _verify(world, key, origin="https://shop.example.com"):
    resp = await world.ac.get("/api/v1/projects/verify", params={"api_key": key}, headers={"Origin": origin})
    return resp.json()["status"]


async def test_rotate_returns_new_key_and_old_one_stops_working(world):
    await world.exec("UPDATE projects SET domain = 'shop.example.com' WHERE id = 'proj-a'")
    assert await _verify(world, "sproj_key_a") == "ready"
    resp = await world.ac.post(ROTATE, headers=bearer(world.users["admin_a"]))
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert set(data) == {"api_key", "warning"} and data["warning"] == "UPDATE_EVERYWHERE"
    assert re.match(r"^sproj_[0-9a-f]{32}$", data["api_key"]) and data["api_key"] != "sproj_key_a"
    assert await _verify(world, "sproj_key_a") == "not_found"
    # La nueva funciona y el dominio enlazado se conserva
    assert await _verify(world, data["api_key"]) == "ready"
    assert await _verify(world, data["api_key"], origin="https://otro.example.com") == "domain_mismatch"
    rows = await world.sql("SELECT domain FROM projects WHERE id = 'proj-a'")
    assert rows[0]["domain"] == "shop.example.com"
    # El JWT del admin sigue valiendo (lleva project_id, no la clave)
    me = await world.ac.get("/api/v1/projects/me", headers=bearer(world.users["admin_a"]))
    assert me.status_code == 200 and me.json()["api_key"] == data["api_key"]


@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_rotate_is_admin_only(world, user):
    resp = await world.ac.post(ROTATE, headers=bearer(world.users[user]))
    assert resp.status_code == 403 and resp.json() == {"error": {"code": "FORBIDDEN"}}
    assert (await world.sql("SELECT api_key FROM projects WHERE id = 'proj-a'"))[0]["api_key"] == "sproj_key_a"
    assert (await world.ac.post(ROTATE)).status_code == 401


async def test_rotate_rate_limit_five_per_hour_per_project(world):
    headers = bearer(world.users["admin_a"])
    for _ in range(5):
        assert (await world.ac.post(ROTATE, headers=headers)).status_code == 200
    blocked = await world.ac.post(ROTATE, headers=headers)
    assert blocked.status_code == 429
    assert blocked.json() == {"error": {"code": "RATE_LIMITED"}}
    assert blocked.headers["retry-after"] == "3600"
    # Otro proyecto no comparte el limite
    assert (await world.ac.post(ROTATE, headers=bearer(world.users["admin_b"]))).status_code == 200


async def test_rotate_leaves_security_event_without_the_key(world):
    resp = await world.ac.post(ROTATE, headers=bearer(world.users["admin_a"]))
    new_key = resp.json()["api_key"]
    db = await get_db()
    events = await security_events.list_events(db, kind="project_key_rotated")
    assert len(events) == 1
    ev = events[0]
    assert ev["project_id"] == "proj-a" and ev["severity"] == "info" and ev["payload"] == {"user_id": "admin_a"}
    raw = json.dumps(ev)
    assert new_key not in raw and "sproj_key_a" not in raw


async def test_rotating_one_project_does_not_touch_the_other(world):
    await world.ac.post(ROTATE, headers=bearer(world.users["admin_a"]))
    rows = await world.sql("SELECT id, api_key FROM projects ORDER BY id")
    by_id = {r["id"]: r["api_key"] for r in rows}
    assert by_id["proj-b"] == "sproj_key_b" and by_id["proj-a"] != "sproj_key_a"
    assert await _verify(world, "sproj_key_b") != "not_found"


async def test_socket_handshake_reads_the_database_not_a_cache(world):
    from app.core.project import get_project_by_api_key
    db = await get_db()
    assert (await get_project_by_api_key("sproj_key_a", db)) is not None
    resp = await world.ac.post(ROTATE, headers=bearer(world.users["admin_a"]))
    assert (await get_project_by_api_key("sproj_key_a", db)) is None
    assert (await get_project_by_api_key(resp.json()["api_key"], db))["id"] == "proj-a"


# ---------------------------------------------------------------------------
# T4: enforce_domain
# ---------------------------------------------------------------------------

ME = "/api/v1/projects/me"


async def _policy(world, value, user="admin_a"):
    return await world.ac.patch(ME, json={"enforce_domain": value}, headers=bearer(world.users[user]))


async def test_enforce_domain_defaults_to_true_and_is_exposed(world):
    rows = await world.sql("SELECT enforce_domain FROM projects ORDER BY id")
    assert [r["enforce_domain"] for r in rows] == [1, 1]
    me = await world.ac.get(ME, headers=bearer(world.users["admin_a"]))
    assert me.json()["enforce_domain"] is True


async def test_enforce_domain_new_project_via_setup_is_strict(env):
    resp = await _setup(env, _body(n=1))
    db = await get_db()
    async with db.execute("SELECT enforce_domain FROM projects WHERE id = ?", (resp.json()["project_id"],)) as cur:
        assert (await cur.fetchone())["enforce_domain"] == 1


async def test_strict_mode_still_rejects_other_or_missing_domain(world):
    await world.exec("UPDATE projects SET domain = 'shop.example.com' WHERE id = 'proj-a'")
    assert await _verify(world, "sproj_key_a") == "ready"
    assert await _verify(world, "sproj_key_a", origin="https://evil.example.com") == "domain_mismatch"
    no_origin = await world.ac.get("/api/v1/projects/verify", params={"api_key": "sproj_key_a"})
    assert no_origin.json()["status"] == "domain_mismatch"


async def test_policy_off_accepts_any_origin_without_binding(world):
    assert (await _policy(world, False)).status_code == 200
    assert await _verify(world, "sproj_key_a", origin="https://anything.example.com") == "ready"
    no_origin = await world.ac.get("/api/v1/projects/verify", params={"api_key": "sproj_key_a"})
    assert no_origin.json()["status"] == "ready"
    assert (await world.sql("SELECT domain FROM projects WHERE id = 'proj-a'"))[0]["domain"] is None
    # La clave sigue siendo obligatoria
    assert await _verify(world, "sproj_nope") == "not_found"
    # Volver a estricto: vuelve a enlazar en el primer verify
    assert (await _policy(world, True)).status_code == 200
    assert await _verify(world, "sproj_key_a") == "ready"
    assert await _verify(world, "sproj_key_a", origin="https://other.example.com") == "domain_mismatch"


async def test_policy_change_is_admin_only_and_strictly_boolean(world):
    for user in ("agent_a", "client_ana"):
        assert (await _policy(world, False, user)).status_code == 403
    for bad in ("false", 0, 1, "yes", None, [], {}):
        resp = await world.ac.patch(ME, json={"enforce_domain": bad}, headers=bearer(world.users["admin_a"]))
        if bad is None:
            assert resp.status_code == 200
        else:
            assert resp.status_code == 400, (bad, resp.text)
    assert (await world.sql("SELECT enforce_domain FROM projects WHERE id = 'proj-a'"))[0]["enforce_domain"] == 1


async def test_policy_change_is_isolated_per_project_and_audited(world):
    assert (await _policy(world, False)).status_code == 200
    rows = {r["id"]: r["enforce_domain"] for r in await world.sql("SELECT id, enforce_domain FROM projects")}
    assert rows == {"proj-a": 0, "proj-b": 1}
    db = await get_db()
    events = await security_events.list_events(db, kind="project_domain_policy_changed")
    assert len(events) == 1 and events[0]["project_id"] == "proj-a"
    assert events[0]["payload"] == {"user_id": "admin_a", "enforce_domain": False}
    # Sin cambio real no se registra otro evento
    await _policy(world, False)
    assert len(await security_events.list_events(db, kind="project_domain_policy_changed")) == 1
