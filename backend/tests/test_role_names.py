"""
b31 y b34: nombres personalizados de los roles, por idioma (es y en). Bases temporales via el mundo de pruebas de intake.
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
ME = PROJECTS + "/me"
BLANK = {"es": None, "en": None}
NONE = {"client": dict(BLANK), "agent": dict(BLANK), "admin": dict(BLANK)}


def names(client=None, agent=None, admin=None):
    """Respuesta esperada: cada argumento es un dict parcial por idioma."""
    return {
        "client": {**BLANK, **(client or {})},
        "agent": {**BLANK, **(agent or {})},
        "admin": {**BLANK, **(admin or {})},
    }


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


async def _set_settings(world, value, project="proj-a"):
    await world.exec("UPDATE projects SET settings = ? WHERE id = ?", (value if isinstance(value, str) else json.dumps(value), project))


async def _events(kind):
    db = await get_db()
    return await security_events.list_events(db, kind=kind)


# ---------------------------------------------------------------------------
# Helpers puros
# ---------------------------------------------------------------------------

def test_langs_constant_is_es_and_en():
    assert role_names.LANGS == ("es", "en")


def test_clean_name_rules():
    assert role_names.clean_name("  Jugador ") == "Jugador"
    assert role_names.clean_name("a" * 24) == "a" * 24
    for bad in ["", "   ", "a" * 25, "a\nb", "a\tb", "a\x00b", "a<b", "a>b", None, 5, ["x"]]:
        assert role_names.clean_name(bad) is None


def test_fold_ignores_case_and_accents():
    assert role_names.fold("  AGENTE ") == role_names.fold("agéntè")


def test_has_duplicates_is_per_language():
    same_lang = names(client={"es": "Soporte"}, agent={"es": "soporté"})
    assert role_names.has_duplicates(same_lang)
    other_lang = names(client={"es": "Soporte"}, agent={"en": "soporte"})
    assert not role_names.has_duplicates(other_lang)
    own_two_langs = names(client={"es": "Admin", "en": "Admin"})
    assert not role_names.has_duplicates(own_two_langs)
    assert not role_names.has_duplicates(role_names.empty_names())


def test_from_settings_reads_both_formats():
    new = role_names.from_settings({"role_names": {"client": {"es": "Paciente", "en": "Patient"}, "agent": {"en": "Nurse"}}})
    assert new["client"] == {"es": "Paciente", "en": "Patient"}
    assert new["agent"] == {"es": None, "en": "Nurse"}
    assert new["admin"] == BLANK
    old = role_names.from_settings({"role_names": {"client": "Paciente", "agent": 5, "admin": "  "}})
    assert old["client"] == {"es": "Paciente", "en": "Paciente"}
    assert old["agent"] == BLANK and old["admin"] == BLANK
    junk = role_names.from_settings({"role_names": {"client": {"es": 5, "en": " ", "fr": "x"}, "agent": ["x"]}})
    assert junk == role_names.empty_names()
    assert role_names.from_settings({"role_names": "mal"}) == role_names.empty_names()
    assert role_names.from_settings(None) == role_names.empty_names()


# ---------------------------------------------------------------------------
# GET
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("user", ["admin_a", "agent_a", "client_ana"])
async def test_any_role_reads_the_names(world, user):
    resp = await world.ac.get(URL, headers=H(world, user))
    assert resp.status_code == 200
    assert resp.json() == {"role_names": NONE}
    await _set_settings(world, {"role_names": {"client": {"es": "Jugador", "en": "Player"}, "agent": {"es": "Booster"}}})
    resp = await world.ac.get(URL, headers=H(world, user))
    assert resp.json() == {"role_names": names(client={"es": "Jugador", "en": "Player"}, agent={"es": "Booster"})}


async def test_reading_requires_a_session(world):
    assert (await world.ac.get(URL)).status_code == 401


async def test_the_old_string_format_applies_to_both_languages(world):
    await _set_settings(world, {"role_names": {"client": "Jugador", "agent": "Booster"}})
    got = await _get(world, "client_ana")
    assert got == names(client={"es": "Jugador", "en": "Jugador"}, agent={"es": "Booster", "en": "Booster"})


async def test_unreadable_stored_value_counts_as_absent(world):
    await _set_settings(world, {"role_names": {"client": 5, "agent": "  ", "admin": "Jefe", "extra": "x"}})
    assert await _get(world) == names(admin={"es": "Jefe", "en": "Jefe"})
    await _set_settings(world, {"role_names": {"client": {"es": 5, "en": "  ", "fr": "x"}, "admin": {"en": "Boss"}}})
    assert await _get(world) == names(admin={"en": "Boss"})
    await _set_settings(world, {"role_names": "mal"})
    assert await _get(world) == NONE
    await _set_settings(world, "no es json")
    assert await _get(world) == NONE


# ---------------------------------------------------------------------------
# PUT: permisos y datos
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_writes(world, user, _clean):
    assert (await _put(world, {"client": {"es": "Jugador"}}, user)).status_code == 403
    assert (await world.ac.delete(URL, headers=H(world, user))).status_code == 403
    assert await _get(world) == NONE
    _clean.assert_not_awaited()


async def test_writing_requires_a_session(world):
    assert (await world.ac.put(URL, json={"client": {"es": "X"}})).status_code == 401
    assert (await world.ac.delete(URL)).status_code == 401


async def test_admin_sets_every_role_and_language_trimmed_and_the_response_matches_the_get(world):
    payload = {
        "client": {"es": "  Jugador ", "en": " Player"},
        "agent": {"es": "Booster", "en": "Booster pro"},
        "admin": {"es": "Jefe", "en": "Boss"},
    }
    resp = await _put(world, payload)
    assert resp.status_code == 200
    expected = names(
        client={"es": "Jugador", "en": "Player"},
        agent={"es": "Booster", "en": "Booster pro"},
        admin={"es": "Jefe", "en": "Boss"},
    )
    assert resp.json() == {"role_names": expected}
    assert await _get(world, "client_ana") == expected
    assert (await _stored(world))["role_names"] == {
        "client": {"es": "Jugador", "en": "Player"},
        "agent": {"es": "Booster", "en": "Booster pro"},
        "admin": {"es": "Jefe", "en": "Boss"},
    }


async def test_a_partial_language_only_stores_that_language(world):
    resp = await _put(world, {"client": {"en": "Player"}})
    assert resp.status_code == 200
    assert resp.json()["role_names"] == names(client={"en": "Player"})
    assert (await _stored(world))["role_names"] == {"client": {"en": "Player"}}


async def test_it_keeps_the_rest_of_settings(world):
    await _set_settings(world, {"language": "es", "wallet_currency": "EUR"})
    await _put(world, {"client": {"es": "Jugador"}})
    assert await _stored(world) == {"language": "es", "wallet_currency": "EUR", "role_names": {"client": {"es": "Jugador"}}}
    assert (await world.ac.get(PROJECTS + "/currency", headers=H(world, "client_ana"))).json()["default"] == "EUR"


async def test_absent_is_untouched_language_null_clears_it_and_role_null_clears_both(world):
    await _put(world, {
        "client": {"es": "Jugador", "en": "Player"},
        "agent": {"es": "Booster", "en": "Booster pro"},
        "admin": {"es": "Jefe", "en": "Boss"},
    })
    # idioma ausente dentro del rol y rol ausente no se tocan
    resp = await _put(world, {"agent": {"es": "Gestor"}})
    assert resp.json()["role_names"] == names(
        client={"es": "Jugador", "en": "Player"},
        agent={"es": "Gestor", "en": "Booster pro"},
        admin={"es": "Jefe", "en": "Boss"},
    )
    # idioma null borra ese idioma y deja el otro
    resp = await _put(world, {"client": {"es": None}})
    assert resp.json()["role_names"]["client"] == {"es": None, "en": "Player"}
    assert (await _stored(world))["role_names"]["client"] == {"en": "Player"}
    # rol null borra sus dos idiomas
    resp = await _put(world, {"agent": None})
    assert resp.json()["role_names"]["agent"] == BLANK
    assert "agent" not in (await _stored(world))["role_names"]
    # sin nombres propios, la clave desaparece de settings
    await _put(world, {"client": None, "admin": {"es": None, "en": None}})
    assert await _get(world) == NONE
    assert "role_names" not in await _stored(world)


async def test_an_empty_body_or_empty_role_changes_nothing(world, _clean):
    await _put(world, {"client": {"es": "Jugador"}})
    _clean.reset_mock()
    before = await _events(security_events.KIND_ROLE_NAMES_CHANGED)
    for payload in ({}, {"client": {}}, {"agent": {}}):
        resp = await _put(world, payload)
        assert resp.status_code == 200 and resp.json()["role_names"] == names(client={"es": "Jugador"})
    assert len(await _events(security_events.KIND_ROLE_NAMES_CHANGED)) == len(before)
    _clean.assert_not_awaited()


async def test_saving_the_same_result_does_not_save_audit_or_broadcast(world, _clean):
    await _put(world, {"client": {"es": "Jugador", "en": "Player"}})
    _clean.reset_mock()
    before = await _events(security_events.KIND_ROLE_NAMES_CHANGED)
    stored_before = await _stored(world)
    updated_before = (await world.sql("SELECT updated_at FROM projects WHERE id = 'proj-a'"))[0]["updated_at"]
    # mismo texto, y clear de algo que ya esta vacio
    resp = await _put(world, {"client": {"es": " Jugador ", "en": "Player"}, "agent": None, "admin": {"es": None}})
    assert resp.status_code == 200
    assert await _stored(world) == stored_before
    assert (await world.sql("SELECT updated_at FROM projects WHERE id = 'proj-a'"))[0]["updated_at"] == updated_before
    assert len(await _events(security_events.KIND_ROLE_NAMES_CHANGED)) == len(before)
    _clean.assert_not_awaited()


async def test_the_old_stored_format_is_rewritten_in_the_new_one_on_the_next_change(world):
    await _set_settings(world, {"language": "es", "role_names": {"client": "Jugador"}})
    resp = await _put(world, {"agent": {"es": "Booster"}})
    assert resp.status_code == 200
    assert resp.json()["role_names"] == names(
        client={"es": "Jugador", "en": "Jugador"}, agent={"es": "Booster"}
    )
    assert await _stored(world) == {
        "language": "es",
        "role_names": {"client": {"es": "Jugador", "en": "Jugador"}, "agent": {"es": "Booster"}},
    }


async def test_unchanged_legacy_format_is_not_rewritten(world, _clean):
    await _set_settings(world, {"role_names": {"client": "Jugador"}})
    resp = await _put(world, {"client": {"es": "Jugador", "en": "Jugador"}})
    assert resp.status_code == 200
    assert (await _stored(world))["role_names"] == {"client": "Jugador"}
    _clean.assert_not_awaited()


# ---------------------------------------------------------------------------
# PUT: validaciones
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("lang", ["es", "en"])
@pytest.mark.parametrize("value", ["", "   ", "a" * 25, "uno\ndos", "uno\ttres", "a\x00b", "a\x7fb", "<b>", "a>", "<"])
async def test_invalid_names_are_422(world, value, lang, _clean):
    resp = await _put(world, {"client": {lang: value}})
    assert resp.status_code == 422
    assert resp.json() == {"error": {"code": "ROLE_NAME_INVALID"}}
    assert await _get(world) == NONE
    _clean.assert_not_awaited()


async def test_length_edges_are_accepted(world):
    resp = await _put(world, {
        "client": {"es": "a", "en": "z"},
        "agent": {"es": "b" * 24, "en": "y" * 24},
        "admin": {"es": "  " + "c" * 24 + "  ", "en": "d"},
    })
    assert resp.status_code == 200
    assert resp.json()["role_names"] == names(
        client={"es": "a", "en": "z"},
        agent={"es": "b" * 24, "en": "y" * 24},
        admin={"es": "c" * 24, "en": "d"},
    )


async def test_an_invalid_name_never_saves_the_valid_ones_sent_with_it(world):
    resp = await _put(world, {"client": {"es": "Valido", "en": "Valid"}, "agent": {"es": "<mal>"}})
    assert resp.status_code == 422
    assert await _get(world) == NONE
    resp = await _put(world, {"client": {"es": "Valido", "en": "x" * 25}})
    assert resp.status_code == 422
    assert await _get(world) == NONE


@pytest.mark.parametrize(
    "payload",
    [
        {"client": "Jugador"},
        {"client": 5},
        {"client": ["x"]},
        {"client": True},
        {"agent": 1.5},
        {"client": {"es": 5}},
        {"client": {"en": ["x"]}},
        {"client": {"es": True}},
        {"client": {"fr": "Joueur"}},
        {"client": {"es": "Ok", "extra": "x"}},
        {"client": {"ES": "Ok"}},
        {"client": {"es": "ok"}, "extra": "x"},
        {"owner": {"es": "x"}},
    ],
)
async def test_wrong_type_unknown_language_or_extra_field_is_400(world, payload):
    resp = await _put(world, payload)
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert await _get(world) == NONE


async def test_a_shape_error_wins_over_an_invalid_name_and_nothing_is_saved(world):
    resp = await _put(world, {"client": {"es": "<x>"}, "agent": "texto"})
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert await _get(world) == NONE


@pytest.mark.parametrize("payload", [["Jugador"], "Jugador", 5, None])
async def test_the_body_must_be_an_object(world, payload):
    resp = await world.ac.put(URL, json=payload, headers=H(world, "admin_a"))
    assert resp.status_code == 400 and resp.json() == {"error": {"code": "VALIDATION_ERROR"}}


@pytest.mark.parametrize(
    "payload",
    [
        {"client": {"es": "Soporte"}, "agent": {"es": "soporte"}},
        {"client": {"en": "AGENT"}, "agent": {"en": "agent"}},
        {"client": {"es": "Atención"}, "admin": {"es": "ATENCION"}},
        {"agent": {"en": "Gestór"}, "admin": {"en": "  gestor  "}},
        {"client": {"es": "Á"}, "agent": {"es": "a"}, "admin": {"es": "Z"}},
    ],
)
async def test_duplicates_inside_a_language_ignore_case_and_accents(world, payload, _clean):
    resp = await _put(world, payload)
    assert resp.status_code == 422
    assert resp.json() == {"error": {"code": "ROLE_NAME_DUPLICATE"}}
    assert await _get(world) == NONE
    _clean.assert_not_awaited()


async def test_the_same_text_in_different_languages_is_valid(world):
    # el mismo texto en es y en del mismo rol
    resp = await _put(world, {"admin": {"es": "Admin", "en": "Admin"}})
    assert resp.status_code == 200
    # el mismo texto en roles distintos pero de idiomas distintos
    resp = await _put(world, {"client": {"es": "Soporte"}, "agent": {"en": "soporte"}})
    assert resp.status_code == 200
    assert resp.json()["role_names"] == names(
        client={"es": "Soporte"}, agent={"en": "soporte"}, admin={"es": "Admin", "en": "Admin"}
    )


async def test_a_new_name_cannot_repeat_one_already_stored_in_the_same_language(world):
    await _put(world, {"client": {"es": "Jugador", "en": "Player"}})
    resp = await _put(world, {"agent": {"es": "JUGADOR"}})
    assert resp.status_code == 422 and resp.json() == {"error": {"code": "ROLE_NAME_DUPLICATE"}}
    assert await _get(world) == names(client={"es": "Jugador", "en": "Player"})
    # en otro idioma el mismo texto es valido
    resp = await _put(world, {"agent": {"en": "jugador"}})
    assert resp.status_code == 200
    # liberar el nombre en la misma llamada lo deja usar
    resp = await _put(world, {"client": {"es": None}, "agent": {"es": "jugador"}})
    assert resp.status_code == 200
    assert resp.json()["role_names"] == names(client={"en": "Player"}, agent={"es": "jugador", "en": "jugador"})


async def test_a_duplicate_against_a_legacy_value_is_per_language_too(world):
    await _set_settings(world, {"role_names": {"client": "Jugador"}})
    resp = await _put(world, {"agent": {"en": "jugador"}})
    assert resp.status_code == 422 and resp.json() == {"error": {"code": "ROLE_NAME_DUPLICATE"}}


async def test_repeating_the_own_stored_name_is_not_a_duplicate(world):
    await _put(world, {"client": {"es": "Jugador"}})
    resp = await _put(world, {"client": {"es": "JUGADOR"}})
    assert resp.status_code == 200
    assert resp.json()["role_names"]["client"]["es"] == "JUGADOR"


# ---------------------------------------------------------------------------
# DELETE
# ---------------------------------------------------------------------------

async def test_delete_resets_everything_and_keeps_the_rest_of_settings(world):
    await _set_settings(world, {"language": "es"})
    await _put(world, {"client": {"es": "Jugador", "en": "Player"}, "agent": {"es": "Booster"}, "admin": {"en": "Boss"}})
    resp = await world.ac.delete(URL, headers=H(world, "admin_a"))
    assert resp.status_code == 204 and resp.content == b""
    assert await _get(world, "client_ana") == NONE
    assert await _stored(world) == {"language": "es"}


async def test_delete_with_nothing_stored_is_204_and_silent(world, _clean):
    resp = await world.ac.delete(URL, headers=H(world, "admin_a"))
    assert resp.status_code == 204
    assert await _events(security_events.KIND_ROLE_NAMES_RESET) == []
    _clean.assert_not_awaited()


async def test_delete_removes_a_legacy_value_too(world):
    await _set_settings(world, {"role_names": {"client": "Jugador"}})
    resp = await world.ac.delete(URL, headers=H(world, "admin_a"))
    assert resp.status_code == 204
    assert "role_names" not in await _stored(world)


# ---------------------------------------------------------------------------
# Aislamiento por proyecto
# ---------------------------------------------------------------------------

async def test_projects_are_isolated(world):
    await _put(world, {"client": {"es": "Jugador", "en": "Player"}, "agent": {"es": "Booster"}})
    assert await _get(world, "admin_b") == NONE
    assert await _get(world, "client_b") == NONE
    await _put(world, {"client": {"es": "Cliente B"}}, user="admin_b")
    assert (await _get(world, "client_ana"))["client"] == {"es": "Jugador", "en": "Player"}
    assert (await _get(world, "client_b"))["client"] == {"es": "Cliente B", "en": None}
    # el mismo nombre en otro proyecto no es duplicado
    resp = await _put(world, {"agent": {"es": "Jugador"}}, user="admin_b")
    assert resp.status_code == 200
    # restablecer uno no toca el otro
    await world.ac.delete(URL, headers=H(world, "admin_a"))
    assert await _get(world, "admin_a") == NONE
    assert await _get(world, "admin_b") == names(client={"es": "Cliente B"}, agent={"es": "Jugador"})


# ---------------------------------------------------------------------------
# Eventos de seguridad
# ---------------------------------------------------------------------------

async def test_security_events_carry_who_which_roles_and_languages_never_the_texts(world):
    await _put(world, {"client": {"es": "Secreto uno"}, "agent": {"es": "Secreto dos", "en": "Secret two"}})
    await _put(world, {"client": {"en": "Secreto tres"}})
    await world.ac.delete(URL, headers=H(world, "admin_a"))

    changed = await _events(security_events.KIND_ROLE_NAMES_CHANGED)
    payloads = sorted((e["payload"] for e in changed), key=lambda p: len(p["roles"]))
    assert payloads == [
        {"user_id": "admin_a", "roles": ["client"], "languages": ["en"]},
        {"user_id": "admin_a", "roles": ["client", "agent"], "languages": ["es", "en"]},
    ]
    assert all(e["project_id"] == "proj-a" for e in changed)
    reset = await _events(security_events.KIND_ROLE_NAMES_RESET)
    assert len(reset) == 1 and reset[0]["project_id"] == "proj-a"
    assert reset[0]["payload"] == {"user_id": "admin_a", "roles": ["client", "agent"]}
    for event in changed + reset:
        assert "Secret" not in json.dumps(event)


async def test_the_event_lists_only_what_really_changed(world):
    await _put(world, {"client": {"es": "Jugador", "en": "Player"}})
    # el es repite lo guardado, solo cambia en del agente y se borra el en del cliente
    await _put(world, {"client": {"es": "Jugador", "en": None}, "agent": {"en": "Booster"}})
    changed = await _events(security_events.KIND_ROLE_NAMES_CHANGED)
    last = sorted((e["payload"] for e in changed), key=lambda p: len(p["roles"]))[-1]
    assert last == {"user_id": "admin_a", "roles": ["client", "agent"], "languages": ["en"]}


async def test_rejected_calls_leave_no_event(world):
    await _put(world, {"client": {"es": "<x>"}})
    await _put(world, {"client": {"es": "Igual"}, "agent": {"es": "igual"}})
    await _put(world, {"client": 5})
    await _put(world, {"client": "Texto"})
    await _put(world, {"client": {"fr": "Joueur"}})
    await _put(world, {"client": {"es": "Valido"}}, user="agent_a")
    assert await _events(security_events.KIND_ROLE_NAMES_CHANGED) == []


# ---------------------------------------------------------------------------
# Socket: roles:updated
# ---------------------------------------------------------------------------

def _role_events(emit):
    return [c for c in emit.await_args_list if c.args and c.args[0] == "roles:updated"]


async def test_a_change_broadcasts_roles_updated_to_the_project_namespace(world, _clean):
    await _put(world, {"client": {"es": "Jugador"}})
    calls = _role_events(_clean)
    assert len(calls) == 1
    assert calls[0].args == ("roles:updated",)
    assert calls[0].kwargs == {"namespace": "/" + KEY_A}


async def test_reset_broadcasts_roles_updated_and_only_once(world, _clean):
    await _put(world, {"client": {"es": "Jugador"}})
    _clean.reset_mock()
    await world.ac.delete(URL, headers=H(world, "admin_a"))
    calls = _role_events(_clean)
    assert len(calls) == 1 and calls[0].kwargs == {"namespace": "/" + KEY_A}


async def test_the_broadcast_goes_only_to_its_own_namespace(world, _clean):
    await _put(world, {"client": {"en": "Uno"}}, user="admin_b")
    calls = _role_events(_clean)
    assert len(calls) == 1 and calls[0].kwargs == {"namespace": "/" + KEY_B}


async def test_a_failing_broadcast_does_not_break_the_request(world, _clean):
    _clean.side_effect = RuntimeError("boom")
    resp = await _put(world, {"client": {"es": "Jugador"}})
    assert resp.status_code == 200
    assert await _get(world) == names(client={"es": "Jugador"})


# ---------------------------------------------------------------------------
# PATCH /projects/me: misma validacion, nuevo formato y conserva los otros ajustes
# ---------------------------------------------------------------------------

async def test_patch_me_validates_role_names_with_the_same_rules(world, _clean):
    ok = await world.ac.patch(
        ME, json={"settings": {"role_names": {"client": {"es": " Jugador ", "en": "Player"}}}}, headers=H(world, "admin_a")
    )
    assert ok.status_code == 200
    assert await _get(world) == names(client={"es": "Jugador", "en": "Player"})
    assert (await _stored(world))["role_names"] == {"client": {"es": "Jugador", "en": "Player"}}
    assert len(_role_events(_clean)) == 1

    for settings_value, status, code in [
        ({"client": {"es": "<x>"}}, 422, "ROLE_NAME_INVALID"),
        ({"client": {"en": "x" * 25}}, 422, "ROLE_NAME_INVALID"),
        ({"client": {"es": "Uno"}, "agent": {"es": "uno"}}, 422, "ROLE_NAME_DUPLICATE"),
        ({"owner": {"es": "x"}}, 400, "VALIDATION_ERROR"),
        ({"client": {"fr": "x"}}, 400, "VALIDATION_ERROR"),
        ({"client": "Jugador"}, 400, "VALIDATION_ERROR"),
        ("texto", 400, "VALIDATION_ERROR"),
    ]:
        resp = await world.ac.patch(ME, json={"settings": {"role_names": settings_value}}, headers=H(world, "admin_a"))
        assert resp.status_code == status and resp.json() == {"error": {"code": code}}, settings_value
    assert await _get(world) == names(client={"es": "Jugador", "en": "Player"})

    # el mismo texto en idiomas distintos pasa
    resp = await world.ac.patch(
        ME,
        json={"settings": {"role_names": {"client": {"es": "Uno"}, "agent": {"en": "uno"}}}},
        headers=H(world, "admin_a"),
    )
    assert resp.status_code == 200
    # el objeto reemplaza lo guardado
    assert await _get(world) == names(client={"es": "Uno"}, agent={"en": "uno"})

    # un PATCH sin role_names no los toca
    await world.ac.patch(ME, json={"settings": {"language": "es"}}, headers=H(world, "admin_a"))
    assert await _get(world) == names(client={"es": "Uno"}, agent={"en": "uno"})
    assert (await _stored(world))["language"] == "es"


async def test_patch_me_null_resets_the_names(world, _clean):
    await _put(world, {"client": {"es": "Jugador"}})
    _clean.reset_mock()
    resp = await world.ac.patch(ME, json={"settings": {"role_names": None}}, headers=H(world, "admin_a"))
    assert resp.status_code == 200
    assert await _get(world) == NONE
    assert "role_names" not in await _stored(world)
    assert len(_role_events(_clean)) == 1


async def test_patch_me_with_the_same_names_does_not_broadcast(world, _clean):
    await _put(world, {"client": {"es": "Jugador"}})
    _clean.reset_mock()
    resp = await world.ac.patch(ME, json={"settings": {"role_names": {"client": {"es": "Jugador"}}}}, headers=H(world, "admin_a"))
    assert resp.status_code == 200
    assert _role_events(_clean) == []
