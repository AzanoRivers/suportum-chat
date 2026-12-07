"""
b33: posicion por defecto del boton de chat en el endpoint publico de marca. Bases temporales via el mundo de pruebas de intake.
"""
import json

import pytest

from app.core import button_position, rate_limit
from intake_world import bearer, world  # noqa: F401  (fixture)

BRANDING = "/api/v1/setup/branding"
ME = "/api/v1/projects/me"
VALID = ["bottom-right", "bottom-left", "top-right", "top-left"]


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

def test_clean_position_rules():
    for value in VALID:
        assert button_position.clean_position(value) == value
    assert button_position.clean_position("  Top-LEFT ") == "top-left"
    for bad in ["", "   ", "center", "right", "bottom_right", "bottom right", "bottom-right-2", None, 5, True, ["top-left"]]:
        assert button_position.clean_position(bad) is None


def test_check_for_write_outcomes():
    assert button_position.check_for_write("  Bottom-Left  ") == (True, "bottom-left")
    for removing in [None, "", "   "]:
        assert button_position.check_for_write(removing) == (True, None)
    for bad in [5, True, ["top-left"], {"a": 1}, "center", "bottom_right", "top"]:
        assert button_position.check_for_write(bad) == (False, None)


def test_public_value_rules():
    assert button_position.public_value({"position": "  TOP-right "}) == "top-right"
    for absent in [{}, {"position": ""}, {"position": "   "}, {"position": 5}, {"position": None}, {"position": "middle"}, None, "texto"]:
        assert button_position.public_value(absent) is None


def test_apply_to_settings_keeps_the_rest():
    current = {"logo_url": "/x", "position": "top-left"}
    assert button_position.apply_to_settings(current, "bottom-right") == {"logo_url": "/x", "position": "bottom-right"}
    assert button_position.apply_to_settings(current, None) == {"logo_url": "/x"}
    assert current == {"logo_url": "/x", "position": "top-left"}


# ---------------------------------------------------------------------------
# GET /setup/branding
# ---------------------------------------------------------------------------

async def test_branding_without_position_returns_null(world):
    assert await _branding(world) == {"logo_url": None, "project_name": "A", "button_label": None, "position": None, "home_title": None, "theme": None, "button_style": None}


@pytest.mark.parametrize("value", VALID)
async def test_branding_with_each_valid_position(world, value):
    await _set_settings(world, {"position": value})
    assert (await _branding(world))["position"] == value


@pytest.mark.parametrize("stored,expected", [("TOP-LEFT", "top-left"), ("  bottom-right  ", "bottom-right"), (" Top-Right", "top-right")])
async def test_branding_normalizes_case_and_spaces(world, stored, expected):
    await _set_settings(world, {"position": stored})
    assert (await _branding(world))["position"] == expected


@pytest.mark.parametrize("stored", ["", "   ", "center", "bottom_right", "right", "bottom-right!", 5, True, ["top-left"], {"a": "b"}, None])
async def test_branding_invalid_stored_position_is_null(world, stored):
    await _set_settings(world, {"position": stored})
    assert (await _branding(world))["position"] is None


async def test_branding_is_public_and_keeps_existing_fields(world):
    await _set_settings(world, {"position": "top-left", "button_label": "Ayuda", "logo_url": "/uploads/x.webp"})
    resp = await world.ac.get(BRANDING)  # sin Authorization
    assert resp.status_code == 200
    assert resp.json() == {"logo_url": "/uploads/x.webp", "project_name": "A", "button_label": "Ayuda", "position": "top-left", "home_title": None, "theme": None, "button_style": None}


async def test_branding_unreadable_settings_give_null_position(world):
    await _set_settings(world, "no es json")
    assert await _branding(world) == {"logo_url": None, "project_name": "A", "button_label": None, "position": None, "home_title": None, "theme": None, "button_style": None}


async def test_branding_without_project_returns_all_null(world):
    await world.exec("UPDATE projects SET is_active = 0")
    assert await _branding(world) == {"logo_url": None, "project_name": None, "button_label": None, "position": None, "home_title": None, "theme": None, "button_style": None}


# ---------------------------------------------------------------------------
# PATCH /projects/me: validacion de position
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("value", VALID)
async def test_patch_valid_position_is_saved_and_read_by_branding(world, value):
    resp = await _patch(world, {"position": value})
    assert resp.status_code == 200, resp.text
    assert resp.json()["settings"]["position"] == value
    assert (await _stored(world))["position"] == value
    assert (await _branding(world))["position"] == value


async def test_patch_position_is_saved_normalized(world):
    resp = await _patch(world, {"position": "  TOP-Left  "})
    assert resp.status_code == 200, resp.text
    assert (await _stored(world))["position"] == "top-left"
    assert (await _branding(world))["position"] == "top-left"


async def test_patch_keeps_the_rest_of_settings(world):
    await _set_settings(world, {"logo_url": "/uploads/x.webp", "button_label": "Ayuda"})
    assert (await _patch(world, {"position": "bottom-left"})).status_code == 200
    assert await _stored(world) == {"logo_url": "/uploads/x.webp", "button_label": "Ayuda", "position": "bottom-left"}


@pytest.mark.parametrize("value", ["center", "bottom_right", "bottom right", "top", "<b>", "bottom-right x", 5, True, ["top-left"], {"a": 1}])
async def test_patch_invalid_position_is_422_with_only_the_code(world, value):
    await _set_settings(world, {"position": "top-right", "otro": 1})
    resp = await _patch(world, {"position": value, "otro": 2})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"error": {"code": "POSITION_INVALID"}}
    # nada se guarda, tampoco el resto de settings del mismo PATCH
    assert await _stored(world) == {"position": "top-right", "otro": 1}


async def test_patch_invalid_position_blocks_a_valid_label_in_the_same_patch(world):
    await _set_settings(world, {"button_label": "Previa"})
    resp = await _patch(world, {"position": "center", "button_label": "Nueva"})
    assert resp.status_code == 422
    assert (await _stored(world)) == {"button_label": "Previa"}


@pytest.mark.parametrize("value", ["", "   ", None])
async def test_patch_empty_position_removes_it_and_branding_returns_null(world, value):
    await _set_settings(world, {"position": "top-left", "logo_url": "/uploads/x.webp"})
    resp = await _patch(world, {"position": value})
    assert resp.status_code == 200, resp.text
    assert "position" not in (await _stored(world))
    assert (await _stored(world))["logo_url"] == "/uploads/x.webp"
    assert (await _branding(world))["position"] is None


@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_changes_the_position(world, user):
    assert (await _patch(world, {"position": "top-left"}, user)).status_code == 403
    assert "position" not in (await _stored(world))


async def test_patch_requires_a_session(world):
    assert (await world.ac.patch(ME, json={"settings": {"position": "top-left"}})).status_code == 401


async def test_patch_without_position_key_does_not_touch_it(world):
    await _set_settings(world, {"position": "top-left"})
    assert (await _patch(world, {"wallet_currency": "USD"})).status_code == 200
    assert (await _stored(world))["position"] == "top-left"


async def test_invalid_position_already_stored_does_not_break_a_patch_without_it(world):
    await _set_settings(world, {"position": "center"})
    assert (await _patch(world, {"button_label": "Ayuda"})).status_code == 200
    assert (await _branding(world))["position"] is None
