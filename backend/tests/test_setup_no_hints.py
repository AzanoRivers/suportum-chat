"""
b07 seccion 11.3: POST /setup sin pistas. Slug, correo y usuario repetidos responden lo mismo (409 DATA_IN_USE),
el hash de contrasena se gasta en todos los caminos y el resto de IntegrityError sigue como INTERNAL_ERROR.
Un proyecto nuevo siempre tiene project_id propio, asi que un choque de correo/usuario real no ocurre: se simula
con una base proxy que lanza el IntegrityError que emitiria SQLite.
"""
import itertools
from sqlite3 import IntegrityError

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.database import close_db, get_db

_ips = itertools.count(1)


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
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield {"ac": ac, "app": app}
    await close_db()


def _body(slug=None, n=0):
    body = {"name": "Proj %d" % n, "admin_email": "a%d@example.com" % n, "admin_username": "admin%d" % n,
            "admin_password": "supersecret123", "language": "en"}
    if slug:
        body["slug"] = slug
    return body


async def _setup(env, body):
    ip = "10.9.%d.%d" % divmod(next(_ips), 250)
    return await env["ac"].post("/api/v1/setup", json=body, headers={"CF-Connecting-IP": ip})


class _ProxyDB:
    """Delega en la base real pero hace fallar el INSERT de users con el IntegrityError indicado."""

    def __init__(self, real, message):
        self._real = real
        self._message = message

    def execute(self, sql, *args, **kwargs):
        if sql.lstrip().upper().startswith("INSERT INTO USERS"):
            raise IntegrityError(self._message)
        return self._real.execute(sql, *args, **kwargs)

    async def rollback(self):
        await self._real.rollback()

    async def commit(self):
        await self._real.commit()


async def _with_forced_error(env, message):
    real = await get_db()

    async def _fake():
        return _ProxyDB(real, message)

    env["app"].dependency_overrides[get_db] = _fake
    try:
        return await _setup(env, _body(n=next(_ips) + 100))
    finally:
        env["app"].dependency_overrides.pop(get_db, None)


async def test_slug_email_and_username_conflicts_are_identical(env):
    first = await _setup(env, _body(slug="taken-slug", n=1))
    assert first.status_code == 201, first.text

    same_slug = await _setup(env, _body(slug="taken-slug", n=2))
    same_email = await _with_forced_error(env, "UNIQUE constraint failed: users.project_id, users.email")
    same_user = await _with_forced_error(env, "UNIQUE constraint failed: users.project_id, users.username")

    responses = (same_slug, same_email, same_user)
    for resp in responses:
        assert resp.status_code == 409
        assert resp.json() == {"error": {"code": "DATA_IN_USE"}}
    assert same_slug.content == same_email.content == same_user.content
    for resp in responses[1:]:
        assert dict(resp.headers) == dict(responses[0].headers)


async def test_other_integrity_errors_stay_internal_error(env):
    resp = await _with_forced_error(env, "UNIQUE constraint failed: projects.api_key")
    assert resp.json() == {"error": {"code": "INTERNAL_ERROR"}}


async def test_setup_hashes_once_in_success_and_in_every_conflict(env, monkeypatch):
    import app.api.v1.setup as setup_api
    calls = []
    real = setup_api.hash_password
    monkeypatch.setattr(setup_api, "hash_password", lambda p: calls.append(1) or real(p))

    assert (await _setup(env, _body(slug="dup-slug", n=1))).status_code == 201
    assert len(calls) == 1
    assert (await _setup(env, _body(slug="dup-slug", n=2))).status_code == 409
    assert len(calls) == 2
    assert (await _with_forced_error(env, "UNIQUE constraint failed: users.project_id, users.email")).status_code == 409
    assert len(calls) == 3


async def test_old_codes_and_check_slug_are_gone(env):
    await _setup(env, _body(slug="x-slug", n=1))
    resp = await env["ac"].get("/api/v1/setup/check-slug/x-slug")
    assert resp.status_code in (404, 405)
    dup = await _setup(env, _body(slug="x-slug", n=2))
    assert dup.json()["error"]["code"] not in ("SLUG_TAKEN", "EMAIL_TAKEN", "USERNAME_TAKEN")
