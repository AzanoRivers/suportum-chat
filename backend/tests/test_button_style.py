"""
b38: estilo por defecto del boton flotante del chat (settings.button_style, publico en /setup/branding). Bases temporales via el
mundo de pruebas de intake.
"""
import inspect
import json

import pytest

from app.api.v1 import projects, setup
from app.core import button_style, rate_limit
from intake_world import bearer, world  # noqa: F401  (fixture)

BRANDING = "/api/v1/setup/branding"
PROJECT_ME = "/api/v1/projects/me"
ALL_STYLES = ["beacon", "dot", "outline", "pill", "neon", "glass", "hex", "radar", "bubble"]


@pytest.fixture(autouse=True)
def _clean():
    rate_limit._buckets.clear()
    yield
    rate_limit._buckets.clear()


async def _set_settings(world, value, project="proj-a"):
    raw = value if isinstance(value, str) else json.dumps(value)
    await world.exec("UPDATE projects SET settings = ? WHERE id = ?", (raw, project))


async def _stored(world, project="proj-a"):
    return json.loads((await world.sql("SELECT settings FROM projects WHERE id = ?", (project,)))[0]["settings"])


async def _branding(world):
    resp = await world.ac.get(BRANDING)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _patch(world, settings_value, user="admin_a"):
    return await world.ac.patch(PROJECT_ME, json={"settings": settings_value}, headers=bearer(world.users[user]))


# ---------------------------------------------------------------------------
# Modulo
# ---------------------------------------------------------------------------

def test_constants():
    assert button_style.SETTINGS_KEY == "button_style"
    assert button_style.CODE_INVALID == "BUTTON_STYLE_INVALID"
    assert list(button_style.VALID_STYLES) == ALL_STYLES


@pytest.mark.parametrize("value", ALL_STYLES)
def test_every_valid_style_is_accepted(value):
    assert button_style.clean_style(value) == value
    assert button_style.check_for_write(value) == (True, value)


def test_clean_style_normalizes_case_and_spaces():
    assert button_style.clean_style("  NEON ") == "neon"
    assert button_style.clean_style("Glass") == "glass"
    assert button_style.check_for_write("  Bubble  ") == (True, "bubble")


@pytest.mark.parametrize("bad", ["", "   ", "square", "pill-2", "be acon", "beacon;", "<b>", None, 5, True, ["pill"], {"a": 1}])
def test_clean_style_rejects_unknown_and_non_text(bad):
    assert button_style.clean_style(bad) is None


@pytest.mark.parametrize("removing", [None, "", "   ", "\t"])
def test_check_for_write_removing_values(removing):
    assert button_style.check_for_write(removing) == (True, None)


@pytest.mark.parametrize("bad", ["square", "pill-2", 5, True, ["pill"], {"a": 1}, 1.5])
def test_check_for_write_invalid_values(bad):
    assert button_style.check_for_write(bad) == (False, None)


def test_apply_to_settings_replaces_or_removes_and_keeps_the_rest():
    current = {"logo_url": "/x", "button_style": "dot"}
    assert button_style.apply_to_settings(current, "neon") == {"logo_url": "/x", "button_style": "neon"}
    assert button_style.apply_to_settings(current, None) == {"logo_url": "/x"}
    assert button_style.apply_to_settings({"a": 1}, "hex") == {"a": 1, "button_style": "hex"}
    assert current == {"logo_url": "/x", "button_style": "dot"}


def test_public_value_rules():
    assert button_style.public_value({"button_style": "pill"}) == "pill"
    assert button_style.public_value({"button_style": " RADAR "}) == "radar"


def test_public_value_with_garbage_stored():
    for value in [
        {}, None, "texto", 5, [],
        {"button_style": None}, {"button_style": ""}, {"button_style": "square"}, {"button_style": 5}, {"button_style": ["pill"]},
        {"button_style": {}},
    ]:
        assert button_style.public_value(value) is None, value


# ---------------------------------------------------------------------------
# PATCH /projects/me
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("value", ALL_STYLES)
async def test_patch_saves_every_style_and_branding_reads_it(world, value):
    resp = await _patch(world, {"button_style": value})
    assert resp.status_code == 200, resp.text
    assert resp.json()["settings"]["button_style"] == value
    assert (await _stored(world))["button_style"] == value
    assert (await _branding(world))["button_style"] == value


async def test_patch_changes_and_removes_the_style(world):
    assert (await _patch(world, {"button_style": "dot"})).status_code == 200
    assert (await _patch(world, {"button_style": "glass"})).status_code == 200
    assert (await _branding(world))["button_style"] == "glass"
    resp = await _patch(world, {"button_style": None})
    assert resp.status_code == 200
    assert "button_style" not in (await _stored(world))
    assert (await _branding(world))["button_style"] is None


@pytest.mark.parametrize("value", [None, "", "   "])
async def test_patch_removing_values_drop_the_key(world, value):
    await _set_settings(world, {"button_style": "pill", "logo_url": "/uploads/x.webp"})
    assert (await _patch(world, {"button_style": value})).status_code == 200
    stored = await _stored(world)
    assert "button_style" not in stored and stored["logo_url"] == "/uploads/x.webp"


async def test_patch_normalizes_case_and_spaces(world):
    assert (await _patch(world, {"button_style": "  HEX "})).status_code == 200
    assert (await _stored(world))["button_style"] == "hex"
    assert (await _branding(world))["button_style"] == "hex"


@pytest.mark.parametrize("value", ["square", "pill-2", "<b>", 5, True, ["pill"], {"a": 1}, 1.5])
async def test_patch_invalid_style_is_422_with_only_the_code_and_saves_nothing(world, value):
    await _set_settings(world, {"button_style": "dot", "otro": 1})
    resp = await _patch(world, {"button_style": value, "otro": 2})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"error": {"code": "BUTTON_STYLE_INVALID"}}
    assert await _stored(world) == {"button_style": "dot", "otro": 1}


async def test_patch_invalid_style_blocks_other_valid_settings_in_the_same_patch(world):
    await _set_settings(world, {"button_label": "Ayuda"})
    resp = await _patch(world, {"button_style": "square", "button_label": "Nueva", "position": "top-left", "theme": "dark"})
    assert resp.status_code == 422
    assert await _stored(world) == {"button_label": "Ayuda"}


async def test_patch_keeps_the_rest_of_settings(world):
    await _set_settings(
        world,
        {"logo_url": "/uploads/x.webp", "button_label": "Ayuda", "position": "top-left", "home_title": {"es": "Hola"}, "theme": "dark"},
    )
    assert (await _patch(world, {"button_style": "neon"})).status_code == 200
    assert await _stored(world) == {
        "logo_url": "/uploads/x.webp", "button_label": "Ayuda", "position": "top-left", "home_title": {"es": "Hola"},
        "theme": "dark", "button_style": "neon",
    }


async def test_patch_without_the_key_does_not_touch_it(world):
    await _set_settings(world, {"button_style": "radar"})
    assert (await _patch(world, {"wallet_currency": "USD"})).status_code == 200
    assert (await _stored(world))["button_style"] == "radar"


async def test_invalid_style_already_stored_does_not_break_a_patch_without_it(world):
    await _set_settings(world, {"button_style": "square"})
    assert (await _patch(world, {"button_label": "Ayuda"})).status_code == 200
    assert (await _branding(world))["button_style"] is None


@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_changes_the_style(world, user):
    assert (await _patch(world, {"button_style": "dot"}, user)).status_code == 403
    assert "button_style" not in (await _stored(world))


async def test_patch_requires_a_session(world):
    assert (await world.ac.patch(PROJECT_ME, json={"settings": {"button_style": "dot"}})).status_code == 401


async def test_style_does_not_touch_the_other_project(world):
    await _set_settings(world, {"button_style": "radar"}, project="proj-b")
    assert (await _patch(world, {"button_style": "dot"}, "admin_a")).status_code == 200
    assert (await _stored(world, "proj-a"))["button_style"] == "dot"
    assert (await _stored(world, "proj-b"))["button_style"] == "radar"
    assert (await _patch(world, {"button_style": None}, "admin_b")).status_code == 200
    assert "button_style" not in (await _stored(world, "proj-b"))
    assert (await _stored(world, "proj-a"))["button_style"] == "dot"


# ---------------------------------------------------------------------------
# GET /setup/branding
# ---------------------------------------------------------------------------

async def test_branding_without_style_returns_null(world):
    assert (await _branding(world))["button_style"] is None


async def test_branding_is_public_and_returns_the_style(world):
    await _set_settings(world, {"button_style": "bubble"})
    resp = await world.ac.get(BRANDING)  # sin Authorization
    assert resp.status_code == 200
    assert resp.json()["button_style"] == "bubble"


async def test_branding_normalizes_a_stored_value(world):
    await _set_settings(world, {"button_style": " Outline "})
    assert (await _branding(world))["button_style"] == "outline"


@pytest.mark.parametrize("stored", [None, "", "square", 5, True, ["pill"], {"a": 1}])
async def test_branding_garbage_stored_style_is_null(world, stored):
    await _set_settings(world, {"button_style": stored})
    assert (await _branding(world))["button_style"] is None


async def test_branding_unreadable_settings_give_null_style(world):
    await _set_settings(world, "no es json")
    assert (await _branding(world))["button_style"] is None


async def test_branding_without_project_returns_null_style(world):
    await world.exec("UPDATE projects SET is_active = 0")
    assert await _branding(world) == {
        "logo_url": None, "project_name": None, "button_label": None, "position": None, "home_title": None, "theme": None,
        "button_style": None,
    }


async def test_branding_exact_shape_with_a_style(world):
    await _set_settings(world, {"button_style": "glass", "theme": "dark"})
    assert await _branding(world) == {
        "logo_url": None, "project_name": "A", "button_label": None, "position": None, "home_title": None, "theme": "dark",
        "button_style": "glass",
    }


# ---------------------------------------------------------------------------
# Estatica
# ---------------------------------------------------------------------------

def test_project_patch_goes_through_the_validator_and_is_scoped_by_project_id():
    source = inspect.getsource(projects.update_project_me)
    assert "button_style.check_for_write" in source
    assert "button_style.CODE_INVALID" in source
    assert 'project_id: str = scoped["project"]["id"]' in source
    assert "WHERE id = ? AND is_active = 1" in source
    assert "(project_id,)" in source
    assert 'f"UPDATE projects SET {set_clause} WHERE id = ?"' in source
    assert "params = list(update_fields.values()) + [project_id]" in source


def test_branding_reads_the_style_through_the_public_helper():
    source = inspect.getsource(setup.get_public_branding)
    assert "button_style.public_value(parsed)" in source
