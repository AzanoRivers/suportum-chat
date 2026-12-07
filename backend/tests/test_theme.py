"""
b37: tema por defecto del proyecto (settings.theme, publico en /setup/branding) y tema personal en la cuenta
(users.preferences, GET /auth/me y PATCH /auth/me/preferences). Bases temporales via el mundo de pruebas de intake.
"""
import inspect
import json

import pytest

from app.api.v1 import auth, projects
from app.core import rate_limit, theme
from intake_world import bearer, world  # noqa: F401  (fixture)

BRANDING = "/api/v1/setup/branding"
PROJECT_ME = "/api/v1/projects/me"
ME = "/api/v1/auth/me"
PREFS = "/api/v1/auth/me/preferences"

ALL_THEMES = [
    "crew-dragon", "light-clean", "dark", "cyber-soft", "dusk", "matrix", "cyber-human", "stranger-things", "light", "le-art",
]
ROLES = ["admin_a", "agent_a", "client_ana"]


@pytest.fixture(autouse=True)
def _clean():
    rate_limit._buckets.clear()
    yield
    rate_limit._buckets.clear()


async def _set_settings(world, value, project="proj-a"):
    raw = value if isinstance(value, str) else json.dumps(value)
    await world.exec("UPDATE projects SET settings = ? WHERE id = ?", (raw, project))


async def _set_prefs(world, value, user="client_ana"):
    raw = value if isinstance(value, str) else json.dumps(value)
    await world.exec("UPDATE users SET preferences = ? WHERE id = ?", (raw, user))


async def _stored_settings(world, project="proj-a"):
    return json.loads((await world.sql("SELECT settings FROM projects WHERE id = ?", (project,)))[0]["settings"])


async def _stored_prefs(world, user="client_ana"):
    return (await world.sql("SELECT preferences FROM users WHERE id = ?", (user,)))[0]["preferences"]


async def _branding(world):
    resp = await world.ac.get(BRANDING)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _patch_project(world, settings_value, user="admin_a"):
    return await world.ac.patch(PROJECT_ME, json={"settings": settings_value}, headers=bearer(world.users[user]))


async def _me(world, user="client_ana"):
    resp = await world.ac.get(ME, headers=bearer(world.users[user]))
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _put_prefs(world, payload, user="client_ana"):
    return await world.ac.patch(PREFS, json=payload, headers=bearer(world.users[user]))


# ---------------------------------------------------------------------------
# Modulo
# ---------------------------------------------------------------------------

def test_constants():
    assert theme.SETTINGS_KEY == "theme"
    assert theme.CODE_INVALID == "THEME_INVALID"
    assert list(theme.VALID_THEMES) == ALL_THEMES
    assert theme.LEGACY_ALIASES == {"dark-dragon": "crew-dragon"}


@pytest.mark.parametrize("value", ALL_THEMES)
def test_every_valid_theme_is_accepted(value):
    assert theme.clean_theme(value) == value
    assert theme.check_for_write(value) == (True, value)


def test_clean_theme_normalizes_case_and_spaces():
    assert theme.clean_theme("  DARK ") == "dark"
    assert theme.clean_theme("Stranger-Things") == "stranger-things"
    assert theme.check_for_write("  Cyber-Soft  ") == (True, "cyber-soft")


def test_legacy_alias_is_returned_as_the_current_id():
    assert theme.clean_theme("dark-dragon") == "crew-dragon"
    assert theme.clean_theme(" Dark-Dragon ") == "crew-dragon"
    assert theme.check_for_write("dark-dragon") == (True, "crew-dragon")


@pytest.mark.parametrize("bad", ["", "   ", "neon", "dark dragon", "dark_dragon", "crew", "dark;", None, 5, True, ["dark"], {"a": 1}])
def test_clean_theme_rejects_unknown_and_non_text(bad):
    assert theme.clean_theme(bad) is None


@pytest.mark.parametrize("removing", [None, "", "   ", "\t"])
def test_check_for_write_removing_values(removing):
    assert theme.check_for_write(removing) == (True, None)


@pytest.mark.parametrize("bad", ["neon", "dark dragon", 5, True, ["dark"], {"a": 1}, 1.5])
def test_check_for_write_invalid_values(bad):
    assert theme.check_for_write(bad) == (False, None)


def test_apply_to_settings_replaces_or_removes_and_keeps_the_rest():
    current = {"logo_url": "/x", "theme": "dark"}
    assert theme.apply_to_settings(current, "matrix") == {"logo_url": "/x", "theme": "matrix"}
    assert theme.apply_to_settings(current, None) == {"logo_url": "/x"}
    assert theme.apply_to_settings({"a": 1}, "dusk") == {"a": 1, "theme": "dusk"}
    assert current == {"logo_url": "/x", "theme": "dark"}


def test_public_value_rules():
    assert theme.public_value({"theme": "dark"}) == "dark"
    assert theme.public_value({"theme": " MATRIX "}) == "matrix"
    assert theme.public_value({"theme": "dark-dragon"}) == "crew-dragon"


def test_public_value_with_garbage_stored():
    for value in [{}, None, "texto", 5, [], {"theme": None}, {"theme": ""}, {"theme": "neon"}, {"theme": 5}, {"theme": ["dark"]}, {"theme": {}}]:
        assert theme.public_value(value) is None, value


def test_parse_preferences_tolerates_garbage():
    assert theme.parse_preferences('{"theme": "dark"}') == {"theme": "dark"}
    for raw in [None, "", "no es json", "[]", "5", '"x"', "null", 5, []]:
        assert theme.parse_preferences(raw) == {}, raw


def test_preferences_view():
    assert theme.preferences_view('{"theme": "dark-dragon"}') == {"theme": "crew-dragon"}
    assert theme.preferences_view("{}") == {"theme": None}
    assert theme.preferences_view('{"theme": "neon"}') == {"theme": None}
    assert theme.preferences_view("{corrupto") == {"theme": None}


# ---------------------------------------------------------------------------
# PATCH /projects/me (tema por defecto del proyecto)
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("value", ALL_THEMES)
async def test_project_patch_saves_every_theme_and_branding_reads_it(world, value):
    resp = await _patch_project(world, {"theme": value})
    assert resp.status_code == 200, resp.text
    assert resp.json()["settings"]["theme"] == value
    assert (await _stored_settings(world))["theme"] == value
    assert (await _branding(world))["theme"] == value


async def test_project_patch_changes_and_removes_the_theme(world):
    assert (await _patch_project(world, {"theme": "dark"})).status_code == 200
    assert (await _patch_project(world, {"theme": "matrix"})).status_code == 200
    assert (await _branding(world))["theme"] == "matrix"
    resp = await _patch_project(world, {"theme": None})
    assert resp.status_code == 200
    assert "theme" not in (await _stored_settings(world))
    assert (await _branding(world))["theme"] is None


@pytest.mark.parametrize("value", [None, "", "   "])
async def test_project_patch_removing_values_drop_the_key(world, value):
    await _set_settings(world, {"theme": "dark", "logo_url": "/uploads/x.webp"})
    assert (await _patch_project(world, {"theme": value})).status_code == 200
    stored = await _stored_settings(world)
    assert "theme" not in stored and stored["logo_url"] == "/uploads/x.webp"


async def test_project_patch_normalizes_case_spaces_and_the_legacy_id(world):
    assert (await _patch_project(world, {"theme": "  DUSK "})).status_code == 200
    assert (await _stored_settings(world))["theme"] == "dusk"
    assert (await _patch_project(world, {"theme": "dark-dragon"})).status_code == 200
    assert (await _stored_settings(world))["theme"] == "crew-dragon"


@pytest.mark.parametrize("value", ["neon", "dark dragon", 5, True, ["dark"], {"a": 1}, 1.5])
async def test_project_patch_invalid_theme_is_422_with_only_the_code_and_saves_nothing(world, value):
    await _set_settings(world, {"theme": "dark", "otro": 1})
    resp = await _patch_project(world, {"theme": value, "otro": 2})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"error": {"code": "THEME_INVALID"}}
    assert await _stored_settings(world) == {"theme": "dark", "otro": 1}


async def test_project_patch_keeps_the_rest_of_settings(world):
    await _set_settings(world, {"logo_url": "/uploads/x.webp", "button_label": "Ayuda", "position": "top-left", "home_title": {"es": "Hola"}})
    assert (await _patch_project(world, {"theme": "light"})).status_code == 200
    assert await _stored_settings(world) == {
        "logo_url": "/uploads/x.webp", "button_label": "Ayuda", "position": "top-left", "home_title": {"es": "Hola"}, "theme": "light",
    }


async def test_project_patch_without_theme_key_does_not_touch_it(world):
    await _set_settings(world, {"theme": "dusk"})
    assert (await _patch_project(world, {"wallet_currency": "USD"})).status_code == 200
    assert (await _stored_settings(world))["theme"] == "dusk"


async def test_project_patch_invalid_theme_blocks_other_valid_settings_in_the_same_patch(world):
    await _set_settings(world, {"button_label": "Ayuda"})
    resp = await _patch_project(world, {"theme": "neon", "button_label": "Nueva", "position": "top-left"})
    assert resp.status_code == 422
    assert await _stored_settings(world) == {"button_label": "Ayuda"}


@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_changes_the_project_theme(world, user):
    assert (await _patch_project(world, {"theme": "dark"}, user)).status_code == 403
    assert "theme" not in (await _stored_settings(world))


async def test_project_patch_requires_a_session(world):
    assert (await world.ac.patch(PROJECT_ME, json={"settings": {"theme": "dark"}})).status_code == 401


async def test_project_theme_does_not_touch_the_other_project(world):
    await _set_settings(world, {"theme": "matrix"}, project="proj-b")
    assert (await _patch_project(world, {"theme": "dark"}, "admin_a")).status_code == 200
    assert (await _stored_settings(world, "proj-a"))["theme"] == "dark"
    assert (await _stored_settings(world, "proj-b"))["theme"] == "matrix"
    assert (await _patch_project(world, {"theme": None}, "admin_b")).status_code == 200
    assert "theme" not in (await _stored_settings(world, "proj-b"))
    assert (await _stored_settings(world, "proj-a"))["theme"] == "dark"


# ---------------------------------------------------------------------------
# GET /setup/branding
# ---------------------------------------------------------------------------

async def test_branding_without_theme_returns_null(world):
    assert (await _branding(world))["theme"] is None


async def test_branding_is_public_and_returns_the_theme(world):
    await _set_settings(world, {"theme": "cyber-human"})
    resp = await world.ac.get(BRANDING)  # sin Authorization
    assert resp.status_code == 200
    assert resp.json()["theme"] == "cyber-human"


async def test_branding_returns_the_legacy_id_as_the_current_one(world):
    await _set_settings(world, {"theme": "dark-dragon"})
    assert (await _branding(world))["theme"] == "crew-dragon"


@pytest.mark.parametrize("stored", [None, "", "neon", 5, True, ["dark"], {"a": 1}])
async def test_branding_garbage_stored_theme_is_null(world, stored):
    await _set_settings(world, {"theme": stored})
    assert (await _branding(world))["theme"] is None


async def test_branding_unreadable_settings_give_null_theme(world):
    await _set_settings(world, "no es json")
    assert (await _branding(world))["theme"] is None


async def test_branding_without_project_returns_null_theme(world):
    await world.exec("UPDATE projects SET is_active = 0")
    assert (await _branding(world))["theme"] is None


# ---------------------------------------------------------------------------
# GET /auth/me
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("user", ROLES)
async def test_me_without_preference_has_null_theme(world, user):
    data = await _me(world, user)
    assert data["preferences"] == {"theme": None}
    assert set(data) == {"user_id", "role", "project_id", "username", "preferences"}


async def test_me_with_a_saved_theme(world):
    await _set_prefs(world, {"theme": "stranger-things"})
    assert (await _me(world))["preferences"] == {"theme": "stranger-things"}


async def test_me_returns_the_legacy_stored_id_as_the_current_one(world):
    await _set_prefs(world, {"theme": "dark-dragon"})
    assert (await _me(world))["preferences"] == {"theme": "crew-dragon"}


@pytest.mark.parametrize("stored", ["no es json", "[]", "5", "null", '{"theme": "neon"}', '{"theme": 5}', '{"theme": null}', "{}"])
async def test_me_tolerates_corrupt_preferences(world, stored):
    await _set_prefs(world, stored)
    assert (await _me(world))["preferences"] == {"theme": None}


async def test_me_reads_the_preferences_of_the_session_user_only(world):
    await _set_prefs(world, {"theme": "dark"}, "client_otro")
    assert (await _me(world, "client_ana"))["preferences"] == {"theme": None}
    assert (await _me(world, "client_otro"))["preferences"] == {"theme": "dark"}


# ---------------------------------------------------------------------------
# PATCH /auth/me/preferences
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("user", ROLES)
async def test_every_role_saves_its_theme(world, user):
    resp = await _put_prefs(world, {"theme": "matrix"}, user)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"preferences": {"theme": "matrix"}}
    assert json.loads(await _stored_prefs(world, user)) == {"theme": "matrix"}
    assert (await _me(world, user))["preferences"] == {"theme": "matrix"}


@pytest.mark.parametrize("value", ALL_THEMES)
async def test_every_valid_theme_can_be_saved(world, value):
    resp = await _put_prefs(world, {"theme": value})
    assert resp.status_code == 200 and resp.json()["preferences"]["theme"] == value


async def test_change_and_remove_the_personal_theme(world):
    assert (await _put_prefs(world, {"theme": "dark"})).status_code == 200
    assert (await _put_prefs(world, {"theme": "dusk"})).json() == {"preferences": {"theme": "dusk"}}
    resp = await _put_prefs(world, {"theme": None})
    assert resp.status_code == 200 and resp.json() == {"preferences": {"theme": None}}
    assert json.loads(await _stored_prefs(world)) == {}
    assert (await _me(world))["preferences"] == {"theme": None}


@pytest.mark.parametrize("value", [None, "", "   "])
async def test_removing_values(world, value):
    await _set_prefs(world, {"theme": "dark"})
    resp = await _put_prefs(world, {"theme": value})
    assert resp.status_code == 200 and resp.json() == {"preferences": {"theme": None}}
    assert json.loads(await _stored_prefs(world)) == {}


async def test_normalizes_case_spaces_and_the_legacy_id(world):
    assert (await _put_prefs(world, {"theme": "  LIGHT-Clean "})).json()["preferences"]["theme"] == "light-clean"
    assert (await _put_prefs(world, {"theme": "dark-dragon"})).json()["preferences"]["theme"] == "crew-dragon"
    assert json.loads(await _stored_prefs(world)) == {"theme": "crew-dragon"}


async def test_missing_key_changes_nothing(world):
    await _set_prefs(world, {"theme": "dark"})
    resp = await _put_prefs(world, {})
    assert resp.status_code == 200 and resp.json() == {"preferences": {"theme": "dark"}}
    assert json.loads(await _stored_prefs(world)) == {"theme": "dark"}


async def test_other_stored_preference_keys_are_kept(world):
    await _set_prefs(world, {"theme": "dark", "futuro": 1})
    assert (await _put_prefs(world, {"theme": "matrix"})).status_code == 200
    assert json.loads(await _stored_prefs(world)) == {"theme": "matrix", "futuro": 1}
    assert (await _put_prefs(world, {"theme": None})).status_code == 200
    assert json.loads(await _stored_prefs(world)) == {"futuro": 1}


async def test_saving_over_corrupt_stored_preferences_recovers(world):
    await _set_prefs(world, "no es json")
    resp = await _put_prefs(world, {"theme": "dusk"})
    assert resp.status_code == 200 and resp.json() == {"preferences": {"theme": "dusk"}}
    assert json.loads(await _stored_prefs(world)) == {"theme": "dusk"}


@pytest.mark.parametrize("value", ["neon", "dark dragon", 5, True, ["dark"], {"a": 1}, 1.5])
async def test_invalid_theme_is_422_with_only_the_code_and_saves_nothing(world, value):
    await _set_prefs(world, {"theme": "dark"})
    resp = await _put_prefs(world, {"theme": value})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"error": {"code": "THEME_INVALID"}}
    assert json.loads(await _stored_prefs(world)) == {"theme": "dark"}


@pytest.mark.parametrize("payload", [[], ["theme"], "dark", 5, None, {"theme": "dark", "extra": 1}, {"language": "es"}, {"role": "admin"}])
async def test_not_an_object_or_unknown_keys_is_422_validation_error(world, payload):
    await _set_prefs(world, {"theme": "light"})
    resp = await _put_prefs(world, payload)
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert json.loads(await _stored_prefs(world)) == {"theme": "light"}


async def test_requires_a_session(world):
    resp = await world.ac.patch(PREFS, json={"theme": "dark"})
    assert resp.status_code == 401
    assert "message" not in resp.json()["error"]


async def test_a_user_never_modifies_another_user_or_project(world):
    assert (await _put_prefs(world, {"theme": "dark"}, "client_ana")).status_code == 200
    for other in ["client_otro", "admin_a", "agent_a", "admin_b", "agent_b", "client_b"]:
        assert json.loads(await _stored_prefs(world, other)) == {}, other
    assert (await _put_prefs(world, {"theme": "matrix"}, "client_b")).status_code == 200
    assert json.loads(await _stored_prefs(world, "client_ana")) == {"theme": "dark"}
    assert json.loads(await _stored_prefs(world, "client_b")) == {"theme": "matrix"}


async def test_a_body_user_id_cannot_target_someone_else(world):
    resp = await _put_prefs(world, {"theme": "dark", "user_id": "client_otro"})
    assert resp.status_code == 422
    assert json.loads(await _stored_prefs(world, "client_otro")) == {}


async def test_personal_theme_does_not_change_the_project_theme(world):
    await _set_settings(world, {"theme": "dusk"})
    assert (await _put_prefs(world, {"theme": "matrix"}, "admin_a")).status_code == 200
    assert (await _branding(world))["theme"] == "dusk"
    assert (await _stored_settings(world))["theme"] == "dusk"


async def test_rate_limit_is_per_user_with_retry_after(world):
    for _ in range(auth.PREFERENCES_MAX_PER_MINUTE):
        assert (await _put_prefs(world, {"theme": "dark"})).status_code == 200
    resp = await _put_prefs(world, {"theme": "dusk"})
    assert resp.status_code == 429
    assert resp.json() == {"error": {"code": "RATE_LIMITED"}}
    assert resp.headers["Retry-After"] == "60"
    assert json.loads(await _stored_prefs(world)) == {"theme": "dark"}
    # otro usuario no se ve afectado
    assert (await _put_prefs(world, {"theme": "dusk"}, "client_otro")).status_code == 200


def test_preferences_queries_are_scoped_by_project_id():
    source = inspect.getsource(auth.update_preferences)
    assert 'project_id: str = scoped["project"]["id"]' in source
    assert 'user_id: str = scoped["user_id"]' in source
    assert "SELECT preferences FROM users WHERE id = ? AND project_id = ?" in source
    assert "UPDATE users SET preferences = ? WHERE id = ? AND project_id = ?" in source
    assert "(user_id, project_id)" in source
    me_source = inspect.getsource(auth.me)
    assert "SELECT username, preferences FROM users WHERE id = ? AND project_id = ?" in me_source


def test_project_theme_patch_goes_through_the_validator():
    source = inspect.getsource(projects.update_project_me)
    assert "theme.check_for_write" in source
    assert "theme.CODE_INVALID" in source
