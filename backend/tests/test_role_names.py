"""
b31: nombres personalizados de los roles. Bases temporales via el mundo de pruebas de intake.
"""
import json
from unittest.mock import AsyncMock

import pytest

import app.api.v1.projects as projects_module
from app.core import rate_limit, role_names, security_events
from app.database import get_db
from intake_world import KEY_A, KEY_B, bearer, world  # noqa: F401  (fixture)

PROJECTS = "/api/v1/projects"
URL = PROJECTS + "/role-names"
NONE = {"client": None, "agent": None, "admin": None}


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    rate_limit._buckets.clear()
    emit = AsyncMock()
    monkeypatch.setattr(projects_module.sio, "emit", emit)
    yield emit
    rate_limit._buckets.clear()


def H(world, user):
    return bearer(world.users[user])


async def _put(world, payload, user="admin_a"):
    return await world.ac.put(URL, json=payload, headers=H(world, user))


async def _get(world, user="admin_a"):
    resp = await world.ac.get(URL, headers=H(world, user))
    assert resp.status_code == 200, resp.text
    return resp.json()["role_names"]


async def _stored(world, project="proj-a"):
    return json.loads((await world.sql("SELECT settings FROM projects WHERE id = ?", (project,)))[0]["settings"])


async def _events(kind):
    db = await get_db()
    return await security_events.list_events(db, kind=kind)


# ---------------------------------------------------------------------------
# Helpers puros
# ---------------------------------------------------------------------------

def test_clean_name_rules():
    assert role_names.clean_name("  Jugador ") == "Jugador"
    assert role_names.clean_name("a" * 24) == "a" * 24
    for bad in ["", "   ", "a" * 25, "a\nb", "a\tb", "a\x00b", "a<b", "a>b", None, 5, ["x"]]:
        assert role_names.clean_name(bad) is None


def test_fold_ignores_case_and_accents():
    assert role_names.fold("  AGENTE ") == role_names.fold("agéntè")
    assert role_names.has_duplicates({"client": "Soporte", "agent": "soporté", "admin": None})
    assert not role_names.has_duplicates({"client": "Uno", "agent": None, "admin": None})
    assert not role_names.has_duplicates({"client": None, "agent": None, "admin": None})


# ---------------------------------------------------------------------------
# GET
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("user", ["admin_a", "agent_a", "client_ana"])
async def test_any_role_reads_the_names(world, user):
    resp = await world.ac.get(URL, headers=H(world, user))
    assert resp.status_code == 200
    assert resp.json() == {"role_names": NONE}
    await world.exec(
        "UPDATE projects SET settings = ? WHERE id = 'proj-a'",
        (json.dumps({"role_names": {"client": "Jugador", "agent": "Booster"}}),),
    )
    resp = await world.ac.get(URL, headers=H(world, user))
    assert resp.json() == {"role_names": {"client": "Jugador", "agent": "Booster", "admin": None}}


async def test_reading_requires_a_session(world):
    assert (await world.ac.get(URL)).status_code == 401


async def test_unreadable_stored_value_counts_as_absent(world):
    await world.exec(
        "UPDATE projects SET settings = ? WHERE id = 'proj-a'",
        (json.dumps({"role_names": {"client": 5, "agent": "  ", "admin": "Jefe", "extra": "x"}}),),
    )
    assert await _get(world) == {"client": None, "agent": None, "admin": "Jefe"}
    await world.exec("UPDATE projects SET settings = ? WHERE id = 'proj-a'", (json.dumps({"role_names": "mal"}),))
    assert await _get(world) == NONE
    await world.exec("UPDATE projects SET settings = ? WHERE id = 'proj-a'", ("no es json",))
    assert await _get(world) == NONE


# ---------------------------------------------------------------------------
# PUT: permisos y datos
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_writes(world, user, _clean):
    assert (await _put(world, {"client": "Jugador"}, user)).status_code == 403
    assert (await world.ac.delete(URL, headers=H(world, user))).status_code == 403
    assert await _get(world) == NONE
    _clean.assert_not_awaited()


async def test_writing_requires_a_session(world):
    assert (await world.ac.put(URL, json={"client": "X"})).status_code == 401
    assert (await world.ac.delete(URL)).status_code == 401


async def test_admin_sets_the_three_names_trimmed_and_the_response_matches_the_get(world):
    resp = await _put(world, {"client": "  Jugador ", "agent": "Booster", "admin": "Jefe"})
    assert resp.status_code == 200
    assert resp.json() == {"role_names": {"client": "Jugador", "agent": "Booster", "admin": "Jefe"}}
    assert await _get(world, "client_ana") == resp.json()["role_names"]
    assert (await _stored(world))["role_names"] == {"client": "Jugador", "agent": "Booster", "admin": "Jefe"}


async def test_it_keeps_the_rest_of_settings(world):
    await world.exec(
        "UPDATE projects SET settings = ? WHERE id = 'proj-a'",
        (json.dumps({"language": "es", "wallet_currency": "EUR"}),),
    )
    await _put(world, {"client": "Jugador"})
    assert await _stored(world) == {"language": "es", "wallet_currency": "EUR", "role_names": {"client": "Jugador"}}
    assert (await world.ac.get(PROJECTS + "/currency", headers=H(world, "client_ana"))).json()["default"] == "EUR"


async def test_absent_is_untouched_and_null_goes_back_to_default(world):
    await _put(world, {"client": "Jugador", "agent": "Booster", "admin": "Jefe"})
    resp = await _put(world, {"agent": "Gestor"})
    assert resp.json()["role_names"] == {"client": "Jugador", "agent": "Gestor", "admin": "Jefe"}
    resp = await _put(world, {"client": None})
    assert resp.json()["role_names"] == {"client": None, "agent": "Gestor", "admin": "Jefe"}
    assert (await _stored(world))["role_names"] == {"agent": "Gestor", "admin": "Jefe"}
    resp = await _put(world, {"agent": None, "admin": None})
    assert resp.json()["role_names"] == NONE
    # sin nombres propios, la clave desaparece de settings
    assert "role_names" not in await _stored(world)


async def test_an_empty_body_changes_nothing(world, _clean):
    await _put(world, {"client": "Jugador"})
    _clean.reset_mock()
    before = await _events(security_events.KIND_ROLE_NAMES_CHANGED)
    resp = await _put(world, {})
    assert resp.status_code == 200 and resp.json()["role_names"] == {"client": "Jugador", "agent": None, "admin": None}
    assert len(await _events(security_events.KIND_ROLE_NAMES_CHANGED)) == len(before)
    _clean.assert_not_awaited()


# ---------------------------------------------------------------------------
# PUT: validaciones
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("value", ["", "   ", "a" * 25, "uno\ndos", "uno\ttres", "a\x00b", "a\x7fb", "<b>", "a>", "<"])
async def test_invalid_names_are_422(world, value, _clean):
    resp = await _put(world, {"client": value})
    assert resp.status_code == 422
    assert resp.json() == {"error": {"code": "ROLE_NAME_INVALID"}}
    assert await _get(world) == NONE
    _clean.assert_not_awaited()


async def test_length_edges_are_accepted(world):
    resp = await _put(world, {"client": "a", "agent": "b" * 24, "admin": "  " + "c" * 24 + "  "})
    assert resp.status_code == 200
    assert resp.json()["role_names"] == {"client": "a", "agent": "b" * 24, "admin": "c" * 24}


async def test_an_invalid_name_never_saves_the_valid_ones_sent_with_it(world):
    resp = await _put(world, {"client": "Valido", "agent": "<mal>"})
    assert resp.status_code == 422
    assert await _get(world) == NONE


@pytest.mark.parametrize(
    "payload",
    [{"client": 5}, {"client": ["x"]}, {"client": {"a": 1}}, {"client": True}, {"agent": 1.5}, {"client": "ok", "extra": "x"}, {"owner": "x"}],
)
async def test_wrong_type_or_unknown_field_is_400(world, payload):
    resp = await _put(world, payload)
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert await _get(world) == NONE


async def test_the_body_must_be_an_object(world):
    resp = await world.ac.put(URL, json=["Jugador"], headers=H(world, "admin_a"))
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}


@pytest.mark.parametrize(
    "payload",
    [
        {"client": "Soporte", "agent": "soporte"},
        {"client": "AGENTE", "agent": "agente"},
        {"client": "Atención", "admin": "ATENCION"},
        {"agent": "Gestór", "admin": "  gestor  "},
        {"client": "Á", "agent": "a", "admin": "Z"},
    ],
)
async def test_duplicates_ignore_case_and_accents(world, payload, _clean):
    resp = await _put(world, payload)
    assert resp.status_code == 422
    assert resp.json() == {"error": {"code": "ROLE_NAME_DUPLICATE"}}
    assert await _get(world) == NONE
    _clean.assert_not_awaited()


async def test_a_new_name_cannot_repeat_one_already_stored(world):
    await _put(world, {"client": "Jugador"})
    resp = await _put(world, {"agent": "JUGADOR"})
    assert resp.status_code == 422 and resp.json() == {"error": {"code": "ROLE_NAME_DUPLICATE"}}
    assert await _get(world) == {"client": "Jugador", "agent": None, "admin": None}
    # liberar el nombre en la misma llamada lo deja usar
    resp = await _put(world, {"client": None, "agent": "jugador"})
    assert resp.status_code == 200
    assert resp.json()["role_names"] == {"client": None, "agent": "jugador", "admin": None}


async def test_repeating_the_own_stored_name_is_not_a_duplicate(world):
    await _put(world, {"client": "Jugador"})
    resp = await _put(world, {"client": "JUGADOR"})
    assert resp.status_code == 200
    assert resp.json()["role_names"]["client"] == "JUGADOR"


# ---------------------------------------------------------------------------
# DELETE
# ---------------------------------------------------------------------------

async def test_delete_resets_the_three_and_keeps_the_rest_of_settings(world):
    await world.exec("UPDATE projects SET settings = ? WHERE id = 'proj-a'", (json.dumps({"language": "es"}),))
    await _put(world, {"client": "Jugador", "agent": "Booster", "admin": "Jefe"})
    resp = await world.ac.delete(URL, headers=H(world, "admin_a"))
    assert resp.status_code == 204 and resp.content == b""
    assert await _get(world, "client_ana") == NONE
    assert await _stored(world) == {"language": "es"}


async def test_delete_with_nothing_stored_is_204_and_silent(world, _clean):
    resp = await world.ac.delete(URL, headers=H(world, "admin_a"))
    assert resp.status_code == 204
    assert await _events(security_events.KIND_ROLE_NAMES_RESET) == []
    _clean.assert_not_awaited()


# ---------------------------------------------------------------------------
# Aislamiento por proyecto
# ---------------------------------------------------------------------------

async def test_projects_are_isolated(world):
    await _put(world, {"client": "Jugador", "agent": "Booster"})
    assert await _get(world, "admin_b") == NONE
    assert await _get(world, "client_b") == NONE
    await _put(world, {"client": "Cliente B"}, user="admin_b")
    assert (await _get(world, "client_ana"))["client"] == "Jugador"
    assert (await _get(world, "client_b"))["client"] == "Cliente B"
    # el mismo nombre en otro proyecto no es duplicado
    resp = await _put(world, {"agent": "Jugador"}, user="admin_b")
    assert resp.status_code == 200
    # restablecer uno no toca el otro
    await world.ac.delete(URL, headers=H(world, "admin_a"))
    assert await _get(world, "admin_a") == NONE
    assert await _get(world, "admin_b") == {"client": "Cliente B", "agent": "Jugador", "admin": None}


# ---------------------------------------------------------------------------
# Eventos de seguridad
# ---------------------------------------------------------------------------

async def test_security_events_carry_who_and_which_roles_never_the_texts(world):
    await _put(world, {"client": "Secreto uno", "agent": "Secreto dos"})
    await _put(world, {"client": "Secreto tres"})
    await world.ac.delete(URL, headers=H(world, "admin_a"))

    changed = await _events(security_events.KIND_ROLE_NAMES_CHANGED)
    payloads = sorted((e["payload"] for e in changed), key=lambda p: len(p["roles"]))
    assert payloads == [
        {"user_id": "admin_a", "roles": ["client"]},
        {"user_id": "admin_a", "roles": ["client", "agent"]},
    ]
    assert all(e["project_id"] == "proj-a" for e in changed)
    reset = await _events(security_events.KIND_ROLE_NAMES_RESET)
    assert len(reset) == 1 and reset[0]["project_id"] == "proj-a"
    assert reset[0]["payload"] == {"user_id": "admin_a", "roles": ["client", "agent"]}
    for event in changed + reset:
        assert "Secreto" not in json.dumps(event)


async def test_rejected_calls_leave_no_event(world):
    await _put(world, {"client": "<x>"})
    await _put(world, {"client": "Igual", "agent": "igual"})
    await _put(world, {"client": 5})
    await _put(world, {"client": "Valido"}, user="agent_a")
    assert await _events(security_events.KIND_ROLE_NAMES_CHANGED) == []


# ---------------------------------------------------------------------------
# Socket: roles:updated
# ---------------------------------------------------------------------------

def _role_events(emit):
    return [c for c in emit.await_args_list if c.args and c.args[0] == "roles:updated"]


async def test_a_change_broadcasts_roles_updated_to_the_project_namespace(world, _clean):
    await _put(world, {"client": "Jugador"})
    calls = _role_events(_clean)
    assert len(calls) == 1
    assert calls[0].args == ("roles:updated",)
    assert calls[0].kwargs == {"namespace": "/" + KEY_A}


async def test_reset_broadcasts_roles_updated_and_only_once(world, _clean):
    await _put(world, {"client": "Jugador"})
    _clean.reset_mock()
    await world.ac.delete(URL, headers=H(world, "admin_a"))
    calls = _role_events(_clean)
    assert len(calls) == 1 and calls[0].kwargs == {"namespace": "/" + KEY_A}


async def test_the_broadcast_goes_only_to_its_own_namespace(world, _clean):
    await _put(world, {"client": "Uno"}, user="admin_b")
    calls = _role_events(_clean)
    assert len(calls) == 1 and calls[0].kwargs == {"namespace": "/" + KEY_B}


async def test_a_failing_broadcast_does_not_break_the_request(world, _clean):
    _clean.side_effect = RuntimeError("boom")
    resp = await _put(world, {"client": "Jugador"})
    assert resp.status_code == 200
    assert await _get(world) == {"client": "Jugador", "agent": None, "admin": None}


# ---------------------------------------------------------------------------
# PATCH /projects/me: misma validacion y conserva los otros ajustes
# ---------------------------------------------------------------------------

async def test_patch_me_validates_role_names_with_the_same_rules(world, _clean):
    me = "/api/v1/projects/me"
    ok = await world.ac.patch(me, json={"settings": {"role_names": {"client": " Jugador "}}}, headers=H(world, "admin_a"))
    assert ok.status_code == 200
    assert await _get(world) == {"client": "Jugador", "agent": None, "admin": None}
    assert len(_role_events(_clean)) == 1

    for settings_value, status, code in [
        ({"client": "<x>"}, 422, "ROLE_NAME_INVALID"),
        ({"client": "x" * 25}, 422, "ROLE_NAME_INVALID"),
        ({"client": "Uno", "agent": "uno"}, 422, "ROLE_NAME_DUPLICATE"),
        ({"owner": "x"}, 400, "VALIDATION_ERROR"),
        ("texto", 400, "VALIDATION_ERROR"),
    ]:
        resp = await world.ac.patch(me, json={"settings": {"role_names": settings_value}}, headers=H(world, "admin_a"))
        assert resp.status_code == status and resp.json() == {"error": {"code": code}}
    assert await _get(world) == {"client": "Jugador", "agent": None, "admin": None}

    # un PATCH sin role_names no los toca
    await world.ac.patch(me, json={"settings": {"language": "es"}}, headers=H(world, "admin_a"))
    assert await _get(world) == {"client": "Jugador", "agent": None, "admin": None}
    assert (await _stored(world))["language"] == "es"
