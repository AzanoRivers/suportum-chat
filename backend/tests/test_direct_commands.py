"""
Comandos de chat dentro de un directo (b18): /close, /reopen, /ban, /unban y los que se mantienen.

Cubre:
- /close y /reopen: admin y agent participantes, efecto (estado, marca de sistema, direct:updated a los dos).
- Un client que los escribe los envia como texto. Fuera de un directo: NOT_A_DIRECT_CHAT.
- /ban y /unban solo sobre el OTRO participante y solo admin; un admin como otro participante se rechaza.
- /test, /testadmin, /testnotify y /testnotifyadmin se mantienen para admin; /changestatus y /assign siguen rechazados.
- La maquina de comandos y el catalogo.
"""
import pytest

import app.core.chat_commands as chat_commands
from app.core.machines.command_machine import COMMAND_MACHINE, STEPS, step_problems
from app.core.machines.facts import load_command_facts
from app.core.machines.command_machine import evaluate
from app.core.chat_commands import COMMANDS, resolve_command
from direct_world import NS, PROJECT, api, as_user, world  # noqa: F401  (fixtures)


def results(world):
    return [d for e, d, _k in world.sio.emitted if e == "command:result"]


async def run(world, uid, role, room, text):
    world.sio.clear()
    await world.send(uid, role, room, text)
    return results(world)


async def _new(world, a="a1", b="c1"):
    room = await world.open_direct(a, b)
    world.sio.clear()
    return room


# ---------------------------------------------------------------------------
# Resolucion
# ---------------------------------------------------------------------------

def test_close_and_reopen_resolve_for_staff_and_are_literal_for_clients():
    for role in ("admin", "agent"):
        for name in ("close", "reopen"):
            command, argument = resolve_command("/" + name, role)
            assert (command.name, command.action, command.room_kind, argument) == (name, True, "direct", "")
    for name in ("close", "reopen"):
        assert resolve_command("/" + name, "client") is None
        assert resolve_command("/" + name, "") is None
    # Mayusculas, espacios, y con texto detras todavia resuelve (para decir INVALID_ARGS)
    assert resolve_command("  /CLOSE  ", "agent")[0].name == "close"
    assert resolve_command("/close la puerta", "admin")[1] == "la puerta"


def test_ban_and_unban_stay_admin_only():
    for role in ("agent", "client"):
        assert resolve_command("/ban ana spam", role) is None
        assert resolve_command("/unban ana", role) is None
    assert resolve_command("/ban ana spam", "admin")[0].name == "ban"


def test_command_registry_is_consistent_with_the_machine():
    assert step_problems() == []
    for name in ("close", "reopen"):
        assert COMMANDS[name].staff_only and not COMMANDS[name].admin_only
    assert COMMANDS["close"].steps == ("require_direct_room", "require_no_argument", "direct_allows_close")
    assert COMMANDS["reopen"].steps == ("require_direct_room", "require_no_argument", "direct_allows_reopen")
    assert COMMANDS["ban"].steps.index("require_direct_target") == COMMANDS["ban"].steps.index("resolve_target_user") + 1
    assert COMMANDS["unban"].steps.index("require_direct_target") == COMMANDS["unban"].steps.index("resolve_target_user") + 1
    assert {"require_direct_room", "require_no_argument", "direct_allows_close", "direct_allows_reopen",
            "require_direct_target"} <= set(STEPS)
    table = COMMAND_MACHINE.to_dict()
    assert table["meta"]["steps"]["close"] == list(COMMANDS["close"].steps)
    assert [c["name"] for c in chat_commands.catalog() if c["room"] == "direct"] == ["close", "reopen"]


# ---------------------------------------------------------------------------
# /close y /reopen
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("uid,role", [("a1", "admin"), ("g1", "agent")])
async def test_staff_closes_and_reopens_with_commands(world, uid, role):
    room = await _new(world, uid, "c1")
    out = await run(world, uid, role, room, "/close")
    assert out == [{"command": "close", "ok": True}]
    assert (await world.chat(uid, "c1"))[1] == "closed"
    assert await world.rows("SELECT content, content_type FROM messages") == [("direct_closed", "system")]
    # No se publico el texto del comando
    assert [d for d in world.sio.to_room("message:new", room) if d["content_type"] != "system"] == []
    for user in (uid, "c1"):
        assert world.sio.to_room("direct:updated", "user:" + user)[-1]["chat"]["status"] == "closed"
    # Cerrado: el cliente no envia, y se puede reabrir con el comando
    world.sio.clear()
    await world.send("c1", "client", room, "hola?")
    assert world.sio.errors() == ["DIRECT_CLOSED"]
    out = await run(world, uid, role, room, "/reopen")
    assert out == [{"command": "reopen", "ok": True}]
    assert (await world.chat(uid, "c1"))[1] == "open"
    assert [r[0] for r in await world.rows("SELECT content FROM messages ORDER BY rowid")] == ["direct_closed", "direct_reopened"]
    world.sio.clear()
    await world.send("c1", "client", room, "ya puedo")
    assert world.sio.errors() == []


async def test_close_and_reopen_rejections(world):
    room = await _new(world)
    # Ya abierto: no hay nada que reabrir
    assert await run(world, "a1", "admin", room, "/reopen") == [
        {"command": "reopen", "ok": False, "code": "DIRECT_NOT_CLOSED"}]
    # Con texto detras: no cierra nada
    assert await run(world, "a1", "admin", room, "/close la puerta") == [
        {"command": "close", "ok": False, "code": "INVALID_ARGS"}]
    assert (await world.chat("a1", "c1"))[1] == "open"
    await run(world, "a1", "admin", room, "/close")
    assert await run(world, "a1", "admin", room, "/close") == [
        {"command": "close", "ok": False, "code": "DIRECT_CLOSED"}]
    # Solo una marca de sistema: los intentos rechazados no dejan rastro
    assert await world.rows("SELECT COUNT(*) FROM messages") == [(1,)]


async def test_a_client_typing_close_sends_it_as_text(world):
    room = await _new(world)
    out = await run(world, "c1", "client", room, "/close")
    assert out == []
    assert [d["content"] for d in world.sio.to_room("message:new", room)] == ["/close"]
    assert (await world.chat("a1", "c1"))[1] == "open"


async def test_close_outside_a_direct_chat_is_rejected_with_a_clear_code(world):
    assert await run(world, "a1", "admin", "general", "/close") == [
        {"command": "close", "ok": False, "code": "NOT_A_DIRECT_CHAT"}]
    assert await run(world, "g1", "agent", "general", "/reopen") == [
        {"command": "reopen", "ok": False, "code": "NOT_A_DIRECT_CHAT"}]
    await world.db.execute(
        "INSERT INTO tickets (id, project_id, title, description, client_id) VALUES ('t1', 'p1', 'T', 'd', 'c1')")
    await world.db.commit()
    assert await run(world, "a1", "admin", "ticket:t1", "/close") == [
        {"command": "close", "ok": False, "code": "NOT_A_DIRECT_CHAT"}]
    # Nada se publico como mensaje
    assert world.sio.to_room("message:new", "general") == []


async def test_a_staff_member_who_is_not_a_participant_cannot_reach_the_chat_at_all(world):
    room = await _new(world)
    assert await run(world, "a2", "admin", room, "/close") == []
    assert world.sio.errors() == ["FORBIDDEN_ROOM"]
    assert (await world.chat("a1", "c1"))[1] == "open"


async def test_close_by_a_staff_whose_role_was_downgraded_in_the_database(world):
    room = await _new(world, "g1", "c1")
    await world.set_user("g1", role="client")   # la sesion aun dice agent
    out = await run(world, "g1", "agent", room, "/close")
    assert out == [{"command": "close", "ok": False, "code": "FORBIDDEN"}]
    assert (await world.chat("g1", "c1"))[1] == "open"


# ---------------------------------------------------------------------------
# /ban y /unban
# ---------------------------------------------------------------------------

async def test_admin_bans_and_unbans_the_other_participant(world):
    room = await _new(world)
    out = await run(world, "a1", "admin", room, "/ban ana 7 spam")
    assert out[0]["ok"] is True and out[0]["user"] == "ana" and out[0]["until"]
    assert (await world.one("SELECT banned FROM users WHERE id = 'c1'")) == (1,)
    assert world.sio.to_room("user:ban", "user:c1")[0]["banned"] is True
    # Bloqueado: no escribe en el directo
    world.sio.clear()
    await world.send("c1", "client", room, "hola")
    assert world.sio.errors() == ["USER_BANNED"]
    out = await run(world, "a1", "admin", room, "/unban ana")
    assert out == [{"command": "unban", "ok": True, "user": "ana"}]
    assert (await world.one("SELECT banned FROM users WHERE id = 'c1'")) == (0,)
    world.sio.clear()
    await world.send("c1", "client", room, "hola de nuevo")
    assert world.sio.errors() == []


async def test_ban_in_a_direct_rejects_other_accounts_and_admins(world):
    room = await _new(world)
    # Un tercero que no participa
    assert await run(world, "a1", "admin", room, "/ban bob spam") == [
        {"command": "ban", "ok": False, "code": "TARGET_NOT_PARTICIPANT", "user": "bob"}]
    assert await run(world, "a1", "admin", room, "/unban bob") == [
        {"command": "unban", "ok": False, "code": "TARGET_NOT_PARTICIPANT", "user": "bob"}]
    assert (await world.one("SELECT banned FROM users WHERE id = 'c2'")) == (0,)
    # Uno mismo (no es el otro participante)
    assert (await run(world, "a1", "admin", room, "/ban boss spam"))[0]["code"] == "TARGET_NOT_PARTICIPANT"
    # El otro participante es admin: se rechaza
    admins = await _new(world, "a1", "a2")
    assert await run(world, "a1", "admin", admins, "/ban chief spam") == [
        {"command": "ban", "ok": False, "code": "CANNOT_BAN_ADMIN", "user": "chief"}]
    assert (await world.one("SELECT banned FROM users WHERE id = 'a2'")) == (0,)
    # Sin bloqueo vigente
    assert (await run(world, "a1", "admin", room, "/unban ana"))[0]["code"] == "NOT_BANNED"
    # Motivo obligatorio
    assert (await run(world, "a1", "admin", room, "/ban ana"))[0]["code"] == "REASON_REQUIRED"
    assert (await world.one("SELECT banned FROM users WHERE id = 'c1'")) == (0,)


async def test_agents_and_clients_cannot_moderate_from_a_direct(world):
    room = await _new(world, "g1", "c1")
    world.sio.clear()
    await world.send("g1", "agent", room, "/ban ana spam")
    # Para un agente es texto literal
    assert results(world) == []
    assert [d["content"] for d in world.sio.to_room("message:new", room)] == ["/ban ana spam"]
    assert (await world.one("SELECT banned FROM users WHERE id = 'c1'")) == (0,)


# ---------------------------------------------------------------------------
# Los que se mantienen y los que siguen rechazados
# ---------------------------------------------------------------------------

async def test_test_commands_still_work_for_admin_in_a_direct(world):
    room = await _new(world)
    await run(world, "a1", "admin", room, "/test hola de prueba")
    (msg,) = world.sio.to_room("message:new", room)
    assert msg["user_id"] == "sim:user" and msg["content"] == "hola de prueba" and msg["role"] == "client"
    world.sio.clear()
    await world.send("a1", "admin", room, "/testadmin soporte")
    assert world.sio.to_room("message:new", room)[0]["user_id"] == "sim:admin"
    # Un client escribiendo /test lo envia como texto normal
    world.sio.clear()
    await world.send("c1", "client", room, "/test no soy admin")
    assert [d["user_id"] for d in world.sio.to_room("message:new", room)] == ["c1"]


async def test_test_commands_respect_the_closed_state(world):
    room = await _new(world)
    await run(world, "a1", "admin", room, "/close")
    world.sio.clear()
    await world.send("a1", "admin", room, "/test hola")
    assert world.sio.errors() == ["DIRECT_CLOSED"] and world.sio.to_room("message:new", room) == []


async def test_changestatus_and_assign_stay_rejected_in_a_direct(world):
    room = await _new(world)
    assert await run(world, "a1", "admin", room, "/changestatus resolved") == [
        {"command": "changestatus", "ok": False, "code": "NOT_A_SUPPORT_CHAT"}]
    assert await run(world, "a1", "admin", room, "/assign agent") == [
        {"command": "assign", "ok": False, "code": "NOT_A_SUPPORT_CHAT"}]


async def test_command_facts_in_a_direct(world):
    room = await _new(world)
    facts = await load_command_facts(world.db, PROJECT, "a1", "admin", room, COMMANDS["close"], "")
    assert facts.direct is not None and facts.direct.is_member and facts.direct.other_id == "c1"
    assert evaluate(facts).ok
    # Sin conversacion (sala inventada): la maquina no la encuentra
    facts = await load_command_facts(world.db, PROJECT, "a1", "admin", "direct:a1:c3", COMMANDS["close"], "")
    assert evaluate(facts).code == "NOT_FOUND"
    # Un comando que no necesita los hechos del directo no los carga
    facts = await load_command_facts(world.db, PROJECT, "a1", "admin", room, COMMANDS["test"], "hola")
    assert facts.direct is None
