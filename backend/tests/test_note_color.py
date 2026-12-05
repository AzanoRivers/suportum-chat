"""
b29: color de notas (`#RRGGBB`). Bases temporales via el mundo de pruebas de intake.
"""
import pytest

from app.core import rate_limit
from intake_world import bearer, world  # noqa: F401  (fixture)

URL = "/api/v1/notes"
INVALID = {"error": {"code": "NOTE_COLOR_INVALID"}}


@pytest.fixture(autouse=True)
def _clean():
    rate_limit._buckets.clear()
    yield
    rate_limit._buckets.clear()


def H(world, user="client_ana"):
    return bearer(world.users[user])


async def _create(world, user="client_ana", **payload):
    payload.setdefault("title", "Nota")
    return await world.ac.post(URL, json=payload, headers=H(world, user))


async def _list(world, user="client_ana"):
    return (await world.ac.get(URL, headers=H(world, user))).json()["notes"]


async def test_migration_adds_a_nullable_color_column(world):
    cols = {r["name"]: r for r in await world.sql("SELECT name, \"notnull\" AS nn FROM pragma_table_info('notes')")}
    assert "color" in cols and cols["color"]["nn"] == 0


async def test_create_with_a_valid_color_and_exact_shape(world):
    resp = await _create(world, color="#FF8800")
    assert resp.status_code == 201, resp.text
    note = resp.json()["note"]
    assert set(note) == {"id", "title", "body", "color", "position", "created_at", "updated_at"}
    assert note["color"] == "#ff8800"  # normalizado a minusculas
    assert (await _list(world))[0]["color"] == "#ff8800"


@pytest.mark.parametrize("color", ["#abcdef", "#ABCDEF", "#012345", "#aBc123"])
async def test_valid_hex_values(world, color):
    resp = await _create(world, color=color)
    assert resp.status_code == 201 and resp.json()["note"]["color"] == color.lower()


async def test_create_without_color_or_with_null_is_colorless(world):
    for payload in ({}, {"color": None}):
        resp = await _create(world, **payload)
        assert resp.status_code == 201 and resp.json()["note"]["color"] is None


@pytest.mark.parametrize("color", [
    "red", "#fff", "javascript:alert(1)", "#12345678", "#1234567", "#12345", "rgb(1,2,3)", "ff8800", "#gggggg", "#ff880",
    "url(x)", "#ff8800;", " #ff8800", "#ff8800 ", "#ff8800\n", "", 5, True, ["#ff8800"], {"c": 1}, "var(--x)", "expression(1)",
])
async def test_invalid_colors_are_422_on_create_and_leave_nothing(world, color):
    resp = await _create(world, color=color)
    assert resp.status_code == 422 and resp.json() == INVALID
    assert await _list(world) == []


async def test_edit_change_and_remove_the_color(world):
    note = (await _create(world, color="#112233")).json()["note"]
    url = URL + "/" + note["id"]
    changed = await world.ac.patch(url, json={"color": "#AABBCC"}, headers=H(world))
    assert changed.status_code == 200 and changed.json()["note"]["color"] == "#aabbcc"
    assert changed.json()["note"]["title"] == "Nota"
    # editar otra cosa no toca el color
    other = await world.ac.patch(url, json={"title": "Otro"}, headers=H(world))
    assert other.json()["note"]["color"] == "#aabbcc" and other.json()["note"]["title"] == "Otro"
    # null lo quita
    removed = await world.ac.patch(url, json={"color": None}, headers=H(world))
    assert removed.status_code == 200 and removed.json()["note"]["color"] is None
    assert (await _list(world))[0]["color"] is None
    # y title y color juntos
    both = await world.ac.patch(url, json={"title": "Dos", "color": "#000000"}, headers=H(world))
    assert both.json()["note"]["title"] == "Dos" and both.json()["note"]["color"] == "#000000"


@pytest.mark.parametrize("color", ["red", "#fff", "javascript:", "#12345678", "", 5])
async def test_invalid_color_on_edit_is_422_and_keeps_the_note(world, color):
    note = (await _create(world, color="#112233")).json()["note"]
    resp = await world.ac.patch(URL + "/" + note["id"], json={"color": color}, headers=H(world))
    assert resp.status_code == 422 and resp.json() == INVALID
    assert (await _list(world))[0]["color"] == "#112233"


async def test_old_notes_come_back_with_null_color(world):
    await world.exec(
        "INSERT INTO notes (id, project_id, user_id, title, body, position, created_at, updated_at)"
        " VALUES ('old', 'proj-a', 'client_ana', 'Vieja', '', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
    )
    notes = await _list(world)
    assert notes[0]["id"] == "old" and notes[0]["color"] is None


async def test_color_does_not_change_reorder_or_the_cap(world):
    ids = [(await _create(world, title="n%d" % i, color="#00000%d" % i)).json()["note"]["id"] for i in range(3)]
    resp = await world.ac.put(URL + "/order", json={"ids": list(reversed(ids))}, headers=H(world))
    assert resp.status_code == 200
    assert [n["color"] for n in resp.json()["notes"]] == ["#000002", "#000001", "#000000"]
    # el tope de 200 sigue igual
    await world.exec("DELETE FROM notes")
    for i in range(200):
        await world.exec(
            "INSERT INTO notes (id, project_id, user_id, title, body, position, created_at, updated_at)"
            " VALUES (?, 'proj-a', 'client_ana', 't', '', ?, 'x', 'x')", ("n%d" % i, i)
        )
    full = await _create(world, color="#ffffff")
    assert full.status_code == 409 and full.json() == {"error": {"code": "NOTES_LIMIT"}}


async def test_per_user_and_per_project_isolation_is_intact(world):
    mine = (await _create(world, color="#123456")).json()["note"]
    assert await _list(world, "client_otro") == []
    assert await _list(world, "client_b") == []
    other = await world.ac.patch(URL + "/" + mine["id"], json={"color": "#654321"}, headers=H(world, "client_otro"))
    assert other.status_code == 404
    foreign = await world.ac.patch(URL + "/" + mine["id"], json={"color": "#654321"}, headers=H(world, "client_b"))
    assert foreign.status_code == 404
    assert (await _list(world))[0]["color"] == "#123456"
