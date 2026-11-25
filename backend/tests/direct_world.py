"""
Mundo de pruebas del Buzon (feature 18): una base en memoria con TODAS las migraciones reales, un Socket.IO falso y un
cliente HTTP con los routers de directos, mensajes y subida. Lo comparten test_direct_inbox.py, test_direct_socket.py y
test_direct_commands.py (importan las fixtures `world` y `api`).

Usuarios del proyecto p1 (ids ordenados por texto: a1 < a2 < c1 < c2 < c3 < g1 < g2):
  a1 boss admin   a2 chief admin   g1 agent agent   g2 agent2 agent   c1 ana client   c2 bob client   c3 carl client
y x1 (otro proyecto, p2).
"""
import io
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

import aiosqlite
import pytest_asyncio
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from httpx import ASGITransport, AsyncClient
from PIL import Image
from starlette.exceptions import HTTPException as StarletteHTTPException

import app.api.v1.direct_chats as direct_api
import app.api.v1.messages as messages_api
import app.api.v1.upload as upload_api
import app.core.cleanup as cleanup_module
import app.core.direct_chats as direct_chats
import app.core.rate_limit as rate_limit
import app.core.tickets as core_tickets
import app.database as database
import app.sockets.events as events
from app.config import settings
from app.core.errors import http_exception_handler, validation_exception_handler
from app.core.guards import get_scoped_project
from app.database import get_db as real_get_db  # la original: `database.get_db` se reemplaza en la fixture
from app.sockets.connections import connected

PROJECT = "p1"
API_KEY = "key123"
NS = "/" + API_KEY

USERS = (
    ("a1", "boss", "admin"), ("a2", "chief", "admin"), ("g1", "agent", "agent"), ("g2", "agent2", "agent"),
    ("c1", "ana", "client"), ("c2", "bob", "client"), ("c3", "carl", "client"),
)


class FakeSio:
    def __init__(self) -> None:
        self.sessions: Dict[str, dict] = {}
        self.emitted: List[tuple] = []
        self.entered: List[tuple] = []
        self.left: List[tuple] = []
        self.room_map: Dict[str, List[str]] = {}

    async def get_session(self, sid, namespace=None):
        return self.sessions.get(sid)

    async def save_session(self, sid, session, namespace=None):
        self.sessions[sid] = session

    async def emit(self, event, data, **kwargs):
        self.emitted.append((event, data, kwargs))

    async def enter_room(self, sid, room, namespace=None):
        self.entered.append((sid, room))

    async def leave_room(self, sid, room, namespace=None):
        self.left.append((sid, room))

    def rooms(self, sid, namespace=None):
        return list(self.room_map.get(sid, []))

    # Ayudas de lectura para las aserciones
    def of(self, event: str) -> List[tuple]:
        return [(d, k) for e, d, k in self.emitted if e == event]

    def to_room(self, event: str, room: str) -> List[dict]:
        return [d for e, d, k in self.emitted if e == event and k.get("room") == room]

    def errors(self) -> List[str]:
        return [d["code"] for e, d, _k in self.emitted if e == "error"]

    def clear(self) -> None:
        self.emitted.clear()


@dataclass
class World:
    db: aiosqlite.Connection
    sio: FakeSio
    upload_dir: Any
    state: Dict[str, str] = field(default_factory=lambda: {"user_id": "a1", "role": "admin", "project": PROJECT})

    async def add_user(
        self, user_id: str, username: str, role: str = "client", project: str = PROJECT, active: int = 1,
        banned: int = 0,
    ) -> None:
        await self.db.execute(
            "INSERT INTO users (id, project_id, email, username, password, role, is_active, banned)"
            " VALUES (?, ?, ?, ?, 'x', ?, ?, ?)",
            (user_id, project, user_id + "@x.com", username, role, active, banned),
        )
        await self.db.commit()

    async def set_user(self, user_id: str, **columns: Any) -> None:
        sets = ", ".join(k + " = ?" for k in columns)
        await self.db.execute("UPDATE users SET " + sets + " WHERE id = ?", (*columns.values(), user_id))
        await self.db.commit()

    async def add_message(
        self, room: str, sender: str, content: str = "hola", content_type: str = "text", created_at: str = "",
        msg_id: Optional[str] = None,
    ) -> str:
        message_id = msg_id or "m-" + str(len(await self.rows("SELECT id FROM messages")) + 1)
        await self.db.execute(
            "INSERT INTO messages (id, project_id, room_id, sender_id, content, content_type, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, COALESCE(NULLIF(?, ''), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))",
            (message_id, PROJECT, room, sender, content, content_type, created_at),
        )
        await self.db.commit()
        return message_id

    async def rows(self, sql: str, params: tuple = ()) -> List[tuple]:
        async with self.db.execute(sql, params) as cur:
            return [tuple(r) for r in await cur.fetchall()]

    async def one(self, sql: str, params: tuple = ()) -> Optional[tuple]:
        found = await self.rows(sql, params)
        return found[0] if found else None

    async def chat(self, user_x: str, user_y: str) -> Optional[tuple]:
        """(id, status, unread de x, unread de y, oculto de x, oculto de y) de la conversacion de la pareja."""
        room = direct_chats.room_id_for(user_x, user_y)
        chat = await self.one("SELECT id, status FROM direct_chats WHERE project_id = ? AND room_id = ?", (PROJECT, room))
        if chat is None:
            return None
        info = []
        for user in (user_x, user_y):
            member = await self.one(
                "SELECT unread_count, hidden_at FROM direct_chat_members WHERE chat_id = ? AND user_id = ?",
                (chat[0], user),
            )
            info.append(member)
        return (chat[0], chat[1], info[0][0], info[1][0], info[0][1] is not None, info[1][1] is not None)

    async def open_direct(self, opener: str, target: str) -> str:
        """Abre la conversacion por el servicio (como lo haria el REST) y devuelve su room_id."""
        outcome = await direct_chats.open_chat(self.db, PROJECT, opener, await self.role_of(opener), target)
        assert outcome.ok, outcome.code
        return direct_chats.room_id_for(opener, target)

    async def role_of(self, user_id: str) -> str:
        row = await self.one("SELECT role FROM users WHERE id = ?", (user_id,))
        return row[0] if row else ""

    def session(self, user_id: str, role: str, sid: Optional[str] = None) -> str:
        """Registra la sesion de un socket de `user_id` y lo marca como conectado. Devuelve su sid."""
        sid = sid or "sid-" + user_id
        self.sio.sessions[sid] = {
            "user_id": user_id, "project_id": PROJECT, "role": role, "namespace": NS, "rooms": [],
        }
        connected.setdefault(NS, {})[user_id] = sid
        return sid

    async def join(self, user_id: str, role: str, room: str) -> str:
        sid = self.session(user_id, role)
        await events.on_room_join(NS, sid, {"room_id": room})
        return sid

    async def send(self, user_id: str, role: str, room: str, content: str, content_type: str = "text") -> str:
        sid = self.session(user_id, role)
        await events.on_message_send(NS, sid, {"room_id": room, "content": content, "content_type": content_type})
        return sid


@pytest_asyncio.fixture
async def world(monkeypatch, tmp_path):
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row

    async def fake_get_db():
        return conn

    # run_migrations y los modulos que importaron get_db por nombre usan esta base
    monkeypatch.setattr(database, "get_db", fake_get_db)
    await database.run_migrations()

    await conn.execute(
        "INSERT INTO projects (id, name, slug, api_key) VALUES (?, 'P', 'p', ?)", (PROJECT, API_KEY),
    )
    await conn.execute("INSERT INTO projects (id, name, slug, api_key) VALUES ('p2', 'Q', 'q', 'key-other')")
    await conn.commit()

    fake_sio = FakeSio()
    w = World(db=conn, sio=fake_sio, upload_dir=tmp_path)
    for user_id, username, role in USERS:
        await w.add_user(user_id, username, role)
    await w.add_user("x1", "outsider", "client", project="p2")

    monkeypatch.setattr(events, "sio", fake_sio)
    monkeypatch.setattr(events, "get_db", fake_get_db)
    monkeypatch.setattr(events, "check_rate_limit", lambda *a, **k: True)
    monkeypatch.setattr(direct_chats, "sio", fake_sio)
    monkeypatch.setattr(core_tickets, "sio", fake_sio)
    monkeypatch.setattr(upload_api, "sio", fake_sio)
    monkeypatch.setattr(cleanup_module, "get_db", fake_get_db)
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path))
    rate_limit._buckets.clear()
    connected.pop(NS, None)
    events._pending_deliveries.clear()
    try:
        yield w
    finally:
        connected.pop(NS, None)
        rate_limit._buckets.clear()
        await conn.close()


@pytest_asyncio.fixture
async def api(world):
    """Cliente HTTP con /direct-chats, /messages y /upload. El usuario sale de `world.state` (cambiarlo es "iniciar sesion")."""
    async def override_scoped():
        return {
            "project": {"id": world.state["project"], "name": "P"},
            "user_id": world.state["user_id"],
            "role": world.state["role"],
        }

    async def override_db():
        return world.db

    app = FastAPI()
    app.include_router(direct_api.router, prefix="/direct-chats")
    app.include_router(messages_api.router, prefix="/messages")
    app.include_router(upload_api.router, prefix="/upload")
    # Los mismos manejadores de error que main.py: lo que ve el cliente es `{ "error": { "code" } }`
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    app.dependency_overrides[get_scoped_project] = override_scoped
    app.dependency_overrides[real_get_db] = override_db

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        client.world = world
        yield client


def as_user(world_or_api: Any, user_id: str, role: str, project: str = PROJECT) -> None:
    w = getattr(world_or_api, "world", world_or_api)
    w.state.update({"user_id": user_id, "role": role, "project": project})


def png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 30), (20, 120, 220)).save(buf, format="PNG")
    return buf.getvalue()
