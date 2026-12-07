"""
Un AGENTE bloqueado no puede hacer absolutamente nada (a diferencia de un cliente bloqueado, que solo pierde la
escritura y sigue leyendo).

Cubre:
- Guarda comun de REST (`get_scoped_project`): un agente bloqueado recibe 403 USER_BANNED en cualquier endpoint; un cliente
  bloqueado, un agente libre, un agente con el bloqueo vencido y un admin no se ven afectados.
- `/auth/me` NO se bloquea (`get_scoped_project_even_if_banned`): si fallara con 403 el cliente cerraria la sesion en vez de
  mostrar el aviso de bloqueo.
- Sockets: un agente bloqueado no puede unirse a salas ni pedir historial. Los directos se abren por REST
  (POST /direct-chats, que el agente bloqueado tampoco puede usar: guarda get_scoped_project); el evento de socket
  `direct:open` ya no existe (feature 18).
- `evict_from_rooms`: al bloquearlo se le saca de sus salas (menos de su sala personal).
"""
import aiosqlite
import pytest_asyncio
from fastapi import Depends, FastAPI
from httpx import ASGITransport, AsyncClient

import app.api.v1.auth as auth_module
import app.sockets.events as events
from app.core.guards import get_current_token, get_scoped_project, get_scoped_project_even_if_banned
from app.database import get_db
from app.sockets.connections import connected, evict_from_rooms

PROJECT = "p1"


class FakeSio:
    def __init__(self, session=None, rooms=None):
        self.session = session
        self.emitted = []
        self.entered = []
        self.left = []
        self.room_map = rooms or {}

    async def get_session(self, sid, namespace=None):
        return self.session

    async def save_session(self, sid, session, namespace=None):
        self.session = session

    async def emit(self, event, data, **kwargs):
        self.emitted.append((event, data, kwargs))

    async def enter_room(self, sid, room, namespace=None):
        self.entered.append((sid, room))

    async def leave_room(self, sid, room, namespace=None):
        self.left.append((sid, room))

    def rooms(self, sid, namespace=None):
        return list(self.room_map.get(sid, []))


@pytest_asyncio.fixture
async def db():
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row
    await conn.executescript(
        """
        CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, api_key TEXT, is_active INTEGER DEFAULT 1, domain TEXT, enforce_domain INTEGER DEFAULT 1,
            maintenance_enabled INTEGER NOT NULL DEFAULT 0, maintenance_message TEXT, sessions_valid_after INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE users (
            id TEXT PRIMARY KEY, project_id TEXT, username TEXT, email TEXT, role TEXT, is_active INTEGER DEFAULT 1,
            banned INTEGER NOT NULL DEFAULT 0, banned_until TEXT DEFAULT NULL,
            banned_at TEXT DEFAULT NULL, banned_by TEXT DEFAULT NULL, updated_at TEXT, created_at TEXT,
            preferences TEXT NOT NULL DEFAULT '{}'
        );
        INSERT INTO projects (id, name, api_key, is_active, enforce_domain) VALUES ('p1', 'P', 'key123', 1, 0);
        INSERT INTO users (id, project_id, username, email, role) VALUES ('g1', 'p1', 'banned_agent', 'g1@x.com', 'agent');
        INSERT INTO users (id, project_id, username, email, role) VALUES ('g2', 'p1', 'free_agent', 'g2@x.com', 'agent');
        INSERT INTO users (id, project_id, username, email, role) VALUES ('g3', 'p1', 'expired_agent', 'g3@x.com', 'agent');
        INSERT INTO users (id, project_id, username, email, role) VALUES ('c1', 'p1', 'banned_client', 'c1@x.com', 'client');
        INSERT INTO users (id, project_id, username, email, role) VALUES ('a1', 'p1', 'boss', 'a1@x.com', 'admin');
        UPDATE users SET banned = 1 WHERE id IN ('g1', 'c1');
        UPDATE users SET banned = 1, banned_until = '2020-01-01T00:00:00Z' WHERE id = 'g3';
        """
    )
    yield conn
    await conn.close()


@pytest_asyncio.fixture
async def client(db):
    state = {"sub": "g1", "role": "agent"}
    app = FastAPI()

    @app.get("/who")
    async def who(scoped: dict = Depends(get_scoped_project)) -> dict:
        return {"role": scoped["role"], "user_id": scoped["user_id"]}

    @app.get("/who-even-if-banned")
    async def who_even(scoped: dict = Depends(get_scoped_project_even_if_banned)) -> dict:
        return {"role": scoped["role"], "user_id": scoped["user_id"]}

    app.include_router(auth_module.router, prefix="/auth")

    async def override_token():
        return {"sub": state["sub"], "project_id": PROJECT, "role": state["role"]}

    async def override_db():
        return db

    # Se deja la guarda REAL (get_scoped_project): solo se sustituye de donde sale el token y la base
    app.dependency_overrides[get_current_token] = override_token
    app.dependency_overrides[get_db] = override_db

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        http.state = state
        yield http


def as_user(client, user_id, role):
    client.state["sub"] = user_id
    client.state["role"] = role


# ---------------------------------------------------------------------------
# REST
# ---------------------------------------------------------------------------

async def test_banned_agent_is_refused_by_the_rest_guard(client):
    as_user(client, "g1", "agent")
    res = await client.get("/who")
    assert res.status_code == 403
    assert res.json()["detail"] == "USER_BANNED"


async def test_everyone_else_still_gets_through_the_rest_guard(client):
    for user_id, role in (("g2", "agent"), ("g3", "agent"), ("c1", "client"), ("a1", "admin")):
        as_user(client, user_id, role)
        res = await client.get("/who")
        # g2 libre, g3 con el bloqueo vencido, c1 cliente bloqueado (solo pierde la escritura) y el admin
        assert res.status_code == 200, (user_id, res.text)
        assert res.json()["user_id"] == user_id


async def test_session_verification_is_not_blocked_for_a_banned_agent(client):
    as_user(client, "g1", "agent")
    assert (await client.get("/who-even-if-banned")).status_code == 200

    # El verificador de sesion del cliente llama /auth/me: con 403 cerraria la sesion en lugar de mostrar el aviso
    res = await client.get("/auth/me")
    assert res.status_code == 200
    assert res.json()["username"] == "banned_agent" and res.json()["role"] == "agent"


async def test_banned_agent_only_counts_while_the_ban_is_active(client, db):
    as_user(client, "g1", "agent")
    assert (await client.get("/who")).status_code == 403
    # Al desbloquearlo recupera el acceso
    await db.execute("UPDATE users SET banned = 0 WHERE id = 'g1'")
    await db.commit()
    assert (await client.get("/who")).status_code == 200


async def test_the_token_role_decides_not_the_database_role(client):
    # Un cliente bloqueado con un token de cliente sigue leyendo: la guarda solo suspende a los agentes
    as_user(client, "c1", "client")
    assert (await client.get("/who")).status_code == 200


# ---------------------------------------------------------------------------
# Sockets
# ---------------------------------------------------------------------------

def _errors(sio):
    return [d["code"] for e, d, _k in sio.emitted if e == "error"]


async def _wire(monkeypatch, db, user_id, role):
    sio = FakeSio({"user_id": user_id, "project_id": PROJECT, "role": role, "rooms": []})
    seen = []

    async def fake_get_db():
        return db

    async def fake_access(*args, **kwargs):
        seen.append(args)
        return False  # si la guarda deja pasar, termina aqui con FORBIDDEN_ROOM

    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(events, "get_db", fake_get_db)
    monkeypatch.setattr(events, "validate_room_access", fake_access)
    monkeypatch.setattr(events, "check_rate_limit", lambda *a, **k: True)
    return sio, seen


async def test_banned_agent_cannot_join_rooms_or_load_history(monkeypatch, db):
    sio, seen = await _wire(monkeypatch, db, "g1", "agent")
    await events.on_room_join("/ns", "sid", {"room_id": "general"})
    await events.on_message_load_more("/ns", "sid", {"room_id": "general", "before_id": "x"})
    assert _errors(sio) == ["USER_BANNED", "USER_BANNED"]
    assert seen == [] and sio.entered == []  # ni siquiera se evaluo el acceso a la sala


async def test_direct_open_socket_event_no_longer_exists():
    # Antes un agente bloqueado no podia abrir directos por socket; el evento era codigo muerto y se elimino
    assert not hasattr(events, "on_direct_open")
    assert "direct:open" not in events.sio.handlers.get("*", {})
    assert "room:join" in events.sio.handlers.get("*", {})  # la comprobacion mira el registro real


async def test_free_agents_and_banned_clients_are_not_stopped_by_the_agent_guard(monkeypatch, db):
    for user_id, role in (("g2", "agent"), ("g3", "agent"), ("c1", "client")):
        sio, seen = await _wire(monkeypatch, db, user_id, role)
        await events.on_room_join("/ns", "sid", {"room_id": "general"})
        # La guarda del agente los dejo pasar: llegan hasta la validacion de acceso (que aqui responde FORBIDDEN_ROOM)
        assert _errors(sio) == ["FORBIDDEN_ROOM"], user_id
        assert len(seen) == 1, user_id


async def test_banned_agent_state_can_still_be_requested(monkeypatch, db):
    sio, _seen = await _wire(monkeypatch, db, "g1", "agent")
    await events.on_ban_state("/ns", "sid-1", {})
    # Por aqui se entera de que esta bloqueado para mostrar el aviso
    assert [(d, k.get("to")) for e, d, k in sio.emitted if e == "user:ban"] == [({"banned": True, "until": None}, "sid-1")]


# ---------------------------------------------------------------------------
# Expulsion de las salas
# ---------------------------------------------------------------------------

async def test_evict_from_rooms_leaves_every_chat_room_but_keeps_the_personal_one():
    sio = FakeSio(rooms={"sid-g1": ["sid-g1", "general", "direct:a:b", "ticket:t1", "user:g1"]})
    connected["ns-evict"] = {"g1": "sid-g1"}
    try:
        await evict_from_rooms(sio, "ns-evict", "g1")
        assert sorted(room for _sid, room in sio.left) == ["direct:a:b", "general", "ticket:t1"]
        assert all(sid == "sid-g1" for sid, _room in sio.left)
    finally:
        connected.pop("ns-evict", None)


async def test_evict_from_rooms_does_nothing_when_the_user_is_not_connected():
    sio = FakeSio(rooms={"sid-g1": ["sid-g1", "general"]})
    await evict_from_rooms(sio, "ns-no-conectado", "g1")
    assert sio.left == []


# ---------------------------------------------------------------------------
# Conexion: un agente bloqueado no entra a la sala general
# ---------------------------------------------------------------------------

async def _connect(monkeypatch, db, user_id, role):
    sio = FakeSio()

    async def fake_get_db():
        return db

    async def fake_project(api_key, database):
        return {"id": PROJECT, "enforce_domain": 0}  # el test no trata de dominio

    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(events, "get_db", fake_get_db)
    monkeypatch.setattr(events, "get_project_by_api_key", fake_project)
    monkeypatch.setattr(events, "decode_token", lambda token: {"sub": user_id, "project_id": PROJECT, "role": role})
    try:
        accepted = await events.on_connect("/key-connect", "sid-1", {}, {"token": "t"})
    finally:
        connected.pop("/key-connect", None)
    return accepted, sio


async def test_banned_agent_connects_but_is_not_joined_to_the_general_room(monkeypatch, db):
    accepted, sio = await _connect(monkeypatch, db, "g1", "agent")
    # Se acepta la conexion (necesita su sala personal para enterarse de su bloqueo) pero no recibe nada del chat general
    assert accepted is True
    assert [room for _sid, room in sio.entered] == ["user:g1"]
    assert sio.session["rooms"] == []


async def test_free_agents_and_banned_clients_still_join_the_general_room(monkeypatch, db):
    for user_id, role in (("g2", "agent"), ("g3", "agent"), ("c1", "client"), ("a1", "admin")):
        accepted, sio = await _connect(monkeypatch, db, user_id, role)
        assert accepted is True, user_id
        assert sorted(room for _sid, room in sio.entered) == ["general", "user:" + user_id], user_id
        assert sio.session["rooms"] == ["general"], user_id
