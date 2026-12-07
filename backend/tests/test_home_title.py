"""
b36: titulo de la pantalla de inicio del widget, por idioma (es y en). Bases temporales via el mundo de pruebas de intake.
"""
import inspect
import json

import pytest

from app.api.v1 import projects
from app.core import home_title, rate_limit
from intake_world import bearer, world  # noqa: F401  (fixture)

BRANDING = "/api/v1/setup/branding"
ME = "/api/v1/projects/me"


@pytest.fixture(autouse=True)
def _clean():
    rate_limit._buckets.clear()
    yield
    rate_limit._buckets.clear()


async def _set_settings(world, value, project="proj-a"):
    raw = value if isinstance(value, str) else json.dumps(value)
    await world.exec("UPDATE projects SET settings = ? WHERE id = ?", (raw, project))


async def _branding(world):
    resp = await world.ac.get(BRANDING)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _patch(world, settings_value, user="admin_a"):
    return await world.ac.patch(ME, json={"settings": settings_value}, headers=bearer(world.users[user]))


async def _stored(world, project="proj-a"):
    return json.loads((await world.sql("SELECT settings FROM projects WHERE id = ?", (project,)))[0]["settings"])


# ---------------------------------------------------------------------------
# Helpers puros
# ---------------------------------------------------------------------------

def test_constants():
    assert home_title.SETTINGS_KEY == "home_title"
    assert home_title.TITLE_MAX == 30
    assert home_title.CODE_INVALID == "HOME_TITLE_INVALID"


def test_clean_title_rules():
    assert home_title.clean_title("  Ayuda ") == "Ayuda"
    assert home_title.clean_title("a") == "a"
    assert home_title.clean_title("a" * 30) == "a" * 30
    assert home_title.clean_title("  " + "a" * 30 + "  ") == "a" * 30
    for bad in ["", "   ", "a" * 31, "a\nb", "a\tb", "a\x00b", "a\x7fb", "a<b", "a>b", None, 5, ["x"], {"es": "x"}]:
        assert home_title.clean_title(bad) is None


def test_clean_title_counts_unicode_characters_not_bytes():
    # 30 caracteres con acentos y emoji: mas de 30 bytes pero exactamente 30 caracteres
    assert home_title.clean_title("á" * 30) == "á" * 30
    assert home_title.clean_title("\U0001f600" * 30) == "\U0001f600" * 30
    assert home_title.clean_title("á" * 31) is None
    assert home_title.clean_title("\U0001f600" * 31) is None


def test_check_for_write_removing_values():
    for removing in [None, {}, {"es": None}, {"es": "", "en": "   "}, {"es": None, "en": None}]:
        assert home_title.check_for_write(removing) == (True, None)


def test_check_for_write_valid_values():
    assert home_title.check_for_write({"es": "  Hola  ", "en": "Hi"}) == (True, {"es": "Hola", "en": "Hi"})
    assert home_title.check_for_write({"es": "Hola"}) == (True, {"es": "Hola"})
    assert home_title.check_for_write({"en": "Hi", "es": ""}) == (True, {"en": "Hi"})
    assert home_title.check_for_write({"es": "a" * 30}) == (True, {"es": "a" * 30})


def test_check_for_write_invalid_shapes():
    bad_values = [
        "texto", 5, True, ["es"], [],
        {"fr": "Bonjour"},
        {"es": "Hola", "fr": "Bonjour"},
        {"es": 5}, {"es": True}, {"es": ["x"]}, {"es": {"a": 1}},
        {"es": "a" * 31}, {"es": "Hola", "en": "a" * 31},
        {"es": "a<b"}, {"en": "a>b"}, {"es": "a\nb"}, {"es": "a\x00b"},
    ]
    for bad in bad_values:
        assert home_title.check_for_write(bad) == (False, None), bad


def test_apply_to_settings_replaces_or_removes_and_keeps_the_rest():
    current = {"logo_url": "/x", "home_title": {"es": "Viejo"}}
    assert home_title.apply_to_settings(current, {"en": "New"}) == {"logo_url": "/x", "home_title": {"en": "New"}}
    assert home_title.apply_to_settings(current, None) == {"logo_url": "/x"}
    assert home_title.apply_to_settings(current, {}) == {"logo_url": "/x"}
    assert home_title.apply_to_settings({"a": 1}, {"es": "Hola"}) == {"a": 1, "home_title": {"es": "Hola"}}
    assert current == {"logo_url": "/x", "home_title": {"es": "Viejo"}}


def test_public_value_rules():
    assert home_title.public_value({"home_title": {"es": "  Hola ", "en": "Hi"}}) == {"es": "Hola", "en": "Hi"}
    assert home_title.public_value({"home_title": {"es": "Hola"}}) == {"es": "Hola", "en": None}
    assert home_title.public_value({"home_title": {"en": "Hi", "es": ""}}) == {"es": None, "en": "Hi"}
    assert home_title.public_value({"home_title": {"es": "x" * 50}}) == {"es": "x" * 30, "en": None}


def test_public_value_with_garbage_stored():
    absent = [
        {}, None, "texto", 5, [],
        {"home_title": None}, {"home_title": ""}, {"home_title": "Hola"}, {"home_title": 5}, {"home_title": ["es"]}, {"home_title": {}},
        {"home_title": {"es": "", "en": "   "}}, {"home_title": {"es": 5, "en": None}}, {"home_title": {"fr": "Bonjour"}},
    ]
    for value in absent:
        assert home_title.public_value(value) is None, value
    # un idioma corrupto no tapa al otro
    assert home_title.public_value({"home_title": {"es": 5, "en": "Hi"}}) == {"es": None, "en": "Hi"}
    # un idioma desconocido guardado se ignora
    assert home_title.public_value({"home_title": {"fr": "Bonjour", "es": "Hola"}}) == {"es": "Hola", "en": None}


def test_languages_come_from_role_names():
    from app.core import role_names

    assert home_title.LANGS is role_names.LANGS


# ---------------------------------------------------------------------------
# GET /setup/branding
# ---------------------------------------------------------------------------

async def test_branding_without_title_returns_null(world):
    data = await _branding(world)
    assert data["home_title"] is None


async def test_branding_with_both_languages(world):
    await _set_settings(world, {"home_title": {"es": "Inicio", "en": "Home"}, "logo_url": "/uploads/x.webp"})
    data = await _branding(world)
    assert data["home_title"] == {"es": "Inicio", "en": "Home"}
    assert data["logo_url"] == "/uploads/x.webp"


async def test_branding_with_one_language(world):
    await _set_settings(world, {"home_title": {"es": "Inicio"}})
    assert (await _branding(world))["home_title"] == {"es": "Inicio", "en": None}


async def test_branding_is_public(world):
    await _set_settings(world, {"home_title": {"en": "Home"}})
    resp = await world.ac.get(BRANDING)  # sin Authorization
    assert resp.status_code == 200
    assert resp.json()["home_title"] == {"es": None, "en": "Home"}


@pytest.mark.parametrize(
    "stored",
    [None, "", "Hola", 5, True, ["es"], {}, {"es": "", "en": "   "}, {"es": 5, "en": None}, {"fr": "Bonjour"}],
)
async def test_branding_garbage_stored_title_is_null(world, stored):
    await _set_settings(world, {"home_title": stored})
    assert (await _branding(world))["home_title"] is None


async def test_branding_trims_and_cuts_a_long_stored_title(world):
    await _set_settings(world, {"home_title": {"es": "  " + "x" * 50 + "  ", "en": "   Home   "}})
    assert (await _branding(world))["home_title"] == {"es": "x" * 30, "en": "Home"}


async def test_branding_unreadable_settings_give_null_title(world):
    await _set_settings(world, "no es json")
    data = await _branding(world)
    assert data == {"logo_url": None, "project_name": "A", "button_label": None, "position": None, "home_title": None, "theme": None, "button_style": None}


async def test_branding_without_project_returns_null_title(world):
    await world.exec("UPDATE projects SET is_active = 0")
    data = await _branding(world)
    assert data == {"logo_url": None, "project_name": None, "button_label": None, "position": None, "home_title": None, "theme": None, "button_style": None}


# ---------------------------------------------------------------------------
# PATCH /projects/me
# ---------------------------------------------------------------------------

async def test_patch_saves_both_languages_trimmed_and_branding_reads_them(world):
    resp = await _patch(world, {"home_title": {"es": "  Inicio  ", "en": " Home "}})
    assert resp.status_code == 200, resp.text
    assert resp.json()["settings"]["home_title"] == {"es": "Inicio", "en": "Home"}
    assert (await _stored(world))["home_title"] == {"es": "Inicio", "en": "Home"}
    assert (await _branding(world))["home_title"] == {"es": "Inicio", "en": "Home"}


async def test_patch_saves_a_single_language(world):
    assert (await _patch(world, {"home_title": {"en": "Home"}})).status_code == 200
    assert (await _stored(world))["home_title"] == {"en": "Home"}
    assert (await _branding(world))["home_title"] == {"es": None, "en": "Home"}


async def test_patch_title_of_exactly_30_is_valid_and_31_is_not(world):
    assert (await _patch(world, {"home_title": {"es": "a" * 30}})).status_code == 200
    assert (await _stored(world))["home_title"] == {"es": "a" * 30}
    resp = await _patch(world, {"home_title": {"es": "a" * 31}})
    assert resp.status_code == 422
    assert (await _stored(world))["home_title"] == {"es": "a" * 30}


async def test_patch_replaces_the_whole_map(world):
    await _set_settings(world, {"home_title": {"es": "Inicio", "en": "Home"}})
    assert (await _patch(world, {"home_title": {"en": "Start"}})).status_code == 200
    assert (await _stored(world))["home_title"] == {"en": "Start"}


async def test_patch_empty_language_removes_only_that_language(world):
    await _set_settings(world, {"home_title": {"es": "Inicio", "en": "Home"}})
    assert (await _patch(world, {"home_title": {"es": "   ", "en": "Home"}})).status_code == 200
    assert (await _stored(world))["home_title"] == {"en": "Home"}
    assert (await _patch(world, {"home_title": {"es": "Inicio", "en": None}})).status_code == 200
    assert (await _stored(world))["home_title"] == {"es": "Inicio"}


@pytest.mark.parametrize("value", [None, {}, {"es": None, "en": None}, {"es": "", "en": "   "}, {"es": "  "}])
async def test_patch_removing_values_drop_the_key_and_branding_returns_null(world, value):
    await _set_settings(world, {"home_title": {"es": "Inicio", "en": "Home"}, "logo_url": "/uploads/x.webp"})
    resp = await _patch(world, {"home_title": value})
    assert resp.status_code == 200, resp.text
    stored = await _stored(world)
    assert "home_title" not in stored
    assert stored["logo_url"] == "/uploads/x.webp"
    assert (await _branding(world))["home_title"] is None


@pytest.mark.parametrize(
    "value",
    [
        "texto", 5, True, ["es"],
        {"fr": "Bonjour"}, {"es": "Hola", "fr": "Bonjour"},
        {"es": 5}, {"es": True}, {"es": ["x"]}, {"es": {"a": 1}},
        {"es": "a" * 31}, {"en": "a" * 31, "es": "Hola"},
        {"es": "a<b"}, {"es": "<b>x</b>"}, {"en": "a>b"}, {"es": "a\nb"}, {"es": "a\tb"}, {"es": "a\x00b"}, {"es": "a\x7fb"},
    ],
)
async def test_patch_invalid_title_is_422_with_only_the_code_and_saves_nothing(world, value):
    await _set_settings(world, {"home_title": {"es": "Previo"}, "otro": 1})
    resp = await _patch(world, {"home_title": value, "otro": 2})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"error": {"code": "HOME_TITLE_INVALID"}}
    assert await _stored(world) == {"home_title": {"es": "Previo"}, "otro": 1}


async def test_patch_invalid_title_blocks_valid_label_and_position_in_the_same_patch(world):
    await _set_settings(world, {"button_label": "Ayuda"})
    resp = await _patch(world, {"home_title": {"fr": "x"}, "button_label": "Nueva", "position": "top-left"})
    assert resp.status_code == 422
    assert await _stored(world) == {"button_label": "Ayuda"}


async def test_patch_invalid_label_blocks_a_valid_title_in_the_same_patch(world):
    resp = await _patch(world, {"home_title": {"es": "Inicio"}, "button_label": "a" * 61})
    assert resp.status_code == 422
    assert resp.json() == {"error": {"code": "BUTTON_LABEL_INVALID"}}
    assert "home_title" not in (await _stored(world))


async def test_patch_keeps_the_rest_of_settings(world):
    await _set_settings(
        world,
        {"logo_url": "/uploads/x.webp", "button_label": "Ayuda", "position": "top-left", "role_names": {"client": {"es": "Jugador"}}},
    )
    assert (await _patch(world, {"home_title": {"es": "Inicio"}})).status_code == 200
    assert await _stored(world) == {
        "logo_url": "/uploads/x.webp",
        "button_label": "Ayuda",
        "position": "top-left",
        "role_names": {"client": {"es": "Jugador"}},
        "home_title": {"es": "Inicio"},
    }


async def test_patch_without_title_key_does_not_touch_it(world):
    await _set_settings(world, {"home_title": {"es": "Inicio"}})
    assert (await _patch(world, {"wallet_currency": "USD"})).status_code == 200
    assert (await _stored(world))["home_title"] == {"es": "Inicio"}


@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_changes_the_title(world, user):
    assert (await _patch(world, {"home_title": {"es": "Inicio"}}, user)).status_code == 403
    assert "home_title" not in (await _stored(world))


async def test_patch_requires_a_session(world):
    assert (await world.ac.patch(ME, json={"settings": {"home_title": {"es": "X"}}})).status_code == 401


async def test_changing_one_project_does_not_touch_the_other(world):
    await _set_settings(world, {"home_title": {"es": "Inicio B"}}, project="proj-b")
    assert (await _patch(world, {"home_title": {"es": "Inicio A", "en": "Home A"}}, "admin_a")).status_code == 200
    assert (await _stored(world, "proj-a"))["home_title"] == {"es": "Inicio A", "en": "Home A"}
    assert (await _stored(world, "proj-b"))["home_title"] == {"es": "Inicio B"}
    assert (await _patch(world, {"home_title": None}, "admin_b")).status_code == 200
    assert "home_title" not in (await _stored(world, "proj-b"))
    assert (await _stored(world, "proj-a"))["home_title"] == {"es": "Inicio A", "en": "Home A"}


def test_update_project_me_scopes_by_project_id():
    source = inspect.getsource(projects.update_project_me)
    assert 'project_id: str = scoped["project"]["id"]' in source
    assert "WHERE id = ? AND is_active = 1" in source
    assert "(project_id,)" in source
    assert 'f"UPDATE projects SET {set_clause} WHERE id = ?"' in source
    assert "+ [project_id]" in source
