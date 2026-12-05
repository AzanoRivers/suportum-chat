"""
b24: App Notas (notas personales reordenables). Bases temporales via el mundo de pruebas de intake (dos proyectos, usuarios
de cada rol).
"""
import asyncio

import pytest

from app.core import rate_limit
from intake_world import bearer, world  # noqa: F401  (fixture)

URL = "/api/v1/notes"
HTML = "<script>alert(1)</script><b>x</b>"


@pytest.fixture(autouse=True)
def _clean():
    rate_limit._buckets.clear()
    yield
    rate_limit._buckets.clear()


def H(world, user):
    return bearer(world.users[user])


async def _create(world, user="client_ana", title="Nota", body=None):
    payload = {"title": title}
    if body is not None:
        payload["body"] = body
    return await world.ac.post(URL, json=payload, headers=H(world, user))


async def _list(world, user="client_ana"):
    resp = await world.ac.get(URL, headers=H(world, user))
    assert resp.status_code == 200, resp.text
    return resp.json()["notes"]


async def test_crud_and_exact_shape(world):
    created = await _create(world, title="  Primera  ", body="hola")
    assert created.status_code == 201, created.text
    note = created.json()["note"]
    assert set(note) == {"id", "title", "body", "color", "position", "created_at", "updated_at"}
    assert note["title"] == "Primera" and note["body"] == "hola" and note["position"] == 0

    patched = await world.ac.patch(URL + "/" + note["id"], json={"body": "nuevo"}, headers=H(world, "client_ana"))
    assert patched.status_code == 200
    assert patched.json()["note"]["body"] == "nuevo" and patched.json()["note"]["title"] == "Primera"
    patched = await world.ac.patch(URL + "/" + note["id"], json={"title": "T2"}, headers=H(world, "client_ana"))
    assert patched.json()["note"]["title"] == "T2" and patched.json()["note"]["body"] == "nuevo"

    assert [n["id"] for n in await _list(world)] == [note["id"]]
    deleted = await world.ac.delete(URL + "/" + note["id"], headers=H(world, "client_ana"))
    assert deleted.status_code == 204 and deleted.content == b""
    assert await _list(world) == []
    again = await world.ac.delete(URL + "/" + note["id"], headers=H(world, "client_ana"))
    assert again.status_code == 404 and again.json() == {"error": {"code": "NOT_FOUND"}}


async def test_new_notes_go_to_the_end_and_every_role_can_use_notes(world):
    for user in ("admin_a", "agent_a", "client_ana"):
        for i in range(3):
            assert (await _create(world, user=user, title="n%d" % i)).status_code == 201
        notes = await _list(world, user)
        assert [n["title"] for n in notes] == ["n0", "n1", "n2"]
        assert [n["position"] for n in notes] == [0, 1, 2]


async def test_new_note_after_delete_still_goes_last(world):
    ids = [(await _create(world, title="n%d" % i)).json()["note"]["id"] for i in range(3)]
    await world.ac.delete(URL + "/" + ids[0], headers=H(world, "client_ana"))
    await _create(world, title="last")
    assert [n["title"] for n in await _list(world)] == ["n1", "n2", "last"]


async def test_requires_token(world):
    assert (await world.ac.get(URL)).status_code == 401
    assert (await world.ac.post(URL, json={"title": "x"})).status_code == 401
    assert (await world.ac.put(URL + "/order", json={"ids": []})).status_code == 401


async def test_valid_reorder(world):
    ids = [(await _create(world, title="n%d" % i)).json()["note"]["id"] for i in range(4)]
    new_order = [ids[3], ids[1], ids[0], ids[2]]
    resp = await world.ac.put(URL + "/order", json={"ids": new_order}, headers=H(world, "client_ana"))
    assert resp.status_code == 200
    notes = resp.json()["notes"]
    assert [n["id"] for n in notes] == new_order and [n["position"] for n in notes] == [0, 1, 2, 3]
    assert [n["id"] for n in await _list(world)] == new_order
    # Una nota nueva entra al final tras reordenar
    last = (await _create(world, title="z")).json()["note"]
    assert last["position"] == 4
    empty = await world.ac.put(URL + "/order", json={"ids": []}, headers=H(world, "agent_a"))
    assert empty.status_code == 200 and empty.json() == {"notes": []}


async def test_invalid_reorders_are_400_and_change_nothing(world):
    ids = [(await _create(world, title="n%d" % i)).json()["note"]["id"] for i in range(3)]
    other = (await _create(world, user="client_otro", title="ajena")).json()["note"]["id"]
    bad = [
        ids[:2],                         # falta uno
        ids + ["no-existe"],             # sobra uno
        [ids[0], ids[0], ids[1]],        # repetido
        ids[:2] + [other],               # ajeno en lugar de propio
        ids + [other],                   # ajeno de mas
        [],                              # vacio con notas
    ]
    for ids_sent in bad:
        resp = await world.ac.put(URL + "/order", json={"ids": ids_sent}, headers=H(world, "client_ana"))
        assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}, ids_sent
    for body in ({"ids": "x"}, {"ids": [1, 2]}, {"ids": ids, "extra": 1}, {}):
        resp = await world.ac.put(URL + "/order", json=body, headers=H(world, "client_ana"))
        assert resp.status_code == 400
    assert [n["id"] for n in await _list(world)] == ids
    assert len(await _list(world, "client_otro")) == 1


async def test_idor_other_account_same_project_and_other_project(world):
    mine = (await _create(world, title="privada", body="secreto")).json()["note"]["id"]
    for user in ("client_otro", "admin_a", "agent_a", "client_b", "admin_b"):
        h = H(world, user)
        assert (await world.ac.patch(URL + "/" + mine, json={"title": "hack"}, headers=h)).status_code == 404
        assert (await world.ac.delete(URL + "/" + mine, headers=h)).status_code == 404
        assert (await _list(world, user)) == []
        resp = await world.ac.put(URL + "/order", json={"ids": [mine]}, headers=h)
        assert resp.status_code == 400
    notes = await _list(world)
    assert len(notes) == 1 and notes[0]["title"] == "privada" and notes[0]["body"] == "secreto"


async def test_admin_does_not_see_other_accounts_notes(world):
    await _create(world, user="client_ana", title="de ana")
    await _create(world, user="agent_a", title="del agente")
    await _create(world, user="admin_a", title="del admin")
    assert [n["title"] for n in await _list(world, "admin_a")] == ["del admin"]
    assert [n["title"] for n in await _list(world, "agent_a")] == ["del agente"]


async def test_forged_token_project_is_rejected(world):
    await _create(world, title="x")
    forged = bearer({"id": "client_ana", "project": "proj-b", "role": "client"})
    assert (await world.ac.get(URL, headers=forged)).status_code == 403


async def test_length_limits(world):
    ok = await _create(world, title="t" * 100, body="b" * 5000)
    assert ok.status_code == 201
    for payload in (
        {"title": ""}, {"title": "   "}, {"title": "t" * 101}, {"title": "x", "body": "b" * 5001},
        {"body": "sin titulo"}, {"title": 5}, {"title": "x", "body": None}, {"title": None},
    ):
        resp = await world.ac.post(URL, json=payload, headers=H(world, "client_ana"))
        assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}, payload
    note_id = ok.json()["note"]["id"]
    for payload in ({}, {"title": ""}, {"title": "t" * 101}, {"body": "b" * 5001}, {"title": None}):
        resp = await world.ac.patch(URL + "/" + note_id, json=payload, headers=H(world, "client_ana"))
        assert resp.status_code == 400, payload
    assert len(await _list(world)) == 1


async def test_extra_fields_are_rejected(world):
    for payload in ({"title": "x", "user_id": "admin_a"}, {"title": "x", "project_id": "proj-b"}, {"title": "x", "position": 5}):
        resp = await world.ac.post(URL, json=payload, headers=H(world, "client_ana"))
        assert resp.status_code == 400
    note_id = (await _create(world)).json()["note"]["id"]
    resp = await world.ac.patch(URL + "/" + note_id, json={"title": "x", "position": 9}, headers=H(world, "client_ana"))
    assert resp.status_code == 400
    assert len(await _list(world)) == 1


async def test_notes_limit_is_per_account_and_returns_409(world):
    for i in range(200):
        await world.exec(
            "INSERT INTO notes (id, project_id, user_id, title, body, position, created_at, updated_at)"
            " VALUES (?, 'proj-a', 'client_ana', 't', '', ?, 'x', 'x')", ("n%d" % i, i),
        )
    full = await _create(world)
    assert full.status_code == 409 and full.json() == {"error": {"code": "NOTES_LIMIT"}}
    assert len(await _list(world)) == 200
    assert (await _create(world, user="client_otro")).status_code == 201
    assert (await _create(world, user="client_b")).status_code == 201


async def test_parallel_creates_never_pass_the_limit_and_positions_are_unique(world):
    for i in range(195):
        await world.exec(
            "INSERT INTO notes (id, project_id, user_id, title, body, position, created_at, updated_at)"
            " VALUES (?, 'proj-a', 'client_ana', 't', '', ?, 'x', 'x')", ("n%d" % i, i),
        )
    results = await asyncio.gather(*[_create(world, title="p%d" % i) for i in range(12)])
    codes = [r.status_code for r in results]
    assert codes.count(201) == 5 and codes.count(409) == 7
    positions = [n["position"] for n in await _list(world)]
    assert len(positions) == 200 and len(set(positions)) == 200


async def test_write_rate_limit_per_user(world):
    ids = []
    for i in range(120):
        resp = await _create(world, title="n")
        if resp.status_code == 201:
            ids.append(resp.json()["note"]["id"])
        elif resp.status_code == 409:
            break
    rate_limit._buckets.clear()
    for _ in range(120):
        resp = await world.ac.patch(URL + "/" + ids[0], json={"body": "x"}, headers=H(world, "client_ana"))
        assert resp.status_code == 200
    blocked = await world.ac.patch(URL + "/" + ids[0], json={"body": "x"}, headers=H(world, "client_ana"))
    assert blocked.status_code == 429 and blocked.json() == {"error": {"code": "RATE_LIMITED"}}
    assert blocked.headers["retry-after"] == "60"
    # Otra cuenta no comparte el limite y las lecturas no cuentan
    assert (await _create(world, user="client_otro")).status_code == 201
    assert (await world.ac.get(URL, headers=H(world, "client_ana"))).status_code == 200


async def test_html_is_stored_as_is(world):
    note = (await _create(world, title=HTML[:50], body=HTML)).json()["note"]
    assert note["body"] == HTML
    assert (await _list(world))[0]["body"] == HTML


async def test_project_isolation_in_the_table(world):
    await _create(world, user="client_ana", title="A")
    await _create(world, user="client_b", title="B")
    rows = await world.sql("SELECT project_id, user_id, title FROM notes ORDER BY title")
    assert [(r["project_id"], r["user_id"]) for r in rows] == [("proj-a", "client_ana"), ("proj-b", "client_b")]


async def test_notes_are_deleted_with_their_user(world):
    await _create(world, title="A")
    await world.exec("PRAGMA foreign_keys = ON")
    await world.exec("DELETE FROM users WHERE id = 'client_ana'")
    assert await world.sql("SELECT id FROM notes") == []
