"""
Tests de los comandos de chat (/test, /testadmin).

Cubre:
- resolve_command: parseo, autorizacion por rol y casos que se tratan como texto literal.
- message:send como admin: el mensaje sale con la identidad simulada, sin el comando.
- message:send como cliente/agente: el texto se envia literal (el comando no se ejecuta).
- El historial devuelve la identidad simulada, no la del admin que lo creo.
"""
import asyncio

import aiosqlite
import pytest
import pytest_asyncio

import app.sockets.events as events
from app.core.chat_commands import MAX_DELAY_SECONDS, parse_delay, resolve_command
from app.sockets.events import _fetch_history
from direct_helpers import create_direct_tables, seed_direct

PROJECT = "p1"
ROOM = "general"


# ---------------------------------------------------------------------------
# resolve_command
# ---------------------------------------------------------------------------

def test_admin_test_command_resolves_with_text():
    command, text = resolve_command("/test hola mundo", "admin")
    assert command.name == "test"
    assert command.simulate_as == "user"
    assert text == "hola mundo"


def test_admin_testadmin_command_resolves():
    command, text = resolve_command("/testadmin  necesito ayuda ", "admin")
    assert command.name == "testadmin"
    assert command.simulate_as == "admin"
    assert text == "necesito ayuda"


def test_command_name_is_case_insensitive_and_text_keeps_quotes():
    command, text = resolve_command('/TEST "entre comillas"', "admin")
    assert command.name == "test"
    assert text == '"entre comillas"'


@pytest.mark.parametrize("role", ["client", "agent", ""])
def test_non_admin_never_resolves(role):
    assert resolve_command("/test hola", role) is None
    assert resolve_command("/testadmin hola", role) is None


@pytest.mark.parametrize("content", ["/test", "/test   ", "/", "/ test hola", "/unknown hola", "hola /test x", "test hola"])
def test_invalid_commands_are_literal(content):
    assert resolve_command(content, "admin") is None


# ---------------------------------------------------------------------------
# message:send (handler real, socket y DB falsos)
# ---------------------------------------------------------------------------

class FakeSio:
    def __init__(self, session):
        self.session = session
        self.emitted = []

    async def get_session(self, sid, namespace=None):
        return self.session

    async def emit(self, event, data, **kwargs):
        self.emitted.append((event, data))


@pytest_asyncio.fixture
async def db():
    conn = await aiosqlite.connect(":memory:")
    await conn.executescript(
        """
        CREATE TABLE users (
            id TEXT PRIMARY KEY, project_id TEXT, username TEXT, role TEXT, is_active INTEGER DEFAULT 1,
            banned INTEGER NOT NULL DEFAULT 0, banned_until TEXT DEFAULT NULL
        );
        CREATE TABLE messages (
            id TEXT PRIMARY KEY, project_id TEXT, room_id TEXT, sender_id TEXT,
            content TEXT, content_type TEXT,
            created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            simulated_as TEXT
        );
        CREATE TABLE attachments (
            id TEXT PRIMARY KEY, message_id TEXT, url TEXT,
            width INTEGER, height INTEGER, size_bytes INTEGER
        );
        INSERT INTO users (id, project_id, username, role) VALUES ('admin-1', 'p1', 'boss', 'admin');
        INSERT INTO users (id, project_id, username, role) VALUES ('client-1', 'p1', 'ana', 'client');
        """
    )
    # Los directos ya no se abren solos: la conversacion de admin-1 y client-1 existe (feature 18)
    await create_direct_tables(conn)
    await seed_direct(conn, "admin-1", "client-1")
    yield conn
    await conn.close()


async def _send(monkeypatch, db, user_id, role, content):
    sio = FakeSio({"user_id": user_id, "project_id": PROJECT, "role": role})

    async def fake_get_db():
        return db

    async def fake_access(*args, **kwargs):
        return True

    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(events, "get_db", fake_get_db)
    monkeypatch.setattr(events, "validate_room_access", fake_access)
    monkeypatch.setattr(events, "check_rate_limit", lambda *a, **k: True)

    await events.on_message_send("/ns", "sid", {"room_id": ROOM, "content": content})
    return [data for event, data in sio.emitted if event == "message:new"]


async def test_admin_test_emits_message_as_normal_user(monkeypatch, db):
    (msg,) = await _send(monkeypatch, db, "admin-1", "admin", "/test hola desde otro")
    assert msg["content"] == "hola desde otro"
    assert msg["user_id"] == "sim:user"
    assert msg["username"] == "Test User"
    assert msg["role"] == "client"
    assert msg["content_type"] == "text"


async def test_admin_testadmin_emits_message_as_admin(monkeypatch, db):
    (msg,) = await _send(monkeypatch, db, "admin-1", "admin", "/testadmin te ayudo")
    assert msg["content"] == "te ayudo"
    assert msg["user_id"] == "sim:admin"
    assert msg["role"] == "admin"


async def test_client_command_is_sent_literally(monkeypatch, db):
    (msg,) = await _send(monkeypatch, db, "client-1", "client", "/test lo que sea")
    assert msg["content"] == "/test lo que sea"
    assert msg["user_id"] == "client-1"
    assert msg["role"] == "client"


async def test_admin_plain_message_is_unchanged(monkeypatch, db):
    (msg,) = await _send(monkeypatch, db, "admin-1", "admin", "hola normal")
    assert msg["content"] == "hola normal"
    assert msg["user_id"] == "admin-1"
    assert msg["username"] == "boss"


async def test_history_returns_simulated_identity(monkeypatch, db):
    await _send(monkeypatch, db, "admin-1", "admin", "/test uno")
    await _send(monkeypatch, db, "admin-1", "admin", "/testadmin dos")
    await _send(monkeypatch, db, "admin-1", "admin", "tres")
    msgs, _ = await _fetch_history(PROJECT, ROOM, db, limit=50)
    by_content = {m["content"]: m for m in msgs}
    assert by_content["uno"]["user_id"] == "sim:user" and by_content["uno"]["role"] == "client"
    assert by_content["dos"]["user_id"] == "sim:admin" and by_content["dos"]["role"] == "admin"
    assert by_content["tres"]["user_id"] == "admin-1" and by_content["tres"]["username"] == "boss"


# ---------------------------------------------------------------------------
# /testnotify y /testnotifyadmin (diferidos)
# ---------------------------------------------------------------------------

def test_parse_delay():
    assert parse_delay("10 hola mundo") == (10, "hola mundo")
    assert parse_delay("0 ya") == (0, "ya")
    assert parse_delay(f"{MAX_DELAY_SECONDS} tope") == (MAX_DELAY_SECONDS, "tope")
    for bad in ("", "10", "abc hola", "-5 hola", "1.5 hola", f"{MAX_DELAY_SECONDS + 1} tarde", "٣ hola"):
        assert parse_delay(bad) is None, bad


def test_testnotify_resolution_and_literal_cases():
    command, argument = resolve_command("/testnotify 10 hola", "admin")
    assert command.name == "testnotify" and command.simulate_as == "user" and command.delayed
    command, _ = resolve_command("/testnotifyadmin 5 hola", "admin")
    assert command.simulate_as == "admin" and command.delayed
    # Sin segundos validos, sin texto o sin ser admin: texto literal
    assert resolve_command("/testnotify hola", "admin") is None
    assert resolve_command("/testnotify 10", "admin") is None
    assert resolve_command("/testnotify 999 hola", "admin") is None
    assert resolve_command("/testnotify 10 hola", "client") is None


async def _send_delayed(monkeypatch, db, content, room="direct:admin-1:client-1"):
    sio = FakeSio({"user_id": "admin-1", "project_id": PROJECT, "role": "admin"})
    sleeps = []

    async def fake_get_db():
        return db

    async def fake_access(*args, **kwargs):
        return True

    async def fake_sleep(seconds):
        sleeps.append(seconds)

    monkeypatch.setattr(events, "sio", sio)
    monkeypatch.setattr(events, "get_db", fake_get_db)
    monkeypatch.setattr(events, "validate_room_access", fake_access)
    monkeypatch.setattr(events, "check_rate_limit", lambda *a, **k: True)
    monkeypatch.setattr(events.asyncio, "sleep", fake_sleep)

    await events.on_message_send("/ns", "sid", {"room_id": room, "content": content})
    immediate = [e for e, _d in sio.emitted]
    await asyncio.gather(*list(events._pending_deliveries))
    return sio, sleeps, immediate


async def test_testnotify_delivers_later_as_user_and_notifies_everyone(monkeypatch, db):
    sio, sleeps, immediate = await _send_delayed(monkeypatch, db, "/testnotify 7 hola luego")
    # Nada se emite al instante: el mensaje llega tras esperar los segundos pedidos
    assert immediate == [] and sleeps == [7]
    (msg,) = [d for e, d in sio.emitted if e == "message:new"]
    assert msg["content"] == "hola luego" and msg["user_id"] == "sim:user" and msg["role"] == "client"
    # El aviso llega a los dos participantes, tambien al admin que ejecuto el comando
    assert len([1 for e, _d in sio.emitted if e == "message:notify"]) == 2


async def test_testnotifyadmin_delivers_later_as_admin(monkeypatch, db):
    sio, sleeps, _ = await _send_delayed(monkeypatch, db, "/testnotifyadmin 3 soporte")
    (msg,) = [d for e, d in sio.emitted if e == "message:new"]
    assert msg["user_id"] == "sim:admin" and msg["role"] == "admin" and sleeps == [3]


async def test_testnotify_invalid_is_sent_literally(monkeypatch, db):
    sio, sleeps, _ = await _send_delayed(monkeypatch, db, "/testnotify abc hola")
    (msg,) = [d for e, d in sio.emitted if e == "message:new"]
    assert msg["content"] == "/testnotify abc hola" and msg["user_id"] == "admin-1" and sleeps == []


# ---------------------------------------------------------------------------
# /ban y /unban
# ---------------------------------------------------------------------------

def test_ban_commands_resolve_for_admin_and_are_literal_for_others():
    from app.core.chat_commands import resolve_command

    command, argument = resolve_command("/ban ana 7", "admin")
    assert (command.name, command.action, argument) == ("ban", True, "ana 7")
    assert resolve_command("/UNBAN ana", "admin")[0].name == "unban"
    for role in ("client", "agent"):
        assert resolve_command("/ban ana", role) is None
        assert resolve_command("/unban ana", role) is None


def test_ban_commands_without_argument_still_resolve_for_admin():
    from app.core.chat_commands import resolve_command

    # Un "/ban" a medias no se publica en el chat: el servidor responde con el error de uso
    assert resolve_command("/ban", "admin")[1] == ""
    assert resolve_command("/unban   ", "admin")[1] == ""
    # Los demas comandos sin texto siguen tratandose como texto normal
    assert resolve_command("/test", "admin") is None
    assert resolve_command("/changestatus", "admin") is None
    # Y un no admin escribiendo "/ban" a secas envia texto literal
    assert resolve_command("/ban", "client") is None


def test_parse_ban_args():
    from app.core.bans import MAX_BAN_DAYS
    from app.core.chat_commands import parse_ban_args

    # Sin dias es permanente; todo lo que sigue al usuario es el motivo
    assert parse_ban_args("ana spam") == ("ana", None, "spam")
    assert parse_ban_args("ana spam repetido") == ("ana", None, "spam repetido")
    assert parse_ban_args("  ana   insulta   a otros  ") == ("ana", None, "insulta   a otros")
    # Si lo que sigue al usuario es un entero, son los dias, y el resto es el motivo
    assert parse_ban_args("ana 7 spam") == ("ana", 7, "spam")
    assert parse_ban_args("ana 2 cuentas falsas") == ("ana", 2, "cuentas falsas")
    assert parse_ban_args("ana 3 3 veces") == ("ana", 3, "3 veces")
    assert parse_ban_args(f"ana {MAX_BAN_DAYS} abuso") == ("ana", MAX_BAN_DAYS, "abuso")
    assert parse_ban_args("  ana   30   abuso  ") == ("ana", 30, "abuso")


def test_parse_ban_args_without_reason_is_returned_for_the_server_to_reject():
    from app.core.chat_commands import parse_ban_args

    # El motivo es obligatorio, pero lo rechaza el servidor con REASON_REQUIRED (el parser solo separa)
    assert parse_ban_args("ana") == ("ana", None, None)
    assert parse_ban_args("ana 7") == ("ana", 7, None)
    assert parse_ban_args("ana 7   ") == ("ana", 7, None)


def test_parse_ban_args_treats_non_integers_as_the_reason():
    from app.core.chat_commands import parse_ban_args

    # Lo que no es un entero va al motivo: es un bloqueo permanente con ese motivo
    assert parse_ban_args("ana siete") == ("ana", None, "siete")
    assert parse_ban_args("ana -1") == ("ana", None, "-1")
    assert parse_ban_args("ana 1.5 veces") == ("ana", None, "1.5 veces")
    assert parse_ban_args("ana \u0663") == ("ana", None, "\u0663")


def test_parse_ban_args_rejects_missing_user_and_days_out_of_range():
    from app.core.bans import MAX_BAN_DAYS
    from app.core.chat_commands import parse_ban_args

    for bad in ("", "   ", "ana 0", "ana 0 spam", f"ana {MAX_BAN_DAYS + 1} spam", "ana 99999"):
        assert parse_ban_args(bad) is None, bad


def test_parse_unban_args():
    from app.core.chat_commands import parse_unban_args

    assert parse_unban_args("ana") == "ana"
    assert parse_unban_args("  ana ") == "ana"
    assert parse_unban_args("") is None
    assert parse_unban_args("ana bob") is None
