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
import app.core.cleanup as cleanup_module
import app.core.tickets as core_tickets
import app.sockets.events as events
from app.config import settings
from app.core.errors import validation_exception_handler
from app.core.guards import get_scoped_project
from app.core.tickets import is_room_closed_for_sender, register_room_message
from app.database import get_db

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
            id TEXT PRIMARY KEY, project_id TEXT, username TEXT, role TEXT, is_active INTEGER DEFAULT 1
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
        INSERT INTO users VALUES ('c1', 'p1', 'ana', 'client', 1);
        INSERT INTO users VALUES ('c2', 'p1', 'bob', 'client', 1);
        INSERT INTO users VALUES ('a1', 'p1', 'boss', 'admin', 1);
        INSERT INTO users VALUES ('g1', 'p1', 'agent', 'agent', 1);
        """
    )
    yield conn
    await conn.close()


@pytest_asyncio.fixture
async def api(db, monkeypatch, tmp_path):
    fake_sio = FakeSio()
    monkeypatch.setattr(core_tickets, "sio", fake_sio)
    monkeypatch.setattr(upload_module, "sio", fake_sio)
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path))

    state = {"user_id": "c1", "role": "client"}

    async def override_scoped():
        return {"project": {"id": PROJECT, "name": "P"}, "user_id": state["user_id"], "role": state["role"]}

    async def override_db():
        return db

    app = FastAPI()
    app.include_router(tickets_module.router, prefix="/tickets")
    app.include_router(upload_module.router, prefix="/upload")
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
    # Otro proyecto, sala desconocida, directo mal formado y general: nadie
    assert await notification_targets(db, "otro", "ticket:t9", "a1") == []
    assert await notification_targets(db, "p1", "general", "c1") == []
    assert await notification_targets(db, "p1", "direct:c1", "c1") == []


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
