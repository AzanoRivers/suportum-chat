"""
Tests de /assign (b14): asigna el chat de Soporte actual a un admin o agente.

Reutiliza las fixtures y ayudantes de test_support_chats.py (base en memoria, cliente HTTP y FakeSio).
"""
from app.core.chat_commands import parse_assign_args, resolve_command
from test_support_chats import (  # noqa: F401  (las fixtures se importan por nombre)
    FakeSio,
    PROJECT,
    _command,
    _results,
    api,
    as_user,
    create,
    db,
)


async def _ticket(api) -> str:
    as_user(api, "c1", "client")
    return (await create(api)).json()["ticket"]["id"]


async def _assign(api, db, monkeypatch, ticket_id, arg, actor=("a1", "admin")):
    text = "/assign" + ((" " + arg) if arg is not None else "")
    return await _command(api, db, monkeypatch, actor[0], actor[1], "ticket:" + ticket_id, text)


async def _agent_id(db, ticket_id):
    async with db.execute("SELECT agent_id FROM tickets WHERE id = ?", (ticket_id,)) as cur:
        return (await cur.fetchone())[0]


async def _count_messages(db, ticket_id):
    async with db.execute("SELECT COUNT(*) FROM messages WHERE room_id = ?", ("ticket:" + ticket_id,)) as cur:
        return (await cur.fetchone())[0]


# ---------------------------------------------------------------------------
# Resolucion y parser
# ---------------------------------------------------------------------------

def test_resolution_by_role():
    resolved = resolve_command("/assign agent", "admin")
    assert resolved is not None and resolved[0].name == "assign" and resolved[0].action
    assert resolve_command("/assign agent", "client") is None
    assert resolve_command("/assign agent", "agent") is None
    # A medias se resuelve para responder con el error de uso en vez de publicarse
    half = resolve_command("/assign", "admin")
    assert half is not None and half[1] == ""


def test_parse_assign_args_needs_exactly_one_token():
    assert parse_assign_args("agent") == "agent"
    assert parse_assign_args("  agent  ") == "agent"
    assert parse_assign_args("") is None
    assert parse_assign_args("agent boss") is None


# ---------------------------------------------------------------------------
# Exito
# ---------------------------------------------------------------------------

async def test_assign_by_username_notifies_and_sends_no_message(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    before = await _count_messages(db, ticket_id)
    sio = await _assign(api, db, monkeypatch, ticket_id, "Agent")

    assert _results(sio) == [{"command": "assign", "ok": True, "user": "agent", "role": "agent"}]
    assert await _agent_id(db, ticket_id) == "g1"
    updated = [d for e, d, _k in sio.emitted if e == "ticket:updated"]
    assert updated and updated[0]["ticket"]["agent_id"] == "g1" and updated[0]["ticket"]["agent_name"] == "agent"
    rooms = {k["room"] for e, _d, k in sio.emitted if e == "ticket:updated"}
    assert rooms == {"ticket:" + ticket_id, "user:c1", "orders:board"}
    assert "message:new" not in [e for e, _d, _k in sio.emitted]
    assert await _count_messages(db, ticket_id) == before
    # No cambia el estado
    async with db.execute("SELECT status FROM tickets WHERE id = ?", (ticket_id,)) as cur:
        assert (await cur.fetchone())[0] == "pending"


async def test_assign_by_email_and_to_another_admin(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    sio = await _assign(api, db, monkeypatch, ticket_id, "CHIEF@x.com")
    assert _results(sio) == [{"command": "assign", "ok": True, "user": "chief", "role": "admin"}]
    assert await _agent_id(db, ticket_id) == "a2"


async def test_assign_can_assign_the_actor_themselves(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    sio = await _assign(api, db, monkeypatch, ticket_id, "boss")
    assert _results(sio)[0]["ok"] is True
    assert await _agent_id(db, ticket_id) == "a1"


async def test_reassign_replaces_the_previous_agent(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    await _assign(api, db, monkeypatch, ticket_id, "agent")
    sio = await _assign(api, db, monkeypatch, ticket_id, "chief")
    assert _results(sio)[0]["ok"] is True
    assert await _agent_id(db, ticket_id) == "a2"


# ---------------------------------------------------------------------------
# Codigos de error, en el orden de la spec
# ---------------------------------------------------------------------------

async def _fail(api, db, monkeypatch, ticket_id, arg, code, **extra):
    sio = await _assign(api, db, monkeypatch, ticket_id, arg)
    result = _results(sio)
    assert len(result) == 1
    assert result[0]["ok"] is False and result[0]["code"] == code
    for key, value in extra.items():
        assert result[0][key] == value
    assert "ticket:updated" not in [e for e, _d, _k in sio.emitted]
    return sio


async def test_missing_or_extra_arguments_are_invalid_args(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    await _fail(api, db, monkeypatch, ticket_id, None, "INVALID_ARGS")
    await _fail(api, db, monkeypatch, ticket_id, "agent boss", "INVALID_ARGS")
    assert await _agent_id(db, ticket_id) is None
    # El /assign a medias no se publica como mensaje
    assert await _count_messages(db, ticket_id) == 1


async def test_unknown_user(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    await _fail(api, db, monkeypatch, ticket_id, "nadie", "USER_NOT_FOUND")


async def test_ambiguous_user(api, db, monkeypatch):
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('g2','p1','AGENT','a2@x.com','agent')")
    await db.commit()
    ticket_id = await _ticket(api)
    await _fail(api, db, monkeypatch, ticket_id, "agEnt", "AMBIGUOUS_USER")
    # Una coincidencia exacta de mayusculas desambigua
    sio = await _assign(api, db, monkeypatch, ticket_id, "AGENT")
    assert _results(sio)[0]["ok"] is True
    assert await _agent_id(db, ticket_id) == "g2"


async def test_user_from_another_project_is_not_found(api, db, monkeypatch):
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('x1','other','stranger','s@o.com','agent')")
    await db.commit()
    ticket_id = await _ticket(api)
    await _fail(api, db, monkeypatch, ticket_id, "stranger", "USER_NOT_FOUND")


async def test_client_target_is_not_staff(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    await _fail(api, db, monkeypatch, ticket_id, "bob", "NOT_STAFF", user="bob")


async def test_inactive_target(api, db, monkeypatch):
    await db.execute("UPDATE users SET is_active = 0 WHERE id = 'g1'")
    await db.commit()
    ticket_id = await _ticket(api)
    await _fail(api, db, monkeypatch, ticket_id, "agent", "USER_INACTIVE")


async def test_banned_agent_target(api, db, monkeypatch):
    await db.execute("UPDATE users SET banned = 1, banned_until = NULL WHERE id = 'g1'")
    await db.commit()
    ticket_id = await _ticket(api)
    await _fail(api, db, monkeypatch, ticket_id, "agent", "TARGET_BANNED")
    # Un bloqueo vencido no cuenta
    await db.execute("UPDATE users SET banned_until = '2000-01-01T00:00:00Z' WHERE id = 'g1'")
    await db.commit()
    sio = await _assign(api, db, monkeypatch, ticket_id, "agent")
    assert _results(sio)[0]["ok"] is True


async def test_ticket_owner_cannot_be_the_assignee(api, db, monkeypatch):
    as_user(api, "a2", "admin")
    ticket_id = (await create(api)).json()["ticket"]["id"]
    await _fail(api, db, monkeypatch, ticket_id, "chief", "IS_TICKET_OWNER")
    # Pasa antes que TICKET_FINAL
    await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})
    await _fail(api, db, monkeypatch, ticket_id, "chief", "IS_TICKET_OWNER")


async def test_final_ticket_is_rejected(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    as_user(api, "a1", "admin")
    for status in ("resolved", "closed", "refund"):
        await api.patch(f"/tickets/{ticket_id}", json={"status": status})
        await _fail(api, db, monkeypatch, ticket_id, "agent", "TICKET_FINAL")
    assert await _agent_id(db, ticket_id) is None
    # Tras reabrirlo con /changestatus ya se puede
    await api.patch(f"/tickets/{ticket_id}", json={"status": "open"})
    sio = await _assign(api, db, monkeypatch, ticket_id, "agent")
    assert _results(sio)[0]["ok"] is True


async def test_already_assigned_makes_no_change_and_no_event(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    await _assign(api, db, monkeypatch, ticket_id, "agent")
    async with db.execute("SELECT updated_at FROM tickets WHERE id = ?", (ticket_id,)) as cur:
        before = (await cur.fetchone())[0]
    await _fail(api, db, monkeypatch, ticket_id, "agent", "ALREADY_ASSIGNED")
    async with db.execute("SELECT updated_at FROM tickets WHERE id = ?", (ticket_id,)) as cur:
        assert (await cur.fetchone())[0] == before


async def test_not_found_ticket(api, db, monkeypatch):
    sio = await _command(api, db, monkeypatch, "a1", "admin", "ticket:no-existe", "/assign agent")
    assert _results(sio) == [{"command": "assign", "ok": False, "code": "TICKET_NOT_FOUND"}]


async def test_outside_support_chats_is_rejected(api, db, monkeypatch):
    for room in ("general", "direct:a1:g1"):
        sio = await _command(api, db, monkeypatch, "a1", "admin", room, "/assign agent")
        assert _results(sio) == [{"command": "assign", "ok": False, "code": "NOT_A_SUPPORT_CHAT"}]
        assert "message:new" not in [e for e, _d, _k in sio.emitted]


async def test_actor_demoted_after_connecting_is_forbidden(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    await db.execute("UPDATE users SET role = 'client' WHERE id = 'a1'")
    await db.commit()
    # El socket sigue diciendo admin: la base manda
    sio = await _assign(api, db, monkeypatch, ticket_id, "agent")
    assert _results(sio) == [{"command": "assign", "ok": False, "code": "FORBIDDEN"}]
    assert await _agent_id(db, ticket_id) is None


async def test_deactivated_actor_is_forbidden(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    await db.execute("UPDATE users SET is_active = 0 WHERE id = 'a1'")
    await db.commit()
    sio = await _assign(api, db, monkeypatch, ticket_id, "agent")
    assert _results(sio)[0]["code"] == "FORBIDDEN"


async def test_validation_order_first_failure_wins(api, db, monkeypatch):
    # Cliente en un ticket final y ya sin argumento valido: INVALID_ARGS gana sobre los de destino
    ticket_id = await _ticket(api)
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})
    await _fail(api, db, monkeypatch, ticket_id, None, "INVALID_ARGS")
    # NOT_STAFF gana sobre TICKET_FINAL
    await _fail(api, db, monkeypatch, ticket_id, "bob", "NOT_STAFF")
    # Dueno (cliente): NOT_STAFF gana sobre IS_TICKET_OWNER
    await _fail(api, db, monkeypatch, ticket_id, "ana", "NOT_STAFF")


async def test_non_admin_sends_it_as_plain_text(api, db, monkeypatch):
    ticket_id = await _ticket(api)
    sio = await _command(api, db, monkeypatch, "g1", "agent", "ticket:" + ticket_id, "/assign agent")
    assert _results(sio) == []
    assert await _agent_id(db, ticket_id) is None
    assert "message:new" in [e for e, _d, _k in sio.emitted]


# ---------------------------------------------------------------------------
# GET /tickets/assignees
# ---------------------------------------------------------------------------

async def test_assignees_admin_gets_sorted_active_staff_only(api, db):
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('g2','p1','Zed','z@x.com','agent')")
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('g3','p1','amy','am@x.com','agent')")
    await db.execute("INSERT INTO users (id, project_id, username, email, role, is_active) VALUES ('g4','p1','off','o@x.com','agent',0)")
    await db.execute("INSERT INTO users (id, project_id, username, email, role, banned) VALUES ('g5','p1','bad','b@x.com','agent',1)")
    await db.execute(
        "INSERT INTO users (id, project_id, username, email, role, banned, banned_until)"
        " VALUES ('g6','p1','expired','e@x.com','agent',1,'2000-01-01T00:00:00Z')"
    )
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('x1','other','alien','al@o.com','agent')")
    await db.commit()
    as_user(api, "a1", "admin")
    resp = await api.get("/tickets/assignees")
    assert resp.status_code == 200
    body = resp.json()
    assert list(body.keys()) == ["assignees"]
    assert [(a["username"], a["role"]) for a in body["assignees"]] == [
        ("boss", "admin"), ("chief", "admin"), ("agent", "agent"), ("amy", "agent"), ("expired", "agent"), ("Zed", "agent"),
    ]
    assert all(set(a.keys()) == {"id", "username", "role"} for a in body["assignees"])


async def test_assignees_forbidden_for_agent_and_client(api):
    for user_id, role in (("g1", "agent"), ("c1", "client")):
        as_user(api, user_id, role)
        resp = await api.get("/tickets/assignees")
        assert resp.status_code == 403
        assert resp.json() == {"error": {"code": "FORBIDDEN"}}


async def test_assignees_route_does_not_shadow_ticket_lookup(api):
    ticket_id = await _ticket(api)
    as_user(api, "a1", "admin")
    assert (await api.get(f"/tickets/{ticket_id}")).status_code == 200


async def test_patch_agent_assignment_still_works(api, db):
    ticket_id = await _ticket(api)
    as_user(api, "a1", "admin")
    resp = await api.patch(f"/tickets/{ticket_id}", json={"agent_id": "g1", "status": "processing"})
    assert resp.status_code == 200
    assert resp.json()["ticket"]["agent_id"] == "g1"
    assert resp.json()["ticket"]["status"] == "processing"


# ---------------------------------------------------------------------------
# Casos pendientes del review de b14
# ---------------------------------------------------------------------------

async def test_real_ticket_of_another_project_is_not_found(api, db, monkeypatch):
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('x1','other','alien','al@o.com','client')")
    await db.execute("INSERT INTO tickets (id, project_id, title, status, client_id) VALUES ('tx','other','T','open','x1')")
    await db.commit()
    sio = await _command(api, db, monkeypatch, "a1", "admin", "ticket:tx", "/assign agent")
    assert _results(sio) == [{"command": "assign", "ok": False, "code": "TICKET_NOT_FOUND"}]
    assert await _agent_id(db, "tx") is None
    assert "ticket:updated" not in [e for e, _d, _k in sio.emitted]


async def test_banned_target_precedes_owner_and_final(api, db, monkeypatch):
    # El agente g1 es dueno de un ticket ya cerrado y tiene un bloqueo vigente: gana TARGET_BANNED
    as_user(api, "g1", "agent")
    ticket_id = (await create(api)).json()["ticket"]["id"]
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})
    await db.execute("UPDATE users SET banned = 1, banned_until = NULL WHERE id = 'g1'")
    await db.commit()
    await _fail(api, db, monkeypatch, ticket_id, "agent", "TARGET_BANNED")
    # Sin el bloqueo, el siguiente en el orden es IS_TICKET_OWNER, y luego TICKET_FINAL
    await db.execute("UPDATE users SET banned = 0 WHERE id = 'g1'")
    await db.commit()
    await _fail(api, db, monkeypatch, ticket_id, "agent", "IS_TICKET_OWNER")
    await _fail(api, db, monkeypatch, ticket_id, "chief", "TICKET_FINAL")
