"""
Tests del historial REST (GET /messages/{room_id}).

Cubre:
- Mismo contrato que el historial por socket: user_id, username, role, adjunto.
- Los mensajes de /test y /testadmin muestran la identidad simulada, nunca la del admin real.
- Paginacion por before_id con has_more; el cursor `before` (timestamp) anterior se rechaza.
- Acceso a la sala: un usuario ajeno a un chat de Soporte recibe 403.
"""
import aiosqlite
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

import app.api.v1.messages as messages_module
from app.core.guards import get_scoped_project
from app.database import get_db

PROJECT = "p1"


@pytest_asyncio.fixture
async def api():
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row
    await conn.executescript(
        """
        CREATE TABLE users (id TEXT PRIMARY KEY, project_id TEXT, username TEXT, role TEXT);
        CREATE TABLE tickets (id TEXT PRIMARY KEY, project_id TEXT, client_id TEXT);
        CREATE TABLE messages (
            id TEXT PRIMARY KEY, project_id TEXT, room_id TEXT, sender_id TEXT,
            content TEXT, content_type TEXT, created_at TEXT, simulated_as TEXT
        );
        CREATE TABLE attachments (
            id TEXT PRIMARY KEY, message_id TEXT, url TEXT,
            width INTEGER, height INTEGER, size_bytes INTEGER
        );
        INSERT INTO users VALUES ('a1', 'p1', 'boss', 'admin');
        INSERT INTO users VALUES ('c1', 'p1', 'ana', 'client');
        INSERT INTO users VALUES ('c2', 'p1', 'bob', 'client');
        INSERT INTO tickets VALUES ('t1', 'p1', 'c1');
        INSERT INTO messages VALUES ('m1', 'p1', 'general', 'c1', 'hola', 'text', '2026-10-20T10:00:01Z', NULL);
        INSERT INTO messages VALUES ('m2', 'p1', 'general', 'a1', 'simulado', 'text', '2026-10-20T10:00:02Z', 'user');
        INSERT INTO messages VALUES ('m3', 'p1', 'general', 'a1', 'soporte falso', 'text', '2026-10-20T10:00:03Z', 'admin');
        INSERT INTO messages VALUES ('m4', 'p1', 'general', 'c1', 'con foto', 'text+image', '2026-10-20T10:00:04Z', NULL);
        INSERT INTO attachments VALUES ('at1', 'm4', '/uploads/x.webp', 600, 400, 1234);
        INSERT INTO messages VALUES ('s1', 'p1', 'ticket:t1', 'c1', 'privado', 'text', '2026-10-20T10:00:05Z', NULL);
        """
    )

    state = {"user_id": "c1", "role": "client"}

    async def override_scoped():
        return {"project": {"id": PROJECT, "name": "P"}, "user_id": state["user_id"], "role": state["role"]}

    async def override_db():
        return conn

    app = FastAPI()
    app.include_router(messages_module.router, prefix="/messages")
    app.dependency_overrides[get_scoped_project] = override_scoped
    app.dependency_overrides[get_db] = override_db

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        client.state = state
        yield client
    await conn.close()


async def test_contract_matches_socket_history(api):
    body = (await api.get("/messages/general")).json()
    by_id = {m["id"]: m for m in body["messages"]}
    assert body["has_more"] is False
    assert [m["id"] for m in body["messages"]] == ["m1", "m2", "m3", "m4"]
    assert by_id["m1"]["user_id"] == "c1" and by_id["m1"]["username"] == "ana" and by_id["m1"]["role"] == "client"
    # Adjunto incluido
    assert by_id["m4"]["attachment"]["url"] == "/uploads/x.webp"
    assert "attachment" not in by_id["m1"]


async def test_simulated_messages_never_reveal_the_admin(api):
    by_id = {m["id"]: m for m in (await api.get("/messages/general")).json()["messages"]}
    assert by_id["m2"]["user_id"] == "sim:user" and by_id["m2"]["username"] == "Test User"
    assert by_id["m2"]["role"] == "client"
    assert by_id["m3"]["user_id"] == "sim:admin" and by_id["m3"]["role"] == "admin"
    revealed = [m for m in by_id.values() if m["id"] in ("m2", "m3") and "boss" in str(m.values())]
    assert revealed == []
    assert "sender_id" not in by_id["m2"] and "sender_username" not in by_id["m2"]


async def test_pagination_with_before_id_and_has_more(api):
    page1 = (await api.get("/messages/general?limit=2")).json()
    assert [m["id"] for m in page1["messages"]] == ["m3", "m4"] and page1["has_more"] is True
    page2 = (await api.get("/messages/general?limit=2&before_id=m3")).json()
    assert [m["id"] for m in page2["messages"]] == ["m1", "m2"] and page2["has_more"] is False


async def test_legacy_timestamp_cursor_is_rejected(api):
    res = await api.get("/messages/general?before=2026-10-20T10:00:03Z")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"


async def test_limit_is_clamped(api):
    body = (await api.get("/messages/general?limit=0")).json()
    assert len(body["messages"]) == 1  # minimo 1


async def test_support_chat_is_private_to_owner_and_staff(api):
    # El dueno lo ve
    assert (await api.get("/messages/ticket:t1")).status_code == 200
    # Otro cliente no
    api.state["user_id"], api.state["role"] = "c2", "client"
    assert (await api.get("/messages/ticket:t1")).status_code == 403
    # El admin si
    api.state["user_id"], api.state["role"] = "a1", "admin"
    assert (await api.get("/messages/ticket:t1")).status_code == 200
