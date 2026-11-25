"""
Test de subida de imagen (con texto) a una sala directa (direct:a:b).

Cubre:
- La carpeta en disco no contiene ':' (invalido en Windows) y el archivo se guarda.
- La URL publica apunta al archivo real en disco.
- El texto viaja con la imagen (content_type text+image) y el mensaje emitido
  trae la identidad de quien lo envia (user_id/username/role).
- Un usuario ajeno a la sala directa no puede subir (403). Desde la feature 18 la sala directa es una fila de
  `direct_chats` (el fixture la siembra con la migracion real): sin conversacion, ni siquiera un participante potencial
  puede subir. Las reglas de cerrado, oculto, inactivo y bloqueado estan en test_direct_inbox.py.
"""
import io
from pathlib import Path

import aiosqlite
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from PIL import Image

import app.api.v1.upload as upload_module
import app.core.direct_chats as direct_chats_module
from app.config import settings
from app.core.guards import get_scoped_project
from app.database import get_db
from direct_helpers import create_direct_tables, seed_direct

PROJECT = "p1"
ROOM = "direct:u1:u2"


class FakeSio:
    def __init__(self):
        self.emitted = []

    async def emit(self, event, data, **kwargs):
        self.emitted.append((event, data))


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 30), (200, 30, 30)).save(buf, format="PNG")
    return buf.getvalue()


@pytest_asyncio.fixture
async def client(tmp_path, monkeypatch):
    conn = await aiosqlite.connect(":memory:")
    await conn.executescript(
        """
        CREATE TABLE projects (id TEXT PRIMARY KEY, api_key TEXT, is_active INTEGER DEFAULT 1);
        CREATE TABLE users (
            id TEXT PRIMARY KEY, project_id TEXT, username TEXT, role TEXT, is_active INTEGER DEFAULT 1,
            banned INTEGER NOT NULL DEFAULT 0, banned_until TEXT DEFAULT NULL
        );
        CREATE TABLE messages (
            id TEXT PRIMARY KEY, project_id TEXT, room_id TEXT, sender_id TEXT,
            content TEXT, content_type TEXT,
            created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );
        CREATE TABLE attachments (
            id TEXT PRIMARY KEY, project_id TEXT, message_id TEXT, room_id TEXT,
            filename TEXT, original_name TEXT, size_bytes INTEGER,
            width INTEGER, height INTEGER, url TEXT
        );
        INSERT INTO projects (id, api_key) VALUES ('p1', 'key123');
        INSERT INTO users (id, project_id, username, role) VALUES ('u1', 'p1', 'ana', 'client');
        INSERT INTO users (id, project_id, username, role) VALUES ('u2', 'p1', 'bob', 'agent');
        INSERT INTO users (id, project_id, username, role) VALUES ('u3', 'p1', 'eve', 'client');
        """
    )
    await create_direct_tables(conn)
    await seed_direct(conn, "u1", "u2", opened_by="u2")

    fake_sio = FakeSio()
    monkeypatch.setattr(upload_module, "sio", fake_sio)
    monkeypatch.setattr(direct_chats_module, "sio", fake_sio)
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path))

    state = {"user_id": "u1", "role": "client"}

    async def override_scoped():
        return {"project": {"id": PROJECT, "name": "P"}, "user_id": state["user_id"], "role": state["role"]}

    async def override_db():
        return conn

    app = FastAPI()
    app.include_router(upload_module.router, prefix="/upload")
    app.dependency_overrides[get_scoped_project] = override_scoped
    app.dependency_overrides[get_db] = override_db

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        c.fake_sio = fake_sio
        c.state = state
        c.upload_dir = Path(tmp_path)
        yield c
    await conn.close()


async def test_direct_room_upload_with_caption(client):
    res = await client.post(
        f"/upload/{ROOM}",
        files={"file": ("pic.png", _png_bytes(), "image/png")},
        data={"content": "mira esto"},
    )
    assert res.status_code == 200, res.text
    url = res.json()["attachment"]["url"]

    # Sin ':' en la parte de disco y el archivo existe donde apunta la URL.
    assert ":" not in url
    on_disk = client.upload_dir / url[len("/uploads/"):]
    assert on_disk.is_file()

    (payload,) = [d for e, d in client.fake_sio.emitted if e == "message:new"]
    assert payload["content"] == "mira esto"
    assert payload["content_type"] == "text+image"
    assert payload["user_id"] == "u1"
    assert payload["username"] == "ana"
    assert payload["role"] == "client"
    assert payload["attachment"]["url"] == url


async def test_direct_room_upload_without_caption_is_image(client):
    res = await client.post(
        f"/upload/{ROOM}",
        files={"file": ("pic.png", _png_bytes(), "image/png")},
    )
    assert res.status_code == 200, res.text
    (payload,) = [d for e, d in client.fake_sio.emitted if e == "message:new"]
    assert payload["content"] == ""
    assert payload["content_type"] == "image"


async def test_outsider_cannot_upload_to_direct_room(client):
    client.state["user_id"] = "u3"
    res = await client.post(
        f"/upload/{ROOM}",
        files={"file": ("pic.png", _png_bytes(), "image/png")},
    )
    assert res.status_code == 403
    assert client.fake_sio.emitted == []


async def test_direct_room_upload_notifies_the_other_participant(client):
    res = await client.post(f"/upload/{ROOM}", files={"file": ("foto.png", _png_bytes(), "image/png")})
    assert res.status_code == 200
    notify = [(d, e) for e, d in client.fake_sio.emitted if e == "message:notify"]
    assert [d for d, _ in notify] == [{"room_id": ROOM}]
