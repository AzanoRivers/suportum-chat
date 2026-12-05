"""
Mundo de pruebas del ingreso de ordenes (b21): base temporal con migraciones, dos proyectos y usuarios de cada rol.
Nunca toca la base real: se apunta settings.DATABASE_URL a un archivo en tmp_path.
"""
import copy
from typing import Dict, Optional

import pytest_asyncio
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from httpx import ASGITransport, AsyncClient
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.v1.router import router as v1_router
from app.config import settings
from app.core.auth import create_access_token
from app.core.cors import DynamicCORSMiddleware
from app.core.errors import http_exception_handler, validation_exception_handler
from app.database import close_db, get_db, run_migrations

PA = "proj-a"
PB = "proj-b"
KEY_A = "sproj_key_a"
KEY_B = "sproj_key_b"
BASE = "/api/v1/integrations"

VALID_BODY: dict = {
    "external_order_id": "SHOP-1042",
    "type": "boosting",
    "title": "Boost WoW 1500 a 2100 rating",
    "customer": {"email": "ana@correo.com", "name": "Ana Perez", "external_id": "user_881"},
    "payment": {
        "id": "pi_3NxABC", "status": "paid", "amount": 49.90, "currency": "USD", "provider": "stripe",
    },
    "priority": "high",
    "due_at": "2026-12-10T00:00:00Z",
    "notes": "Cuenta en servidor EU",
    "items": [{"sku": "WOW-BOOST-15", "name": "Boost 1500-2100", "quantity": 1, "unit_amount": 49.90}],
    "details": {"server": "EU", "amount": 1, "_secret": "x", "reference": "pisado"},
}


def body(**overrides) -> dict:
    data = copy.deepcopy(VALID_BODY)
    data.update(overrides)
    return data


def _build_app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(DynamicCORSMiddleware)
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    app.include_router(v1_router, prefix="/api/v1")
    return app


def bearer(user: Dict[str, str]) -> Dict[str, str]:
    token = create_access_token({"sub": user["id"], "project_id": user["project"], "role": user["role"]}, 15)
    return {"Authorization": "Bearer " + token}


def skey(key: str, **extra: str) -> Dict[str, str]:
    headers = {"Authorization": "Bearer " + key}
    headers.update(extra)
    return headers


class World:
    def __init__(self, ac: AsyncClient) -> None:
        self.ac = ac
        self.users: Dict[str, Dict[str, str]] = {}

    async def make_key(self, admin: str = "admin_a", label: str = "Tienda", ips: Optional[list] = None) -> dict:
        payload: dict = {"label": label}
        if ips is not None:
            payload["allowed_ips"] = ips
        resp = await self.ac.post(BASE + "/keys", json=payload, headers=bearer(self.users[admin]))
        assert resp.status_code == 201, resp.text
        return resp.json()

    async def sql(self, query: str, params: tuple = ()) -> list:
        db = await get_db()
        async with db.execute(query, params) as cur:
            return [dict(r) for r in await cur.fetchall()]

    async def exec(self, query: str, params: tuple = ()) -> None:
        db = await get_db()
        await db.execute(query, params)
        await db.commit()


@pytest_asyncio.fixture
async def world(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_URL", str(tmp_path / "intake.db"))
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path / "up"))
    (tmp_path / "up").mkdir()
    await close_db()
    await run_migrations()
    db = await get_db()
    await db.execute("INSERT INTO projects (id, name, slug, api_key) VALUES (?, 'A', 'a', ?)", (PA, KEY_A))
    await db.execute("INSERT INTO projects (id, name, slug, api_key) VALUES (?, 'B', 'b', ?)", (PB, KEY_B))
    rows = [
        ("admin_a", PA, "admin@a.test", "admin_a", "admin"),
        ("agent_a", PA, "agent@a.test", "agent_a", "agent"),
        ("client_ana", PA, "Ana@Correo.com", "ana", "client"),
        ("client_otro", PA, "otro@correo.com", "otro", "client"),
        ("admin_b", PB, "admin@b.test", "admin_b", "admin"),
        ("agent_b", PB, "agent@b.test", "agent_b", "agent"),
        ("client_b", PB, "ana@correo.com", "ana_b", "client"),
    ]
    for uid, project, email, username, role in rows:
        await db.execute(
            "INSERT INTO users (id, project_id, email, username, password, role) VALUES (?, ?, ?, ?, 'x', ?)",
            (uid, project, email, username, role),
        )
    await db.commit()
    async with AsyncClient(transport=ASGITransport(app=_build_app()), base_url="http://test") as ac:
        w = World(ac)
        for uid, project, _email, _username, role in rows:
            w.users[uid] = {"id": uid, "project": project, "role": role}
        yield w
    await close_db()
