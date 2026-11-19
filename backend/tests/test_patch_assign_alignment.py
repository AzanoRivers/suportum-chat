"""
Tests de b17: PATCH /tickets/{id} con agent_id aplica las mismas reglas que /assign.

Reutiliza las fixtures de test_support_chats.py (base en memoria, cliente HTTP y FakeSio).
"""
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


async def _row(db, ticket_id):
    async with db.execute("SELECT agent_id, status FROM tickets WHERE id = ?", (ticket_id,)) as cur:
        return tuple(await cur.fetchone())


async def _patch(api, ticket_id, body, user=("a1", "admin")):
    as_user(api, *user)
    return await api.patch(f"/tickets/{ticket_id}", json=body)


def _code(resp) -> str:
    return resp.json()["error"]["code"]


async def _ban(db, user_id):
    await db.execute("UPDATE users SET banned = 1 WHERE id = ?", (user_id,))
    await db.commit()


async def test_final_ticket_rejects_assign(api, db):
    ticket_id = await _ticket(api)
    assert (await _patch(api, ticket_id, {"status": "closed"})).status_code == 200
    resp = await _patch(api, ticket_id, {"agent_id": "g1"})
    assert resp.status_code == 409 and _code(resp) == "TICKET_FINAL"
    assert (await _row(db, ticket_id))[0] is None


async def test_banned_target_is_rejected(api, db):
    await _ban(db, "g1")
    ticket_id = await _ticket(api)
    resp = await _patch(api, ticket_id, {"agent_id": "g1"})
    assert resp.status_code == 403 and _code(resp) == "TARGET_BANNED"
    assert (await _row(db, ticket_id))[0] is None


async def test_owner_cannot_be_assigned_even_if_staff(api, db):
    ticket_id = await _ticket(api, owner=("g1", "agent"))
    resp = await _patch(api, ticket_id, {"agent_id": "g1"}, user=("g1", "agent"))
    assert resp.status_code == 409 and _code(resp) == "IS_TICKET_OWNER"
    resp = await _patch(api, ticket_id, {"agent_id": "g1"})
    assert resp.status_code == 409 and _code(resp) == "IS_TICKET_OWNER"
    assert (await _row(db, ticket_id))[0] is None


async def test_assigning_the_current_agent_again_is_rejected(api, db):
    ticket_id = await _ticket(api)
    assert (await _patch(api, ticket_id, {"agent_id": "g1"})).status_code == 200
    resp = await _patch(api, ticket_id, {"agent_id": "g1"})
    assert resp.status_code == 409 and _code(resp) == "ALREADY_ASSIGNED"
    resp = await _patch(api, ticket_id, {"agent_id": "g1"}, user=("g1", "agent"))
    assert resp.status_code == 409 and _code(resp) == "ALREADY_ASSIGNED"


async def test_admin_can_still_reassign_to_a_different_agent(api, db):
    ticket_id = await _ticket(api)
    assert (await _patch(api, ticket_id, {"agent_id": "g1"})).status_code == 200
    assert (await _patch(api, ticket_id, {"agent_id": "a2"})).status_code == 200
    assert (await _row(db, ticket_id))[0] == "a2"


async def test_previous_rules_keep_their_codes_and_come_first(api, db):
    ticket_id = await _ticket(api)
    await _patch(api, ticket_id, {"status": "closed"})
    resp = await _patch(api, ticket_id, {"agent_id": "a2"}, user=("g1", "agent"))
    assert resp.status_code == 403 and _code(resp) == "FORBIDDEN"
    resp = await _patch(api, ticket_id, {"agent_id": "ghost"})
    assert resp.status_code == 404 and _code(resp) == "USER_NOT_FOUND"
    resp = await _patch(api, ticket_id, {"agent_id": "g1"}, user=("c1", "client"))
    assert resp.status_code == 403 and _code(resp) == "FORBIDDEN"


async def test_banned_and_owner_win_over_final(api, db):
    await _ban(db, "g1")
    ticket_id = await _ticket(api)
    await _patch(api, ticket_id, {"status": "resolved"})
    assert _code(await _patch(api, ticket_id, {"agent_id": "g1"})) == "TARGET_BANNED"
    owner_ticket = await _ticket(api, owner=("a2", "admin"))
    await _patch(api, owner_ticket, {"status": "closed"})
    assert _code(await _patch(api, owner_ticket, {"agent_id": "a2"})) == "IS_TICKET_OWNER"


async def test_status_and_agent_together_write_nothing_when_one_fails(api, db):
    await _ban(db, "g1")
    ticket_id = await _ticket(api)
    before = await _row(db, ticket_id)
    resp = await _patch(api, ticket_id, {"status": "processing", "agent_id": "g1"})
    assert _code(resp) == "TARGET_BANNED"
    assert await _row(db, ticket_id) == before
    resp = await _patch(api, ticket_id, {"status": "pending", "agent_id": "a2"})
    assert resp.status_code == 400
    assert await _row(db, ticket_id) == before


async def test_status_and_agent_together_succeed_when_both_valid(api, db):
    ticket_id = await _ticket(api)
    resp = await _patch(api, ticket_id, {"status": "processing", "agent_id": "g1"})
    assert resp.status_code == 200
    assert await _row(db, ticket_id) == ("g1", "processing")


async def test_status_only_patch_is_unchanged_on_final_and_assigned_tickets(api, db):
    ticket_id = await _ticket(api)
    assert (await _patch(api, ticket_id, {"agent_id": "g1"})).status_code == 200
    assert (await _patch(api, ticket_id, {"status": "closed"})).status_code == 200
    assert (await _patch(api, ticket_id, {"status": "open"})).status_code == 200
    assert await _row(db, ticket_id) == ("g1", "open")
