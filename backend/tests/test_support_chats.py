"""
Tests de los chats de Soporte (tickets).

Cubre:
- Crear chat: nace pending con su primer mensaje (texto, imagen, o imagen con texto);
  asunto max 100; limite de 3 activos (resolver o cerrar uno libera el cupo).
- Permisos: el dueno no cambia estados; el staff si; pending solo es automatico.
- Visibilidad: ?mine=true, cliente solo ve lo suyo, admin ve todo, IDOR devuelve 404.
- pending -> open automatico solo con respuesta del staff (no del dueno, aunque sea admin;
  si con /testadmin).
- Chat resuelto/cerrado: el dueno no puede escribir ni por socket ni subiendo una imagen (403
  TICKET_CLOSED), el staff si.
- Los chats de Soporte quedan exentos de la purga por retencion.
"""
import io

import aiosqlite
import pytest_asyncio
from PIL import Image
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from httpx import ASGITransport, AsyncClient

import app.api.v1.tickets as tickets_module
import app.api.v1.upload as upload_module
import app.api.v1.users as users_module
import app.core.cleanup as cleanup_module
import app.core.tickets as core_tickets
import app.sockets.events as events
from app.config import settings
from app.core.errors import validation_exception_handler
from app.core.guards import get_scoped_project
from app.core.tickets import is_room_closed_for_sender, register_room_message
from app.database import get_db
from direct_helpers import create_direct_tables, seed_direct

PROJECT = "p1"


class FakeSio:
    def __init__(self, session=None):
        self.session = session
        self.emitted = []

    async def get_session(self, sid, namespace=None):
        return self.session

    async def emit(self, event, data, **kwargs):
        self.emitted.append((event, data, kwargs))


@pytest_asyncio.fixture
async def db():
    conn = await aiosqlite.connect(":memory:")
    conn.row_factory = aiosqlite.Row
    await conn.executescript(
        """
        CREATE TABLE projects (id TEXT PRIMARY KEY, api_key TEXT, is_active INTEGER DEFAULT 1);
        CREATE TABLE users (
            id TEXT PRIMARY KEY, project_id TEXT, username TEXT, email TEXT, role TEXT, is_active INTEGER DEFAULT 1,
            banned INTEGER NOT NULL DEFAULT 0, banned_until TEXT DEFAULT NULL,
            banned_at TEXT DEFAULT NULL, banned_by TEXT DEFAULT NULL, updated_at TEXT, created_at TEXT
        );
        CREATE TABLE user_bans_log (
            id TEXT PRIMARY KEY, project_id TEXT, user_id TEXT, email TEXT, username TEXT, action TEXT,
            until TEXT DEFAULT NULL, actor_id TEXT, actor_username TEXT, source TEXT, reason TEXT DEFAULT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );
        CREATE TABLE tickets (
            id TEXT PRIMARY KEY, project_id TEXT, title TEXT, description TEXT,
            status TEXT NOT NULL DEFAULT 'open', priority TEXT NOT NULL DEFAULT 'normal',
            client_id TEXT, agent_id TEXT,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            staff_replied_at TEXT DEFAULT NULL
        );
        CREATE TABLE messages (
            id TEXT PRIMARY KEY, project_id TEXT, room_id TEXT, sender_id TEXT,
            content TEXT, content_type TEXT,
            created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            simulated_as TEXT
        );
        CREATE TABLE attachments (
            id TEXT PRIMARY KEY, project_id TEXT, message_id TEXT, room_id TEXT,
            filename TEXT, original_name TEXT, size_bytes INTEGER,
            width INTEGER, height INTEGER, url TEXT, created_at TEXT
        );
        INSERT INTO projects VALUES ('p1', 'key123', 1);
        INSERT INTO users (id, project_id, username, email, role) VALUES ('c1', 'p1', 'ana', 'ana@x.com', 'client');
        INSERT INTO users (id, project_id, username, email, role) VALUES ('c2', 'p1', 'bob', 'bob@x.com', 'client');
        INSERT INTO users (id, project_id, username, email, role) VALUES ('a1', 'p1', 'boss', 'boss@x.com', 'admin');
        INSERT INTO users (id, project_id, username, email, role) VALUES ('a2', 'p1', 'chief', 'chief@x.com', 'admin');
        INSERT INTO users (id, project_id, username, email, role) VALUES ('g1', 'p1', 'agent', 'agent@x.com', 'agent');
        """
    )
    # Directos (feature 18): la conversacion es una fila de direct_chats. Las de estas pruebas: admin-cliente y entre clientes
    await create_direct_tables(conn)
    await seed_direct(conn, "a1", "c1", opened_by="a1")
    await seed_direct(conn, "c1", "c2", opened_by="c1")
    yield conn
    await conn.close()


@pytest_asyncio.fixture
async def api(db, monkeypatch, tmp_path):
    fake_sio = FakeSio()
    monkeypatch.setattr(core_tickets, "sio", fake_sio)
    monkeypatch.setattr(upload_module, "sio", fake_sio)
    monkeypatch.setattr(users_module, "sio", fake_sio)
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path))

    state = {"user_id": "c1", "role": "client"}

    async def override_scoped():
        return {"project": {"id": PROJECT, "name": "P"}, "user_id": state["user_id"], "role": state["role"]}

    async def override_db():
        return db

    app = FastAPI()
    app.include_router(tickets_module.router, prefix="/tickets")
    app.include_router(upload_module.router, prefix="/upload")
    app.include_router(users_module.router, prefix="/users")
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    app.dependency_overrides[get_scoped_project] = override_scoped
    app.dependency_overrides[get_db] = override_db

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        client.state = state
        client.sio = fake_sio
        client.upload_dir = tmp_path
        yield client


def as_user(api, user_id, role):
    api.state["user_id"] = user_id
    api.state["role"] = role


def png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 30), (20, 120, 220)).save(buf, format="PNG")
    return buf.getvalue()


async def create(api, title="Problema", message="Hola, necesito ayuda", image=None):
    # POST /tickets es multipart: asunto, primer mensaje (opcional) e imagen (opcional)
    files = {"file": ("foto.png", image, "image/png")} if image is not None else None
    return await api.post("/tickets", data={"title": title, "first_message": message}, files=files)


# ---------------------------------------------------------------------------
# Crear
# ---------------------------------------------------------------------------

async def test_create_is_pending_with_first_message(api, db):
    res = await create(api, "Mi pedido", "No llego")
    assert res.status_code == 201, res.text
    ticket = res.json()["ticket"]
    assert ticket["status"] == "pending"
    assert ticket["title"] == "Mi pedido"
    assert ticket["client_id"] == "c1"

    async with db.execute("SELECT room_id, sender_id, content FROM messages") as cur:
        rows = await cur.fetchall()
    assert [(r["room_id"], r["sender_id"], r["content"]) for r in rows] == [("ticket:" + ticket["id"], "c1", "No llego")]


async def test_title_limited_to_100_characters(api):
    assert (await create(api, "x" * 100)).status_code == 201
    too_long = await create(api, "x" * 101)
    assert too_long.status_code == 400
    assert too_long.json()["error"]["code"] == "VALIDATION_ERROR"


async def test_blank_title_or_message_rejected(api):
    assert (await create(api, "   ", "hola")).status_code == 400
    # Sin texto ni imagen no hay primer mensaje
    assert (await create(api, "asunto", "   ")).status_code == 400


async def _messages(db):
    async with db.execute(
        "SELECT m.room_id, m.sender_id, m.content, m.content_type, a.url"
        " FROM messages m LEFT JOIN attachments a ON a.message_id = m.id"
    ) as cur:
        return await cur.fetchall()


async def test_first_message_can_be_image_only(api, db):
    res = await create(api, "Con foto", "", image=png_bytes())
    assert res.status_code == 201, res.text
    ticket = res.json()["ticket"]
    (row,) = await _messages(db)
    assert row["room_id"] == "ticket:" + ticket["id"]
    assert row["content"] == "" and row["content_type"] == "image"
    # La imagen quedo en disco donde apunta la URL
    assert (api.upload_dir / row["url"][len("/uploads/"):]).is_file()


async def test_first_message_can_be_image_with_text(api, db):
    res = await create(api, "Con foto", "mira esto", image=png_bytes())
    assert res.status_code == 201, res.text
    (row,) = await _messages(db)
    assert row["content"] == "mira esto" and row["content_type"] == "text+image"
    assert row["url"] is not None


async def test_invalid_image_creates_no_chat(api, db):
    res = await create(api, "Con foto", "hola", image=b"esto no es una imagen")
    assert res.status_code == 415
    assert res.json()["error"]["code"] == "UPLOAD_TYPE_NOT_SUPPORTED"
    async with db.execute("SELECT COUNT(*) FROM tickets") as cur:
        assert (await cur.fetchone())[0] == 0
    assert await _messages(db) == []
    assert list(api.upload_dir.rglob("*.webp")) == []


async def test_image_chat_counts_toward_limit(api):
    for i in range(3):
        assert (await create(api, f"chat {i}", "", image=png_bytes())).status_code == 201
    blocked = await create(api, "cuarto", "", image=png_bytes())
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "SUPPORT_LIMIT_REACHED"


async def test_limit_of_three_active_chats_and_release(api):
    ids = []
    for i in range(3):
        res = await create(api, f"chat {i}")
        assert res.status_code == 201
        ids.append(res.json()["ticket"]["id"])

    blocked = await create(api, "cuarto")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "SUPPORT_LIMIT_REACHED"

    # El staff resuelve uno: el cupo se libera
    as_user(api, "a1", "admin")
    assert (await api.patch(f"/tickets/{ids[0]}", json={"status": "resolved"})).status_code == 200
    as_user(api, "c1", "client")
    assert (await create(api, "cuarto")).status_code == 201


async def test_limit_is_per_user(api):
    for i in range(3):
        await create(api, f"chat {i}")
    as_user(api, "c2", "client")
    assert (await create(api, "de bob")).status_code == 201


async def test_list_reports_limits(api):
    await create(api, "uno")
    body = (await api.get("/tickets?mine=true")).json()
    assert body["limits"] == {"active": 1, "max_active": settings.SUPPORT_MAX_ACTIVE_CHATS}


# ---------------------------------------------------------------------------
# Estados y permisos
# ---------------------------------------------------------------------------

async def test_owner_cannot_change_status(api):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    res = await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})
    assert res.status_code == 403


async def test_staff_sets_any_status_but_not_pending(api):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    as_user(api, "g1", "agent")
    for status in ("processing", "priority", "error", "refund", "resolved", "closed", "open"):
        res = await api.patch(f"/tickets/{ticket_id}", json={"status": status})
        assert res.status_code == 200, (status, res.text)
        assert res.json()["ticket"]["status"] == status
    assert (await api.patch(f"/tickets/{ticket_id}", json={"status": "pending"})).status_code == 400
    assert (await api.patch(f"/tickets/{ticket_id}", json={"status": "nope"})).status_code == 400


async def test_status_change_notifies_ticket_owner_room(api):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    api.sio.emitted.clear()
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "processing"})
    rooms = {kw["room"] for event, _data, kw in api.sio.emitted if event == "ticket:updated"}
    assert {"ticket:" + ticket_id, "user:c1"} <= rooms


# ---------------------------------------------------------------------------
# Visibilidad
# ---------------------------------------------------------------------------

async def test_visibility_rules(api):
    mine = (await create(api, "de ana")).json()["ticket"]["id"]
    as_user(api, "c2", "client")
    bobs = (await create(api, "de bob")).json()["ticket"]["id"]

    # Cliente: solo lo suyo; el ajeno responde 404
    assert [t["id"] for t in (await api.get("/tickets")).json()["tickets"]] == [bobs]
    assert (await api.get(f"/tickets/{mine}")).status_code == 404

    # Admin: ve todo, o solo lo propio con mine=true
    as_user(api, "a1", "admin")
    own = (await create(api, "del admin")).json()["ticket"]["id"]
    assert {t["id"] for t in (await api.get("/tickets")).json()["tickets"]} == {mine, bobs, own}
    assert [t["id"] for t in (await api.get("/tickets?mine=true")).json()["tickets"]] == [own]


# ---------------------------------------------------------------------------
# pending -> open automatico
# ---------------------------------------------------------------------------

async def _status(db, ticket_id):
    async with db.execute("SELECT status, staff_replied_at FROM tickets WHERE id = ?", (ticket_id,)) as cur:
        row = await cur.fetchone()
    return row["status"], row["staff_replied_at"]


async def test_staff_reply_opens_pending_ticket(api, db):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    room = "ticket:" + ticket_id

    # Mensaje del propio dueno: sigue pending
    await register_room_message(db, PROJECT, room, "c1", "client")
    assert await _status(db, ticket_id) == ("pending", None)

    # Responde un admin: pasa a open y queda la fecha de primera respuesta
    await register_room_message(db, PROJECT, room, "a1", "admin")
    status, replied = await _status(db, ticket_id)
    assert status == "open" and replied is not None


async def test_admin_owner_own_message_does_not_open(api, db):
    as_user(api, "a1", "admin")
    ticket_id = (await create(api)).json()["ticket"]["id"]
    await register_room_message(db, PROJECT, "ticket:" + ticket_id, "a1", "admin")
    assert (await _status(db, ticket_id))[0] == "pending"


async def test_testadmin_simulation_opens_ticket_of_admin_owner(api, db):
    as_user(api, "a1", "admin")
    ticket_id = (await create(api)).json()["ticket"]["id"]
    await register_room_message(db, PROJECT, "ticket:" + ticket_id, "a1", "admin", simulated_as="admin")
    assert (await _status(db, ticket_id))[0] == "open"


async def test_staff_reply_does_not_override_manual_status(api, db):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "priority"})
    await register_room_message(db, PROJECT, "ticket:" + ticket_id, "a1", "admin")
    assert (await _status(db, ticket_id))[0] == "priority"


# ---------------------------------------------------------------------------
# Chat finalizado
# ---------------------------------------------------------------------------

async def test_closed_room_blocks_owner_not_staff(api, db):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    room = "ticket:" + ticket_id
    assert await is_room_closed_for_sender(db, PROJECT, room, "c1") is False

    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})
    assert await is_room_closed_for_sender(db, PROJECT, room, "c1") is True
    assert await is_room_closed_for_sender(db, PROJECT, room, "a1") is False
    assert await is_room_closed_for_sender(db, PROJECT, "general", "c1") is False


async def test_socket_message_rejected_in_closed_ticket(api, db, monkeypatch):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "resolved"})

    sio = FakeSio({"user_id": "c1", "project_id": PROJECT, "role": "client"})

    async def fake_get_db():
        return db

    async def fake_access(*args, **kwargs):
        return True

    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(core_tickets, "sio", sio)
    monkeypatch.setattr(events, "get_db", fake_get_db)
    monkeypatch.setattr(events, "validate_room_access", fake_access)
    monkeypatch.setattr(events, "check_rate_limit", lambda *a, **k: True)

    await events.on_message_send("/ns", "sid", {"room_id": "ticket:" + ticket_id, "content": "hola otra vez"})

    names = [e for e, _d, _k in sio.emitted]
    assert "message:new" not in names
    assert ("error", {"code": "TICKET_CLOSED"}) in [(e, d) for e, d, _k in sio.emitted]
    async with db.execute("SELECT COUNT(*) FROM messages WHERE content = 'hola otra vez'") as cur:
        assert (await cur.fetchone())[0] == 0


# ---------------------------------------------------------------------------
# Retencion
# ---------------------------------------------------------------------------

async def test_purge_keeps_support_chats(db, monkeypatch):
    for room, mid in (("general", "m-old-general"), ("ticket:t1", "m-old-ticket")):
        await db.execute(
            "INSERT INTO messages (id, project_id, room_id, sender_id, content, content_type, created_at)"
            " VALUES (?, 'p1', ?, 'c1', 'viejo', 'text', '2020-01-01T00:00:00Z')",
            (mid, room),
        )
    await db.commit()

    async def fake_get_db():
        return db

    monkeypatch.setattr(cleanup_module, "get_db", fake_get_db)
    await cleanup_module.purge_old_messages()

    async with db.execute("SELECT id FROM messages") as cur:
        remaining = {r["id"] for r in await cur.fetchall()}
    assert remaining == {"m-old-ticket"}


# ---------------------------------------------------------------------------
# Subida de imagenes (HTTP) en chats de Soporte
# ---------------------------------------------------------------------------

async def _upload(api, ticket_id, caption=""):
    return await api.post(
        f"/upload/ticket:{ticket_id}",
        files={"file": ("foto.png", png_bytes(), "image/png")},
        data={"content": caption},
    )


async def test_upload_rejected_for_owner_in_closed_ticket_but_not_for_staff(api, db):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})

    # El dueno ya no puede subir imagenes a su chat cerrado
    as_user(api, "c1", "client")
    res = await _upload(api, ticket_id, "otra vez")
    assert res.status_code == 403
    assert res.json()["detail"]["error"]["code"] == "TICKET_CLOSED"
    async with db.execute("SELECT COUNT(*) FROM attachments") as cur:
        assert (await cur.fetchone())[0] == 0
    assert list(api.upload_dir.rglob("*.webp")) == []

    # El staff si puede (por ejemplo para responder o reabrir)
    as_user(api, "a1", "admin")
    assert (await _upload(api, ticket_id)).status_code == 200


async def test_upload_allowed_for_owner_in_open_ticket(api):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    assert (await _upload(api, ticket_id, "mira")).status_code == 200


async def test_staff_image_reply_opens_pending_ticket(api, db):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    # La imagen del propio dueno no abre el chat
    assert (await _upload(api, ticket_id)).status_code == 200
    assert (await _status(db, ticket_id))[0] == "pending"
    # La imagen de un admin si lo abre
    as_user(api, "a1", "admin")
    assert (await _upload(api, ticket_id)).status_code == 200
    assert (await _status(db, ticket_id))[0] == "open"


# ---------------------------------------------------------------------------
# Aviso de mensaje nuevo (message:notify) para quien no tiene el chat abierto
# ---------------------------------------------------------------------------

def _notified_rooms(api):
    return [kw["room"] for event, _d, kw in api.sio.emitted if event == "message:notify"]


async def test_staff_image_notifies_ticket_owner_only(api):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    api.sio.emitted.clear()

    # La imagen del propio dueno no le avisa a nadie
    assert (await _upload(api, ticket_id)).status_code == 200
    assert _notified_rooms(api) == []

    # La del staff avisa al dueno, en su sala personal y sin contenido
    as_user(api, "a1", "admin")
    assert (await _upload(api, ticket_id)).status_code == 200
    assert _notified_rooms(api) == ["user:c1"]
    payload = [d for e, d, _k in api.sio.emitted if e == "message:notify"][0]
    assert payload == {"room_id": f"ticket:{ticket_id}"}


async def test_notification_targets(db):
    from app.core.notifications import notification_targets

    await db.execute("INSERT INTO tickets (id, project_id, client_id) VALUES ('t9', 'p1', 'c1')")
    await db.commit()

    # Directo: el otro participante, nunca el remitente
    assert await notification_targets(db, "p1", "direct:c1:c2", "c1") == ["c2"]
    assert await notification_targets(db, "p1", "direct:c1:c2", "c2") == ["c1"]
    # Soporte: solo el dueno, y solo si escribe otra persona
    assert await notification_targets(db, "p1", "ticket:t9", "a1") == ["c1"]
    assert await notification_targets(db, "p1", "ticket:t9", "c1") == []
    # Otro proyecto y directo mal formado: nadie
    assert await notification_targets(db, "otro", "ticket:t9", "a1") == []
    assert await notification_targets(db, "p1", "direct:c1", "c1") == []
    # General sin nadie conectado: nadie
    assert await notification_targets(db, "p1", "general", "c1", "ns-vacio") == []


async def test_notification_targets_general_notifies_connected_users_except_sender(db):
    from app.core.notifications import emit_message_notify, notification_targets
    from app.sockets.connections import connected

    connected["ns-general"] = {"c1": "s1", "c2": "s2", "a1": "s3"}
    try:
        # Todos los conectados menos el remitente (tambien el admin que simula con /testnotify)
        assert sorted(await notification_targets(db, "p1", "general", "c1", "ns-general")) == ["a1", "c2"]
        assert sorted(await notification_targets(db, "p1", "general", "sim:user", "ns-general")) == ["a1", "c1", "c2"]
        # Otro namespace (otro proyecto): ninguno
        assert await notification_targets(db, "p1", "general", "c1", "otro-ns") == []

        class FakeSio:
            def __init__(self):
                self.emitted = []

            async def emit(self, event, data, room=None, namespace=None):
                self.emitted.append((event, data, room, namespace))

        sio = FakeSio()
        await emit_message_notify(sio, db, "ns-general", "p1", "general", "c1")
        assert sorted(r for _e, _d, r, _n in sio.emitted) == ["user:a1", "user:c2"]
        assert all(e == "message:notify" and d == {"room_id": "general"} for e, d, _r, _n in sio.emitted)
    finally:
        connected.pop("ns-general", None)


# ---------------------------------------------------------------------------
# last_message_at: fecha del ultimo mensaje y orden de la lista
# ---------------------------------------------------------------------------

async def test_list_orders_by_last_message_not_by_status_changes(api, db):
    first = (await create(api, title="Viejo")).json()["ticket"]["id"]
    second = (await create(api, title="Nuevo")).json()["ticket"]["id"]
    await db.execute("UPDATE messages SET created_at = '2026-01-01T10:00:00Z' WHERE room_id = ?", (f"ticket:{first}",))
    await db.execute("UPDATE messages SET created_at = '2026-02-01T10:00:00Z' WHERE room_id = ?", (f"ticket:{second}",))
    await db.commit()

    # Un cambio de estado del chat viejo actualiza updated_at pero no cuenta como mensaje
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{first}", json={"status": "processing"})
    as_user(api, "c1", "client")

    tickets = (await api.get("/tickets?mine=true")).json()["tickets"]
    assert [t["id"] for t in tickets] == [second, first]
    by_id = {t["id"]: t for t in tickets}
    assert by_id[first]["last_message_at"] == "2026-01-01T10:00:00Z"
    assert by_id[second]["last_message_at"] == "2026-02-01T10:00:00Z"


# ---------------------------------------------------------------------------
# /changestatus <estado>
# ---------------------------------------------------------------------------

async def _command(api, db, monkeypatch, user_id, role, room, content):
    sio = FakeSio({"user_id": user_id, "project_id": PROJECT, "role": role})

    async def fake_get_db():
        return db

    async def fake_access(*args, **kwargs):
        return True

    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(core_tickets, "sio", sio)
    monkeypatch.setattr(events, "get_db", fake_get_db)
    monkeypatch.setattr(events, "validate_room_access", fake_access)
    monkeypatch.setattr(events, "check_rate_limit", lambda *a, **k: True)
    await events.on_message_send("/ns", "sid", {"room_id": room, "content": content})
    return sio


def _results(sio):
    return [d for e, d, _k in sio.emitted if e == "command:result"]


async def test_changestatus_updates_ticket_and_sends_no_message(api, db, monkeypatch):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    sio = await _command(api, db, monkeypatch, "a1", "admin", "ticket:" + ticket_id, "/changestatus Priority")

    assert _results(sio) == [{"command": "changestatus", "ok": True, "status": "priority"}]
    assert (await _status(db, ticket_id))[0] == "priority"
    # Notifica el cambio en vivo y no deja ningun mensaje con el comando
    assert "ticket:updated" in [e for e, _d, _k in sio.emitted]
    # El unico message:new es la marca de sistema del cambio, no un mensaje con el comando
    new_messages = [d for e, d, _k in sio.emitted if e == "message:new"]
    assert [(m["content_type"], m["content"]) for m in new_messages] == [("system", "priority")]
    async with db.execute("SELECT COUNT(*) FROM messages WHERE content LIKE '/changestatus%'") as cur:
        assert (await cur.fetchone())[0] == 0


async def test_changestatus_works_on_closed_ticket_owned_by_the_admin(api, db, monkeypatch):
    as_user(api, "a1", "admin")
    ticket_id = (await create(api)).json()["ticket"]["id"]
    await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})
    sio = await _command(api, db, monkeypatch, "a1", "admin", "ticket:" + ticket_id, "/changestatus open")
    assert _results(sio)[0]["ok"] is True
    assert (await _status(db, ticket_id))[0] == "open"


async def test_changestatus_invalid_status_lists_valid_ones(api, db, monkeypatch):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    for bad in ("opne", "pending"):
        sio = await _command(api, db, monkeypatch, "a1", "admin", "ticket:" + ticket_id, "/changestatus " + bad)
        (result,) = _results(sio)
        assert result["ok"] is False and result["code"] == "INVALID_STATUS"
        assert "open" in result["statuses"] and "pending" not in result["statuses"]
    assert (await _status(db, ticket_id))[0] == "pending"


async def test_changestatus_outside_support_chat_is_rejected(api, db, monkeypatch):
    sio = await _command(api, db, monkeypatch, "a1", "admin", "general", "/changestatus open")
    assert _results(sio) == [{"command": "changestatus", "ok": False, "code": "NOT_A_SUPPORT_CHAT"}]
    assert "message:new" not in [e for e, _d, _k in sio.emitted]


async def test_changestatus_is_literal_for_non_admin(api, db, monkeypatch):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    sio = await _command(api, db, monkeypatch, "c1", "client", "ticket:" + ticket_id, "/changestatus closed")
    assert _results(sio) == []
    assert (await _status(db, ticket_id))[0] == "pending"
    (msg,) = [d for e, d, _k in sio.emitted if e == "message:new"]
    assert msg["content"] == "/changestatus closed"


# ---------------------------------------------------------------------------
# Reembolso es un estado final
# ---------------------------------------------------------------------------

async def test_refund_is_final_blocks_owner_and_frees_the_slot(api, db):
    ids = [(await create(api, title="Chat " + str(n))).json()["ticket"]["id"] for n in range(3)]
    # Con 3 activos no se puede abrir otro
    assert (await create(api, title="Cuarto")).status_code == 409

    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ids[0]}", json={"status": "refund"})
    as_user(api, "c1", "client")

    # El dueno ya no puede escribir en el chat reembolsado, pero el staff si
    assert await is_room_closed_for_sender(db, PROJECT, "ticket:" + ids[0], "c1") is True
    assert (await _upload(api, ids[0])).status_code == 403
    # Y el cupo queda libre para abrir otro chat
    assert (await create(api, title="Cuarto")).status_code == 201
    assert (await api.get("/tickets?mine=true")).json()["limits"]["active"] == 3


# ---------------------------------------------------------------------------
# Marca "Chat <estado>" al cambiar el estado
# ---------------------------------------------------------------------------

async def _markers(db, ticket_id):
    async with db.execute(
        "SELECT content, sender_id FROM messages WHERE room_id = ? AND content_type = 'system' ORDER BY rowid",
        (f"ticket:{ticket_id}",),
    ) as cur:
        return [(r[0], r[1]) for r in await cur.fetchall()]


async def test_status_change_leaves_a_marker_visible_to_everyone_without_the_actor(api, db):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    api.sio.emitted.clear()
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "priority"})
    # Mismo estado otra vez: no hay cambio, no hay marca
    await api.patch(f"/tickets/{ticket_id}", json={"status": "priority"})
    await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})

    # Se guarda con el actor (trazabilidad) pero se emite con identidad de sistema
    assert await _markers(db, ticket_id) == [("priority", "a1"), ("closed", "a1")]
    emitted = [d for e, d, k in api.sio.emitted if e == "message:new"]
    assert [m["content"] for m in emitted] == ["priority", "closed"]
    assert all(m["content_type"] == "system" and m["user_id"] == "sys:status" and m["role"] == "system" for m in emitted)
    assert "boss" not in str(emitted)

    # El historial devuelve las marcas en su orden y sin revelar al admin
    from app.core.history import fetch_history
    messages, _ = await fetch_history(PROJECT, f"ticket:{ticket_id}", db)
    system = [m for m in messages if m["content_type"] == "system"]
    assert [m["content"] for m in system] == ["priority", "closed"]
    assert all(m["username"] == "System" and m["user_id"] == "sys:status" for m in system)

    # Y no cuentan como ultimo mensaje del chat
    ticket = (await api.get(f"/tickets/{ticket_id}")).json()["ticket"]
    real = [m for m in messages if m["content_type"] != "system"][-1]
    assert ticket["last_message_at"] == real["created_at"]


async def test_changestatus_command_also_leaves_a_marker(api, db, monkeypatch):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    await _command(api, db, monkeypatch, "a1", "admin", "ticket:" + ticket_id, "/changestatus refund")
    assert await _markers(db, ticket_id) == [("refund", "a1")]
    # Repetir el mismo estado no suma otra marca
    await _command(api, db, monkeypatch, "a1", "admin", "ticket:" + ticket_id, "/changestatus refund")
    assert await _markers(db, ticket_id) == [("refund", "a1")]


# ---------------------------------------------------------------------------
# /ban <usuario> [dias] y /unban <usuario>
# ---------------------------------------------------------------------------

def _ban_events(sio):
    """user:ban emitidos: (datos, sala o sid destino)."""
    return [(d, k.get("room") or k.get("to")) for e, d, k in sio.emitted if e == "user:ban"]


def _errors(sio):
    return [d["code"] for e, d, _k in sio.emitted if e == "error"]


async def _message_count(db, like):
    async with db.execute("SELECT COUNT(*) FROM messages WHERE content LIKE ?", (like,)) as cur:
        return (await cur.fetchone())[0]


async def test_ban_blocks_sending_in_every_room(api, db, monkeypatch):
    ticket_id = (await create(api)).json()["ticket"]["id"]

    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")
    assert _results(admin) == [{"command": "ban", "ok": True, "user": "ana", "until": None}]
    # Se avisa a su sala personal para que su cliente bloquee el campo de texto al instante
    assert _ban_events(admin) == [({"banned": True, "until": None}, "user:c1")]
    # El comando no se publica como mensaje
    assert await _message_count(db, "/ban%") == 0

    for room in ("general", "direct:c1:c2", "ticket:" + ticket_id):
        sio = await _command(api, db, monkeypatch, "c1", "client", room, "hola")
        assert _errors(sio) == ["USER_BANNED"], room
    assert await _message_count(db, "hola") == 0

    # Otra persona sigue escribiendo con normalidad
    sio = await _command(api, db, monkeypatch, "c2", "client", "general", "hola desde bob")
    assert _errors(sio) == []
    assert await _message_count(db, "hola desde bob") == 1


async def test_ban_blocks_images_and_new_chats_over_rest(api, db, monkeypatch):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")

    as_user(api, "c1", "client")
    response = await _upload(api, ticket_id)
    assert response.status_code == 403
    # La subida levanta HTTPException: el detalle va dentro de "detail" (igual que TICKET_CLOSED)
    assert response.json()["detail"]["error"]["code"] == "USER_BANNED"

    response = await create(api, title="Otro chat")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "USER_BANNED"

    # Al levantar el bloqueo vuelve a poder crear chats
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")
    as_user(api, "c1", "client")
    assert (await create(api, title="Otro chat")).status_code == 201


async def test_ban_with_days_expires_by_itself(api, db, monkeypatch):
    from datetime import datetime, timezone

    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 motivo")
    result = _results(admin)[0]
    assert result["ok"] is True and result["until"]
    until = datetime.strptime(result["until"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    days = (until - datetime.now(tz=timezone.utc)).total_seconds() / 86400
    assert 6.99 < days <= 7.0
    assert _ban_events(admin) == [({"banned": True, "until": result["until"]}, "user:c1")]

    sio = await _command(api, db, monkeypatch, "c1", "client", "general", "hola")
    assert _errors(sio) == ["USER_BANNED"]

    # Vencido el plazo, el bloqueo deja de aplicar sin necesidad de /unban
    await db.execute("UPDATE users SET banned_until = '2020-01-01T00:00:00Z' WHERE id = 'c1'")
    await db.commit()
    sio = await _command(api, db, monkeypatch, "c1", "client", "general", "ya puedo")
    assert _errors(sio) == []
    assert await _message_count(db, "ya puedo") == 1


async def test_rebanning_replaces_the_term(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 motivo")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")
    async with db.execute("SELECT banned, banned_until, banned_by FROM users WHERE id = 'c1'") as cur:
        row = await cur.fetchone()
    assert (row[0], row[1], row[2]) == (1, None, "a1")


async def test_unban_restores_sending_and_notifies(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ANA")
    assert _results(admin) == [{"command": "unban", "ok": True, "user": "ana"}]
    assert _ban_events(admin) == [({"banned": False, "until": None}, "user:c1")]

    sio = await _command(api, db, monkeypatch, "c1", "client", "general", "estoy de vuelta")
    assert _errors(sio) == []
    assert await _message_count(db, "estoy de vuelta") == 1


async def test_unban_of_a_free_user_reports_not_banned(api, db, monkeypatch):
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")
    assert _results(admin) == [{"command": "unban", "ok": False, "code": "NOT_BANNED", "user": "ana"}]
    assert _ban_events(admin) == []


async def test_ban_accepts_the_email_of_the_user(api, db, monkeypatch):
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban BOB@x.com 3 motivo")
    assert _results(admin)[0]["ok"] is True and _results(admin)[0]["user"] == "bob"
    sio = await _command(api, db, monkeypatch, "c2", "client", "general", "hola")
    assert _errors(sio) == ["USER_BANNED"]


async def test_admin_cannot_ban_another_admin_or_themselves(api, db, monkeypatch):
    other = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban chief motivo")
    assert _results(other) == [{"command": "ban", "ok": False, "code": "CANNOT_BAN_ADMIN", "user": "chief"}]
    myself = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban boss 5 motivo")
    assert _results(myself) == [{"command": "ban", "ok": False, "code": "CANNOT_BAN_ADMIN", "user": "boss"}]
    assert _ban_events(other) == [] and _ban_events(myself) == []
    async with db.execute("SELECT COUNT(*) FROM users WHERE banned = 1") as cur:
        assert (await cur.fetchone())[0] == 0


async def test_agents_can_be_banned(api, db, monkeypatch):
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban agent motivo")
    assert _results(admin)[0]["ok"] is True
    sio = await _command(api, db, monkeypatch, "g1", "agent", "general", "hola")
    assert _errors(sio) == ["USER_BANNED"]


async def test_ban_unknown_user_and_bad_usage_never_publish_the_command(api, db, monkeypatch):
    cases = {
        "/ban nadie motivo": ("USER_NOT_FOUND", "nadie"),
        "/unban nadie": ("USER_NOT_FOUND", "nadie"),
        "/ban ana 0 motivo": ("INVALID_ARGS", None),
        "/ban ana 99999 motivo": ("INVALID_ARGS", None),
        "/ban ana 99999": ("INVALID_ARGS", None),
        # El motivo es obligatorio: sin el no se bloquea a nadie
        "/ban ana": ("REASON_REQUIRED", None),
        "/ban ana 7": ("REASON_REQUIRED", None),
        "/ban nadie": ("REASON_REQUIRED", None),
        "/ban": ("INVALID_ARGS", None),
        "/unban": ("INVALID_ARGS", None),
        "/unban ana bob": ("INVALID_ARGS", None),
    }
    for content, (code, user) in cases.items():
        sio = await _command(api, db, monkeypatch, "a1", "admin", "general", content)
        result = _results(sio)
        assert len(result) == 1 and result[0]["ok"] is False and result[0]["code"] == code, content
        if user:
            assert result[0]["user"] == user
    assert await _message_count(db, "/ban%") == 0
    assert await _message_count(db, "/unban%") == 0
    async with db.execute("SELECT COUNT(*) FROM users WHERE banned = 1") as cur:
        assert (await cur.fetchone())[0] == 0


async def test_ban_commands_are_plain_text_for_non_admins(api, db, monkeypatch):
    sio = await _command(api, db, monkeypatch, "c1", "client", "general", "/ban bob")
    assert _results(sio) == []
    assert await _message_count(db, "/ban bob") == 1
    async with db.execute("SELECT banned FROM users WHERE id = 'c2'") as cur:
        assert (await cur.fetchone())[0] == 0


async def test_ban_state_event_reports_the_current_state(db, monkeypatch):
    from app.core.bans import ban_user

    async def fake_get_db():
        return db

    sio = FakeSio({"user_id": "c1", "project_id": PROJECT, "role": "client"})
    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(events, "get_db", fake_get_db)

    await events.on_ban_state("/ns", "sid-1", {})
    assert _ban_events(sio) == [({"banned": False, "until": None}, "sid-1")]

    await ban_user(db, PROJECT, "a1", "ana", None, reason="motivo")
    sio.emitted.clear()
    await events.on_ban_state("/ns", "sid-1", {})
    assert _ban_events(sio) == [({"banned": True, "until": None}, "sid-1")]


# ---------------------------------------------------------------------------
# Bloqueo desde la pantalla Usuarios (REST) y lista de bloqueados
# ---------------------------------------------------------------------------

async def _users(api):
    return {u["id"]: u for u in (await api.get("/users")).json()["users"]}


async def test_users_list_shows_the_ban_state_and_who_applied_it(api, db, monkeypatch):
    as_user(api, "a1", "admin")
    assert (await _users(api))["c1"]["banned"] is False

    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 5 motivo")
    ana = (await _users(api))["c1"]
    assert ana["banned"] is True
    assert ana["banned_by_username"] == "boss"
    assert ana["banned_at"] and ana["banned_until"]
    assert (await _users(api))["c2"]["banned"] is False

    # Vencido el plazo deja de figurar como bloqueado y no expone datos del bloqueo
    await db.execute("UPDATE users SET banned_until = '2020-01-01T00:00:00Z' WHERE id = 'c1'")
    await db.commit()
    ana = (await _users(api))["c1"]
    assert ana["banned"] is False and ana["banned_until"] is None and ana["banned_by_username"] is None


async def test_ban_and_unban_endpoints_notify_the_user_in_real_time(api, db):
    as_user(api, "a1", "admin")

    res = await api.post("/users/c1/ban", json={"days": 3, "reason": "motivo"})
    assert res.status_code == 200
    user = res.json()["user"]
    assert user["banned"] is True and user["banned_until"] and user["banned_by_username"] == "boss"
    # Se avisa a su sala personal en el namespace del proyecto ("/" + api_key)
    emitted = [(d, k) for e, d, k in api.sio.emitted if e == "user:ban"]
    assert emitted == [({"banned": True, "until": user["banned_until"]}, {"namespace": "/key123", "room": "user:c1"})]

    assert (await _users(api))["c1"]["banned"] is True

    api.sio.emitted.clear()
    res = await api.delete("/users/c1/ban")
    assert res.status_code == 200 and res.json()["user"]["banned"] is False
    assert [(d, k["room"]) for e, d, k in api.sio.emitted if e == "user:ban"] == [({"banned": False, "until": None}, "user:c1")]


async def test_ban_endpoint_without_days_is_permanent(api):
    as_user(api, "a1", "admin")
    res = await api.post("/users/c2/ban", json={"reason": "motivo"})
    assert res.status_code == 200
    assert res.json()["user"]["banned"] is True and res.json()["user"]["banned_until"] is None


async def test_ban_endpoints_are_admin_only(api):
    for role, user_id in (("client", "c2"), ("agent", "g1")):
        as_user(api, user_id, role)
        assert (await api.post("/users/c1/ban", json={"reason": "motivo"})).status_code == 403
        assert (await api.delete("/users/c1/ban")).status_code == 403
    as_user(api, "a1", "admin")
    assert (await _users(api))["c1"]["banned"] is False


async def test_ban_endpoint_rejects_admins_unknown_users_and_bad_days(api):
    as_user(api, "a1", "admin")
    res = await api.post("/users/a2/ban", json={"reason": "motivo"})
    assert (res.status_code, res.json()["error"]["code"]) == (403, "CANNOT_BAN_ADMIN")
    res = await api.post("/users/a1/ban", json={"days": 2, "reason": "motivo"})
    assert (res.status_code, res.json()["error"]["code"]) == (403, "CANNOT_BAN_ADMIN")
    res = await api.post("/users/nadie/ban", json={"reason": "motivo"})
    assert (res.status_code, res.json()["error"]["code"]) == (404, "USER_NOT_FOUND")
    for days in (0, -1, 99999):
        res = await api.post("/users/c1/ban", json={"days": days, "reason": "motivo"})
        assert (res.status_code, res.json()["error"]["code"]) == (400, "VALIDATION_ERROR"), days
    assert (await _users(api))["c1"]["banned"] is False


async def test_unban_endpoint_of_a_free_user_is_a_conflict(api):
    as_user(api, "a1", "admin")
    res = await api.delete("/users/c1/ban")
    assert (res.status_code, res.json()["error"]["code"]) == (409, "NOT_BANNED")
    res = await api.delete("/users/nadie/ban")
    assert (res.status_code, res.json()["error"]["code"]) == (404, "USER_NOT_FOUND")


async def test_banned_user_does_not_show_as_typing(api, db, monkeypatch):
    async def fake_get_db():
        return db

    sio = FakeSio({"user_id": "c1", "project_id": PROJECT, "role": "client"})
    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(events, "get_db", fake_get_db)

    def typing_events():
        return [d for e, d, _k in sio.emitted if e == "typing"]

    await events.on_typing_start("/ns", "sid", {"room_id": "general"})
    assert len(typing_events()) == 1 and typing_events()[0]["active"] is True

    sio.emitted.clear()
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")
    monkeypatch.setattr(events, "sio", sio)
    sio.emitted.clear()
    await events.on_typing_start("/ns", "sid", {"room_id": "general"})
    assert typing_events() == []

    # Avisar que dejo de escribir si sigue permitido (el cliente lo envia al perder el foco)
    await events.on_typing_stop("/ns", "sid", {"room_id": "general"})
    assert len(typing_events()) == 1 and typing_events()[0]["active"] is False


# ---------------------------------------------------------------------------
# Historial de bloqueos (user_bans_log)
# ---------------------------------------------------------------------------

async def _log_rows(db):
    async with db.execute(
        "SELECT user_id, email, username, action, until, actor_id, actor_username, source"
        " FROM user_bans_log ORDER BY rowid"
    ) as cur:
        return [tuple(r) for r in await cur.fetchall()]


async def test_ban_and_unban_are_logged_with_who_and_from_where(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 motivo")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")
    as_user(api, "a1", "admin")
    assert (await api.post("/users/c2/ban", json={"reason": "motivo"})).status_code == 200

    rows = await _log_rows(db)
    assert len(rows) == 3
    ban, unban, rest = rows
    assert ban[:4] == ("c1", "ana@x.com", "ana", "ban") and ban[4] and ban[5:] == ("a1", "boss", "command")
    assert unban == ("c1", "ana@x.com", "ana", "unban", None, "a1", "boss", "command")
    assert rest == ("c2", "bob@x.com", "bob", "ban", None, "a1", "boss", "users_screen")


async def test_rejected_bans_and_noop_unbans_leave_no_trace(api, db, monkeypatch):
    for content in ("/ban chief motivo", "/ban nadie motivo", "/ban ana 0 motivo", "/ban ana", "/ban ana 7",
                    "/unban ana", "/unban nadie", "/ban"):
        await _command(api, db, monkeypatch, "a1", "admin", "general", content)
    as_user(api, "a1", "admin")
    await api.post("/users/a2/ban", json={"reason": "motivo"})
    await api.delete("/users/c1/ban")
    assert await _log_rows(db) == []


async def test_rebanning_adds_another_event(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 motivo")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")
    assert [r[3] for r in await _log_rows(db)] == ["ban", "ban"]
    as_user(api, "a1", "admin")
    history = (await api.get("/users/c1/bans")).json()["bans"]
    # El mas reciente primero: permanente, y debajo el de 7 dias
    assert [h["until"] is None for h in history] == [True, False]


async def test_history_survives_the_user_and_an_email_change(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 motivo")
    as_user(api, "a1", "admin")

    # 1) El admin cambia el correo: se sigue encontrando por el id de usuario
    await db.execute("UPDATE users SET email = 'nuevo@x.com' WHERE id = 'c1'")
    await db.commit()
    assert [h["action"] for h in (await api.get("/users/c1/bans")).json()["bans"]] == ["ban"]

    # 2) El mismo correo original reaparece en OTRA cuenta (id distinto): el historial por correo la alcanza
    await db.execute(
        "INSERT INTO users (id, project_id, username, email, role) VALUES ('c9', 'p1', 'ana2', 'ANA@x.com', 'client')"
    )
    await db.commit()
    assert [h["action"] for h in (await api.get("/users/c9/bans")).json()["bans"]] == ["ban"]

    # 3) Aunque la fila de la cuenta desaparezca, el historial queda (no hay clave foranea a users)
    await db.execute("DELETE FROM users WHERE id = 'c1'")
    await db.commit()
    assert len(await _log_rows(db)) == 1


async def test_history_is_scoped_to_the_project(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")
    as_user(api, "a1", "admin")
    # Mismo correo en otro proyecto: no ve los eventos de este
    await db.execute("INSERT INTO projects VALUES ('p2', 'otra', 1)")
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('x1', 'p2', 'ana', 'ana@x.com', 'client')")
    await db.commit()
    from app.core.bans import ban_history
    assert await ban_history(db, "p2", "x1") == []
    assert len(await ban_history(db, "p1", "c1")) == 1


async def test_history_endpoint_is_admin_only_and_reports_events(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 3 motivo")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")

    for role, user_id in (("client", "c2"), ("agent", "g1")):
        as_user(api, user_id, role)
        assert (await api.get("/users/c1/bans")).status_code == 403

    as_user(api, "a1", "admin")
    res = await api.get("/users/c1/bans")
    assert res.status_code == 200
    history = res.json()["bans"]
    assert [(h["action"], h["actor_username"], h["source"]) for h in history] == [
        ("unban", "boss", "command"),
        ("ban", "boss", "command"),
    ]
    assert history[0]["until"] is None and history[1]["until"]
    assert all(h["created_at"] for h in history)

    res = await api.get("/users/nadie/bans")
    assert (res.status_code, res.json()["error"]["code"]) == (404, "USER_NOT_FOUND")


async def test_users_list_reports_how_many_times_each_person_was_banned(api, db, monkeypatch):
    as_user(api, "a1", "admin")
    assert (await _users(api))["c1"]["ban_count"] == 0

    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 1 motivo")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")
    users = await _users(api)
    # Cuenta bloqueos, no desbloqueos; sigue contando aunque hoy este libre
    assert users["c1"]["ban_count"] == 2 and users["c1"]["banned"] is True
    assert users["c2"]["ban_count"] == 0

    await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")
    ana = (await _users(api))["c1"]
    assert ana["banned"] is False and ana["ban_count"] == 2


# ---------------------------------------------------------------------------
# Motivo del bloqueo
# ---------------------------------------------------------------------------

async def _log_reasons(db):
    async with db.execute("SELECT action, reason FROM user_bans_log ORDER BY rowid") as cur:
        return [tuple(r) for r in await cur.fetchall()]


async def test_ban_command_stores_the_reason_in_the_log(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 spam   repetido en general")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban bob acoso")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban agent 3 sin pruebas")
    assert await _log_reasons(db) == [
        ("ban", "spam repetido en general"),
        ("ban", "acoso"),
        ("ban", "sin pruebas"),
    ]
    # Un bloqueo con motivo se aplica igual que cualquiera (el motivo no cambia el plazo)
    async with db.execute("SELECT banned, banned_until IS NULL FROM users WHERE id IN ('c1', 'c2') ORDER BY id") as cur:
        assert [tuple(r) for r in await cur.fetchall()] == [(1, 0), (1, 1)]


async def test_reason_is_not_published_in_the_chat(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 secreto")
    assert await _message_count(db, "%secreto%") == 0
    assert await _message_count(db, "/ban%") == 0


async def test_reason_is_shown_in_the_list_and_in_the_history(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 primer motivo")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana segundo motivo")
    as_user(api, "a1", "admin")
    assert (await _users(api))["c1"]["banned_reason"] == "segundo motivo"
    history = (await api.get("/users/c1/bans")).json()["bans"]
    assert [h["reason"] for h in history] == ["segundo motivo", "primer motivo"]

    # Al desbloquear, el motivo del bloqueo deja de mostrarse en la lista pero queda en el historial
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")
    ana = (await _users(api))["c1"]
    assert ana["banned"] is False and ana["banned_reason"] is None
    history = (await api.get("/users/c1/bans")).json()["bans"]
    assert [(h["action"], h["reason"]) for h in history] == [
        ("unban", None), ("ban", "segundo motivo"), ("ban", "primer motivo"),
    ]


async def test_reason_too_long_is_rejected_by_command_and_endpoint(api, db, monkeypatch):
    from app.core.bans import MAX_REASON_LENGTH

    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 " + "x" * (MAX_REASON_LENGTH + 1))
    assert _results(admin) == [
        {"command": "ban", "ok": False, "code": "REASON_TOO_LONG", "max_length": MAX_REASON_LENGTH}
    ]
    as_user(api, "a1", "admin")
    res = await api.post("/users/c1/ban", json={"reason": "x" * (MAX_REASON_LENGTH + 1)})
    assert (res.status_code, res.json()["error"]["code"]) == (400, "REASON_TOO_LONG")
    assert (await _users(api))["c1"]["banned"] is False and await _log_rows(db) == []

    # Justo en el limite si se acepta
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 " + "x" * MAX_REASON_LENGTH)
    assert _results(admin)[0]["ok"] is True


async def test_endpoint_accepts_and_cleans_the_reason(api, db):
    as_user(api, "a1", "admin")
    res = await api.post("/users/c1/ban", json={"days": 2, "reason": "  linea uno\n\n  linea dos  "})
    assert res.status_code == 200 and res.json()["user"]["banned_reason"] == "linea uno linea dos"
    assert [r[1] for r in await _log_reasons(db)] == ["linea uno linea dos"]


async def test_reason_is_required_by_command_and_endpoint(api, db, monkeypatch):
    # Por comando: sin motivo, o con dias pero sin motivo, no se bloquea y no queda rastro
    for content in ("/ban ana", "/ban ana 7", "/ban ana 7   "):
        admin = await _command(api, db, monkeypatch, "a1", "admin", "general", content)
        assert _results(admin) == [{"command": "ban", "ok": False, "code": "REASON_REQUIRED"}], content
        assert _ban_events(admin) == []
    # Por el endpoint: sin motivo, vacio o solo espacios
    as_user(api, "a1", "admin")
    for body in ({}, {"days": 3}, {"reason": ""}, {"reason": "   \n  "}, {"reason": None}):
        res = await api.post("/users/c1/ban", json=body)
        assert (res.status_code, res.json()["error"]["code"]) == (400, "REASON_REQUIRED"), body
    assert (await _users(api))["c1"]["banned"] is False and await _log_rows(db) == []


async def test_text_after_the_user_is_the_reason_of_a_permanent_ban(api, db, monkeypatch):
    # Sin dias: todo lo que sigue al usuario es el motivo y el bloqueo es permanente
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana siete dias por spam")
    assert _results(admin) == [{"command": "ban", "ok": True, "user": "ana", "until": None}]
    assert await _log_reasons(db) == [("ban", "siete dias por spam")]


# ---------------------------------------------------------------------------
# Hallazgos del reviewer: detalle solo para admin, ambiguedad, fallo cerrado, rol releido
# ---------------------------------------------------------------------------

async def test_ban_details_are_only_for_admins(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 motivo secreto")

    # Un agente que lista usuarios ve QUE esta bloqueado y hasta cuando, pero no el motivo, quien lo aplico, cuando ni cuantas veces
    as_user(api, "g1", "agent")
    ana = (await _users(api))["c1"]
    assert ana["banned"] is True and ana["banned_until"]
    for hidden in ("banned_reason", "banned_by_username", "banned_at", "ban_count"):
        assert ana[hidden] is None, hidden

    # El propio bloqueado, consultando su perfil, tampoco lo ve
    as_user(api, "c1", "client")
    me = (await api.get("/users/c1")).json()["user"]
    assert me["banned"] is True
    for hidden in ("banned_reason", "banned_by_username", "banned_at", "ban_count"):
        assert me[hidden] is None, hidden

    # El admin si lo ve completo
    as_user(api, "a1", "admin")
    ana = (await _users(api))["c1"]
    assert ana["banned_reason"] == "motivo secreto" and ana["banned_by_username"] == "boss"
    assert ana["banned_at"] and ana["ban_count"] == 1


async def test_ambiguous_usernames_are_not_resolved_by_guess(api, db, monkeypatch):
    # "Ana" y "ana" pueden coexistir: la unicidad de la base distingue mayusculas
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('c10', 'p1', 'Ana', 'ana10@x.com', 'client')")
    await db.commit()

    async def banned():
        async with db.execute("SELECT id FROM users WHERE banned = 1 ORDER BY id") as cur:
            return [r[0] for r in await cur.fetchall()]

    # Solo se acepta la coincidencia IGUAL a lo escrito (con sus mayusculas)
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")
    assert await banned() == ["c1"]
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban Ana motivo")
    assert await banned() == ["c10"]
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban Ana")

    # Ninguna igual a lo escrito: se pide precision en vez de bloquear a una cuenta cualquiera
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ANA motivo")
    assert _results(admin) == [{"command": "ban", "ok": False, "code": "AMBIGUOUS_USER", "user": "ANA"}]
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ANA")
    assert _results(admin)[0]["code"] == "AMBIGUOUS_USER"
    assert await banned() == []
    # El correo si distingue a cada cuenta
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana10@x.com motivo")
    assert _results(admin)[0]["ok"] is True and await banned() == ["c10"]


async def test_rest_bans_the_exact_account_even_with_look_alike_names(api, db):
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('c10', 'p1', 'Ana', 'ana10@x.com', 'client')")
    await db.commit()
    as_user(api, "a1", "admin")

    # La pantalla Usuarios conoce el id: no depende de resolver "Ana" frente a "ana"
    res = await api.post("/users/c10/ban", json={"reason": "motivo"})
    assert res.status_code == 200 and res.json()["user"]["id"] == "c10"
    users = await _users(api)
    assert users["c10"]["banned"] is True and users["c1"]["banned"] is False

    res = await api.delete("/users/c10/ban")
    assert res.status_code == 200 and (await _users(api))["c10"]["banned"] is False


class _FailingDb:
    """Base cuya lectura siempre falla (por ejemplo, bloqueada)."""

    def __init__(self):
        self.calls = 0

    def execute(self, *args, **kwargs):
        self.calls += 1
        raise RuntimeError("database is locked")


async def test_active_ban_fails_closed_after_one_retry():
    from app.core.bans import BanState, active_ban

    db = _FailingDb()
    # Un envio que no se puede verificar no pasa: se reintenta una vez y luego se responde "bloqueado"
    assert await active_ban(db, "p1", "c1") == BanState(until=None)
    assert db.calls == 2
    # Quien solo informa no acusa a nadie por un fallo de lectura
    assert await active_ban(_FailingDb(), "p1", "c1", fail_closed=False) is None


async def test_send_is_refused_when_the_ban_state_cannot_be_read(monkeypatch):
    sio = FakeSio({"user_id": "c1", "project_id": PROJECT, "role": "client"})

    async def failing_db():
        return _FailingDb()

    async def allow(*args, **kwargs):
        return True

    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(events, "get_db", failing_db)
    monkeypatch.setattr(events, "validate_room_access", allow)
    monkeypatch.setattr(events, "check_rate_limit", lambda *a, **k: True)
    await events.on_message_send("/ns", "sid", {"room_id": "general", "content": "hola"})
    assert _errors(sio) == ["USER_BANNED"]
    assert [e for e, _d, _k in sio.emitted if e == "message:new"] == []


async def test_ban_state_reply_does_not_accuse_when_it_cannot_read(monkeypatch):
    sio = FakeSio({"user_id": "c1", "project_id": PROJECT, "role": "client"})

    async def failing_db():
        return _FailingDb()

    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(events, "get_db", failing_db)
    await events.on_ban_state("/ns", "sid-1", {})
    assert _ban_events(sio) == [({"banned": False, "until": None}, "sid-1")]


async def test_moderation_rereads_the_admin_role_from_the_database(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")

    # El socket de a1 se conecto como admin, pero despues lo degradaron: ya no puede moderar
    await db.execute("UPDATE users SET role = 'client' WHERE id = 'a1'")
    await db.commit()
    for content in ("/ban bob motivo", "/unban ana"):
        admin = await _command(api, db, monkeypatch, "a1", "admin", "general", content)
        assert _results(admin) == [{"command": "ban" if content.startswith("/ban") else "unban", "ok": False, "code": "FORBIDDEN"}], content
    async with db.execute("SELECT id FROM users WHERE banned = 1") as cur:
        assert [r[0] for r in await cur.fetchall()] == ["c1"]

    # Un admin desactivado tampoco
    await db.execute("UPDATE users SET role = 'admin', is_active = 0 WHERE id = 'a1'")
    await db.commit()
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")
    assert _results(admin)[0]["code"] == "FORBIDDEN"

    # Y al volver a ser admin activo, si
    await db.execute("UPDATE users SET is_active = 1 WHERE id = 'a1'")
    await db.commit()
    admin = await _command(api, db, monkeypatch, "a1", "admin", "general", "/unban ana")
    assert _results(admin)[0]["ok"] is True


async def test_general_notify_never_leaks_to_other_projects(db):
    from app.core.notifications import emit_message_notify
    from app.sockets.connections import connected

    connected["ns-a"] = {"c1": "s1", "c2": "s2"}
    connected["ns-b"] = {"x9": "s9"}
    try:
        sio = FakeSio()
        await emit_message_notify(sio, db, "ns-a", "p1", "general", "c1")
        assert [(k["room"], k["namespace"]) for e, _d, k in sio.emitted if e == "message:notify"] == [("user:c2", "ns-a")]
    finally:
        connected.pop("ns-a", None)
        connected.pop("ns-b", None)


# ---------------------------------------------------------------------------
# Ascender a admin levanta el bloqueo; bloquear a un agente lo expulsa de sus salas
# ---------------------------------------------------------------------------

async def test_promoting_a_banned_user_to_admin_lifts_the_ban(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana 7 spam")
    api.sio.emitted.clear()
    as_user(api, "a1", "admin")

    res = await api.patch("/users/c1", json={"role": "admin"})
    assert res.status_code == 200
    user = res.json()["user"]
    assert user["role"] == "admin" and user["banned"] is False and user["banned_until"] is None

    # Queda en el historial como un desbloqueo con su codigo (la interfaz lo traduce), a nombre de quien ascendio
    history = (await api.get("/users/c1/bans")).json()["bans"]
    assert [(h["action"], h["reason"], h["source"], h["actor_username"]) for h in history] == [
        ("unban", "promoted_to_admin", "users_screen", "boss"),
        ("ban", "spam", "command", "boss"),
    ]
    # Y se le avisa en vivo para que su campo de texto vuelva solo
    assert [(d, k["room"]) for e, d, k in api.sio.emitted if e == "user:ban"] == [
        ({"banned": False, "until": None}, "user:c1")
    ]
    # Ya puede escribir
    sio = await _command(api, db, monkeypatch, "c1", "admin", "general", "estoy de vuelta")
    assert _errors(sio) == [] and await _message_count(db, "estoy de vuelta") == 1


async def test_promotion_leaves_no_trace_when_there_was_no_active_ban(api, db, monkeypatch):
    as_user(api, "a1", "admin")
    # Sin bloqueo
    assert (await api.patch("/users/c2", json={"role": "admin"})).status_code == 200
    # Con el bloqueo ya vencido
    await db.execute("UPDATE users SET banned = 1, banned_until = '2020-01-01T00:00:00Z' WHERE id = 'c1'")
    await db.commit()
    assert (await api.patch("/users/c1", json={"role": "admin"})).status_code == 200
    assert await _log_rows(db) == []
    assert [e for e, _d, _k in api.sio.emitted if e == "user:ban"] == []


async def test_other_role_changes_do_not_lift_a_ban(api, db, monkeypatch):
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana motivo")
    as_user(api, "a1", "admin")
    # Cliente a agente sigue bloqueado: solo ascender a admin levanta el bloqueo
    res = await api.patch("/users/c1", json={"role": "agent"})
    assert res.status_code == 200 and res.json()["user"]["banned"] is True


async def test_banning_an_agent_evicts_it_from_its_rooms(api, db, monkeypatch):
    calls = []

    async def fake_evict(sio, namespace, user_id):
        calls.append((namespace, user_id))

    monkeypatch.setattr(events, "evict_from_rooms", fake_evict)
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban agent spam")
    assert calls == [("/ns", "g1")]

    # A un cliente no se le expulsa: sigue leyendo
    calls.clear()
    await _command(api, db, monkeypatch, "a1", "admin", "general", "/ban ana spam")
    assert calls == []


async def test_banning_an_agent_from_the_users_screen_also_evicts_it(api, monkeypatch):
    calls = []

    async def fake_evict(sio, namespace, user_id):
        calls.append((namespace, user_id))

    monkeypatch.setattr(users_module, "evict_from_rooms", fake_evict)
    as_user(api, "a1", "admin")
    assert (await api.post("/users/g1/ban", json={"reason": "motivo"})).status_code == 200
    assert calls == [("/key123", "g1")]
    calls.clear()
    assert (await api.post("/users/c1/ban", json={"reason": "motivo"})).status_code == 200
    assert calls == []


# ---------------------------------------------------------------------------
# Los comandos del chat general funcionan igual en los chats de Soporte (ticket y directo)
# ---------------------------------------------------------------------------

async def test_ban_and_unban_work_from_a_ticket_chat_even_when_it_is_closed(api, db, monkeypatch):
    as_user(api, "a1", "admin")
    ticket_id = (await create(api)).json()["ticket"]["id"]
    await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})
    room = "ticket:" + ticket_id

    sio = await _command(api, db, monkeypatch, "a1", "admin", room, "/ban bob 2 spam")
    assert _results(sio) == [{"command": "ban", "ok": True, "user": "bob", "until": _results(sio)[0]["until"]}]
    assert _results(sio)[0]["until"]
    assert _ban_events(sio)[0][1] == "user:c2"
    assert "message:new" not in [e for e, _d, _k in sio.emitted]

    sio = await _command(api, db, monkeypatch, "a1", "admin", room, "/unban bob")
    assert _results(sio) == [{"command": "unban", "ok": True, "user": "bob"}]
    assert await _message_count(db, "/ban%") == 0 and await _message_count(db, "/unban%") == 0


async def test_ban_and_unban_work_from_a_direct_chat(api, db, monkeypatch):
    sio = await _command(api, db, monkeypatch, "a1", "admin", "direct:a1:c1", "/ban ana motivo")
    assert _results(sio) == [{"command": "ban", "ok": True, "user": "ana", "until": None}]
    assert _ban_events(sio) == [({"banned": True, "until": None}, "user:c1")]
    sio = await _command(api, db, monkeypatch, "c1", "client", "direct:a1:c1", "hola")
    assert _errors(sio) == ["USER_BANNED"]

    sio = await _command(api, db, monkeypatch, "a1", "admin", "direct:a1:c1", "/unban ana")
    assert _results(sio) == [{"command": "unban", "ok": True, "user": "ana"}]
    sio = await _command(api, db, monkeypatch, "c1", "client", "direct:a1:c1", "hola")
    assert _errors(sio) == []


async def test_test_commands_in_a_ticket_chat_publish_as_the_simulated_role(api, db, monkeypatch):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    room = "ticket:" + ticket_id

    sio = await _command(api, db, monkeypatch, "a1", "admin", room, "/test hola de prueba")
    (msg,) = [d for e, d, _k in sio.emitted if e == "message:new"]
    assert msg["content"] == "hola de prueba" and msg["user_id"] == "sim:user" and msg["role"] == "client"

    sio = await _command(api, db, monkeypatch, "a1", "admin", room, "/testadmin respuesta")
    (msg,) = [d for e, d, _k in sio.emitted if e == "message:new"]
    assert msg["user_id"] == "sim:admin" and msg["role"] == "admin"


async def test_testnotify_in_a_ticket_chat_notifies_the_owner(api, db, monkeypatch):
    ticket_id = (await create(api)).json()["ticket"]["id"]
    room = "ticket:" + ticket_id
    sleeps = []

    async def fake_sleep(seconds):
        sleeps.append(seconds)

    monkeypatch.setattr(events.asyncio, "sleep", fake_sleep)
    sio = await _command(api, db, monkeypatch, "a1", "admin", room, "/testnotifyadmin 4 aviso")
    import asyncio
    await asyncio.gather(*list(events._pending_deliveries))

    assert sleeps == [4]
    (msg,) = [d for e, d, _k in sio.emitted if e == "message:new"]
    assert msg["content"] == "aviso" and msg["user_id"] == "sim:admin"
    # El dueno del chat (ana) recibe el aviso en su sala personal
    assert "user:c1" in [k.get("room") for e, _d, k in sio.emitted if e == "message:notify"]


async def test_client_message_in_a_ticket_notifies_connected_staff_only(db):
    from app.core.notifications import notification_targets
    from app.sockets.connections import connected

    await db.execute("INSERT INTO tickets (id, project_id, client_id) VALUES ('t8', 'p1', 'c1')")
    await db.execute("INSERT INTO users (id, project_id, username, email, role, is_active) VALUES ('g2', 'p1', 'agent2', 'g2@x.com', 'agent', 1)")
    await db.execute("UPDATE users SET banned = 1 WHERE id = 'g2'")
    await db.commit()
    connected["ns-staff"] = {"c1": "s1", "c2": "s2", "a1": "s3", "g1": "s4", "g2": "s5"}
    try:
        # Staff conectado (admin y agente libre); no otros clientes, ni el agente bloqueado, ni el remitente
        assert sorted(await notification_targets(db, "p1", "ticket:t8", "c1", "ns-staff")) == ["a1", "g1"]
        # Si escribe el staff, solo se avisa al dueno
        assert await notification_targets(db, "p1", "ticket:t8", "a1", "ns-staff") == ["c1"]
    finally:
        connected.pop("ns-staff", None)
