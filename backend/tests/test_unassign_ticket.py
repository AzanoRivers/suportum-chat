"""
Tests de DELETE /tickets/{id}/agent (b16): desasignar un ticket.

Reutiliza las fixtures y ayudantes de test_support_chats.py (base en memoria, cliente HTTP y FakeSio).
"""
from app.core.tickets import unassign_ticket
from test_support_chats import (  # noqa: F401  (las fixtures se importan por nombre)
    FakeSio,
    PROJECT,
    api,
    as_user,
    create,
    db,
)


async def _ticket(api, owner=("c1", "client")) -> str:
    as_user(api, *owner)
    return (await create(api)).json()["ticket"]["id"]


async def _assign_to(api, ticket_id, agent_id, status=None):
    as_user(api, "a1", "admin")
    body = {"agent_id": agent_id}
    if status is not None:
        body["status"] = status
    resp = await api.patch(f"/tickets/{ticket_id}", json=body)
    assert resp.status_code == 200, resp.text


async def _row(db, ticket_id):
    async with db.execute("SELECT agent_id, status, updated_at FROM tickets WHERE id = ?", (ticket_id,)) as cur:
        return tuple(await cur.fetchone())


async def _count_messages(db, ticket_id):
    async with db.execute("SELECT COUNT(*) FROM messages WHERE room_id = ?", ("ticket:" + ticket_id,)) as cur:
        return (await cur.fetchone())[0]


def _updated(api):
    return [(d, k) for e, d, k in api.sio.emitted if e == "ticket:updated"]


async def _add_agent(db, user_id="g2", username="agent2"):
    await db.execute(
        "INSERT INTO users (id, project_id, username, email, role) VALUES (?, 'p1', ?, ?, 'agent')",
        (user_id, username, username + "@x.com"),
    )
    await db.commit()


# ---------------------------------------------------------------------------
# Exito
# ---------------------------------------------------------------------------

async def test_admin_unassigns_anyone(api, db):
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1", status="processing")
    before_messages = await _count_messages(db, ticket_id)
    api.sio.emitted.clear()

    as_user(api, "a2", "admin")
    resp = await api.delete(f"/tickets/{ticket_id}/agent")
    assert resp.status_code == 200, resp.text
    ticket = resp.json()["ticket"]
    assert list(resp.json().keys()) == ["ticket"]
    assert ticket["agent_id"] is None and ticket["agent_name"] is None
    assert ticket["status"] == "processing"

    agent_id, status, _ = await _row(db, ticket_id)
    assert agent_id is None and status == "processing"
    # Un solo ticket:updated por sala (ticket, dueno y tablero), sin mensajes nuevos
    updated = _updated(api)
    assert len(updated) == 3
    assert {k["room"] for _d, k in updated} == {"ticket:" + ticket_id, "user:c1", "orders:board"}
    assert all(d["ticket"]["agent_id"] is None for d, _k in updated)
    assert "message:new" not in [e for e, _d, _k in api.sio.emitted]
    assert await _count_messages(db, ticket_id) == before_messages


async def test_updated_at_is_refreshed(api, db):
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    await db.execute("UPDATE tickets SET updated_at = '2000-01-01T00:00:00Z' WHERE id = ?", (ticket_id,))
    await db.commit()
    as_user(api, "a1", "admin")
    resp = await api.delete(f"/tickets/{ticket_id}/agent")
    assert resp.status_code == 200
    assert resp.json()["ticket"]["updated_at"] != "2000-01-01T00:00:00Z"


async def test_agent_unassigns_themselves(api, db):
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    as_user(api, "g1", "agent")
    resp = await api.delete(f"/tickets/{ticket_id}/agent")
    assert resp.status_code == 200
    assert resp.json()["ticket"]["agent_id"] is None
    assert (await _row(db, ticket_id))[0] is None


async def test_admin_assigned_can_unassign_themselves(api, db):
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "a1")
    as_user(api, "a1", "admin")
    assert (await api.delete(f"/tickets/{ticket_id}/agent")).status_code == 200


async def test_assign_again_after_unassign_works(api, db):
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    as_user(api, "g1", "agent")
    assert (await api.delete(f"/tickets/{ticket_id}/agent")).status_code == 200
    await _assign_to(api, ticket_id, "a2")
    assert (await _row(db, ticket_id))[0] == "a2"


async def test_patch_still_cannot_unassign(api, db):
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    as_user(api, "a1", "admin")
    assert (await api.patch(f"/tickets/{ticket_id}", json={"agent_id": None})).status_code == 400
    assert (await api.patch(f"/tickets/{ticket_id}", json={"status": "open"})).status_code == 200
    assert (await _row(db, ticket_id))[0] == "g1"


# ---------------------------------------------------------------------------
# Errores, en el orden de la spec
# ---------------------------------------------------------------------------

def _is_error(resp, status, code):
    assert resp.status_code == status, resp.text
    assert resp.json() == {"error": {"code": code}}


async def _no_change(api, db, ticket_id, before):
    assert await _row(db, ticket_id) == before
    assert _updated(api) == []


async def test_client_is_forbidden_even_as_owner(api, db):
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    before = await _row(db, ticket_id)
    api.sio.emitted.clear()
    as_user(api, "c1", "client")
    _is_error(await api.delete(f"/tickets/{ticket_id}/agent"), 403, "FORBIDDEN")
    # Un cliente ajeno tambien: FORBIDDEN gana sobre NOT_FOUND
    as_user(api, "c2", "client")
    _is_error(await api.delete(f"/tickets/{ticket_id}/agent"), 403, "FORBIDDEN")
    await _no_change(api, db, ticket_id, before)


async def test_missing_ticket_is_not_found(api):
    as_user(api, "a1", "admin")
    _is_error(await api.delete("/tickets/no-existe/agent"), 404, "NOT_FOUND")
    as_user(api, "g1", "agent")
    _is_error(await api.delete("/tickets/no-existe/agent"), 404, "NOT_FOUND")


async def test_ticket_of_another_project_is_not_found(api, db):
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('x1','other','alien','al@o.com','client')")
    await db.execute("INSERT INTO users (id, project_id, username, email, role) VALUES ('x2','other','alienag','ag@o.com','agent')")
    await db.execute(
        "INSERT INTO tickets (id, project_id, title, status, client_id, agent_id) VALUES ('tx','other','T','open','x1','x2')"
    )
    await db.commit()
    as_user(api, "a1", "admin")
    _is_error(await api.delete("/tickets/tx/agent"), 404, "NOT_FOUND")
    async with db.execute("SELECT agent_id FROM tickets WHERE id = 'tx'") as cur:
        assert (await cur.fetchone())[0] == "x2"
    assert _updated(api) == []


async def test_agent_cannot_see_ticket_of_another_agent_so_it_is_not_found(api, db):
    await _add_agent(db)
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    before = await _row(db, ticket_id)
    api.sio.emitted.clear()
    as_user(api, "g2", "agent")
    _is_error(await api.delete(f"/tickets/{ticket_id}/agent"), 404, "NOT_FOUND")
    await _no_change(api, db, ticket_id, before)


async def test_agent_owner_of_a_ticket_assigned_to_another_is_forbidden(api, db):
    # Caso real de FORBIDDEN para un agente: el ticket le es visible por ser su dueno, pero el asignado es otro
    await _add_agent(db)
    ticket_id = await _ticket(api, owner=("g1", "agent"))
    await _assign_to(api, ticket_id, "g2")
    before = await _row(db, ticket_id)
    api.sio.emitted.clear()
    as_user(api, "g1", "agent")
    _is_error(await api.delete(f"/tickets/{ticket_id}/agent"), 403, "FORBIDDEN")
    await _no_change(api, db, ticket_id, before)


async def test_unassigned_ticket_is_not_assigned(api, db):
    ticket_id = await _ticket(api)
    before = await _row(db, ticket_id)
    api.sio.emitted.clear()
    for user_id, role in (("a1", "admin"), ("g1", "agent")):
        as_user(api, user_id, role)
        _is_error(await api.delete(f"/tickets/{ticket_id}/agent"), 409, "NOT_ASSIGNED")
    await _no_change(api, db, ticket_id, before)


async def test_not_assigned_precedes_forbidden_and_final(api, db):
    # Agente dueno de un ticket final y sin asignar: NOT_ASSIGNED gana
    ticket_id = await _ticket(api, owner=("g1", "agent"))
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "closed"})
    as_user(api, "g1", "agent")
    _is_error(await api.delete(f"/tickets/{ticket_id}/agent"), 409, "NOT_ASSIGNED")


async def test_forbidden_precedes_ticket_final(api, db):
    await _add_agent(db)
    ticket_id = await _ticket(api, owner=("g1", "agent"))
    await _assign_to(api, ticket_id, "g2", status="closed")
    as_user(api, "g1", "agent")
    _is_error(await api.delete(f"/tickets/{ticket_id}/agent"), 403, "FORBIDDEN")


async def test_final_tickets_are_rejected(api, db):
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    for status in ("resolved", "closed", "refund"):
        # b17: PATCH ya no reasigna sobre un ticket asignado o final: se cambia solo el estado
        as_user(api, "a1", "admin")
        assert (await api.patch(f"/tickets/{ticket_id}", json={"status": status})).status_code == 200
        before = await _row(db, ticket_id)
        api.sio.emitted.clear()
        for user_id, role in (("a1", "admin"), ("g1", "agent")):
            as_user(api, user_id, role)
            _is_error(await api.delete(f"/tickets/{ticket_id}/agent"), 409, "TICKET_FINAL")
        await _no_change(api, db, ticket_id, before)
    # Tras reabrirlo ya se puede
    as_user(api, "a1", "admin")
    await api.patch(f"/tickets/{ticket_id}", json={"status": "open"})
    assert (await api.delete(f"/tickets/{ticket_id}/agent")).status_code == 200


async def test_banned_agent_is_stopped_by_the_common_guard_not_here(api, db):
    # La guarda de REST (get_scoped_project) corta el bloqueo antes de llegar al endpoint. Aqui solo se
    # documenta que la funcion de core no repite esa regla: un agente con bloqueo que llegara hasta ella actua.
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    await db.execute("UPDATE users SET banned = 1, banned_until = NULL WHERE id = 'g1'")
    await db.commit()
    outcome = await unassign_ticket(db, PROJECT, ticket_id, "g1", "agent")
    assert outcome.ok is True and outcome.ticket["agent_id"] is None


# ---------------------------------------------------------------------------
# Funcion de core (reutilizable por comandos y maquina de estados)
# ---------------------------------------------------------------------------

async def test_core_returns_codes_without_raising(api, db):
    ticket_id = await _ticket(api)
    assert (await unassign_ticket(db, PROJECT, ticket_id, "a1", "admin")).code == "NOT_ASSIGNED"
    assert (await unassign_ticket(db, PROJECT, "nope", "a1", "admin")).code == "NOT_FOUND"
    assert (await unassign_ticket(db, "other", ticket_id, "a1", "admin")).code == "NOT_FOUND"
    assert (await unassign_ticket(db, PROJECT, ticket_id, "c1", "client")).code == "FORBIDDEN"


# ---------------------------------------------------------------------------
# Guarda contra la carrera validar/UPDATE y DELETE /tickets/{id}
# ---------------------------------------------------------------------------

async def test_guarded_update_with_other_expected_agent_affects_zero_rows(api, db):
    from app.core.tickets import update_ticket_fields
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    before = await _row(db, ticket_id)
    api.sio.emitted.clear()
    result = await update_ticket_fields(db, PROJECT, ticket_id, clear_agent=True, expected_agent_id="g2")
    assert result is None
    assert await _row(db, ticket_id) == before
    assert _updated(api) == []


async def test_unassign_race_agent_changed_between_validation_and_update(api, db, monkeypatch):
    import app.core.tickets as core
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    await _add_agent(db)
    real_fetch = core.fetch_ticket
    calls = {"n": 0}

    async def racing_fetch(db_, project_id, tid):
        ticket = await real_fetch(db_, project_id, tid)
        calls["n"] += 1
        if calls["n"] == 1:  # justo despues de validar, otro cambia el agente
            await db_.execute("UPDATE tickets SET agent_id = 'g2' WHERE id = ?", (tid,))
            await db_.commit()
        return ticket

    monkeypatch.setattr(core, "fetch_ticket", racing_fetch)
    api.sio.emitted.clear()
    outcome = await unassign_ticket(db, PROJECT, ticket_id, "a1", "admin")
    assert outcome.ok is False and outcome.code == "TICKET_CHANGED" and outcome.ticket is None
    assert (await _row(db, ticket_id))[0] == "g2"
    assert _updated(api) == []


async def test_unassign_race_agent_already_cleared_is_not_assigned(api, db, monkeypatch):
    import app.core.tickets as core
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    real_fetch = core.fetch_ticket
    calls = {"n": 0}

    async def racing_fetch(db_, project_id, tid):
        ticket = await real_fetch(db_, project_id, tid)
        calls["n"] += 1
        if calls["n"] == 1:
            await db_.execute("UPDATE tickets SET agent_id = NULL WHERE id = ?", (tid,))
            await db_.commit()
        return ticket

    monkeypatch.setattr(core, "fetch_ticket", racing_fetch)
    api.sio.emitted.clear()
    outcome = await unassign_ticket(db, PROJECT, ticket_id, "a1", "admin")
    assert outcome.ok is False and outcome.code == "NOT_ASSIGNED"
    assert _updated(api) == []


async def test_delete_ticket_still_works_after_b16(api, db):
    ticket_id = await _ticket(api)
    await _assign_to(api, ticket_id, "g1")
    as_user(api, "c1", "client")
    assert (await api.delete(f"/tickets/{ticket_id}")).status_code == 403
    as_user(api, "a1", "admin")
    assert (await api.delete(f"/tickets/{ticket_id}")).status_code == 204
    assert await _count_tickets(db, ticket_id) == 0
    assert (await api.delete(f"/tickets/{ticket_id}")).status_code == 404


async def _count_tickets(db, ticket_id):
    async with db.execute("SELECT COUNT(*) FROM tickets WHERE id = ?", (ticket_id,)) as cur:
        return (await cur.fetchone())[0]
