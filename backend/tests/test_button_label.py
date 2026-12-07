"""
b32: etiqueta del boton de chat en el endpoint publico de marca. Bases temporales via el mundo de pruebas de intake.
"""
import json

import pytest

from app.core import button_label, rate_limit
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

def test_clean_label_rules():
    assert button_label.clean_label("  Ayuda ") == "Ayuda"
    assert button_label.clean_label("a" * 60) == "a" * 60
    for bad in ["", "   ", "a" * 61, "a\nb", "a\tb", "a\x00b", "a<b", "a>b", None, 5, ["x"]]:
        assert button_label.clean_label(bad) is None


def test_check_for_write_outcomes():
    assert button_label.check_for_write("  Chat  ") == (True, "Chat")
    for removing in [None, "", "   "]:
        assert button_label.check_for_write(removing) == (True, None)
    for bad in [5, True, ["x"], {"a": 1}, "a" * 61, "a<b", "a\nb"]:
        assert button_label.check_for_write(bad) == (False, None)


def test_public_value_rules():
    assert button_label.public_value({"button_label": "  Ayuda "}) == "Ayuda"
    assert button_label.public_value({"button_label": "x" * 80}) == "x" * 60
    for absent in [{}, {"button_label": ""}, {"button_label": "   "}, {"button_label": 5}, {"button_label": None}, None, "texto"]:
        assert button_label.public_value(absent) is None


# ---------------------------------------------------------------------------
# GET /setup/branding
# ---------------------------------------------------------------------------

async def test_branding_without_label_returns_null(world):
    assert await _branding(world) == {"logo_url": None, "project_name": "A", "button_label": None, "position": None, "home_title": None, "theme": None, "button_style": None}


async def test_branding_with_label(world):
    await _set_settings(world, {"button_label": "Habla con nosotros", "logo_url": "/uploads/x.webp"})
    data = await _branding(world)
    assert data == {"logo_url": "/uploads/x.webp", "project_name": "A", "button_label": "Habla con nosotros", "position": None, "home_title": None, "theme": None, "button_style": None}


async def test_branding_is_public(world):
    await _set_settings(world, {"button_label": "Ayuda"})
    resp = await world.ac.get(BRANDING)  # sin Authorization
    assert resp.status_code == 200
    assert resp.json()["button_label"] == "Ayuda"


@pytest.mark.parametrize("stored", ["", "   ", "\t\n"])
async def test_branding_empty_or_blank_label_is_null(world, stored):
    await _set_settings(world, {"button_label": stored})
    assert (await _branding(world))["button_label"] is None


async def test_branding_trims_the_label(world):
    await _set_settings(world, {"button_label": "   Ayuda   "})
    assert (await _branding(world))["button_label"] == "Ayuda"


@pytest.mark.parametrize("stored", [5, True, ["x"], {"a": "b"}, None])
async def test_branding_non_string_label_is_null(world, stored):
    await _set_settings(world, {"button_label": stored})
    assert (await _branding(world))["button_label"] is None


async def test_branding_cuts_a_long_stored_label_to_60(world):
    await _set_settings(world, {"button_label": "x" * 100})
    assert (await _branding(world))["button_label"] == "x" * 60


async def test_branding_unreadable_settings_give_null_label(world):
    await _set_settings(world, "no es json")
    assert await _branding(world) == {"logo_url": None, "project_name": "A", "button_label": None, "position": None, "home_title": None, "theme": None, "button_style": None}


async def test_branding_without_project_returns_all_null(world):
    await world.exec("UPDATE projects SET is_active = 0")
    assert await _branding(world) == {"logo_url": None, "project_name": None, "button_label": None, "position": None, "home_title": None, "theme": None, "button_style": None}


# ---------------------------------------------------------------------------
# PATCH /projects/me: validacion de button_label
# ---------------------------------------------------------------------------

async def test_patch_valid_label_is_saved_trimmed_and_read_by_branding(world):
    resp = await _patch(world, {"button_label": "  Ayuda en vivo  "})
    assert resp.status_code == 200, resp.text
    assert resp.json()["settings"]["button_label"] == "Ayuda en vivo"
    assert (await _stored(world))["button_label"] == "Ayuda en vivo"
    assert (await _branding(world))["button_label"] == "Ayuda en vivo"


async def test_patch_label_of_exactly_60_is_valid(world):
    assert (await _patch(world, {"button_label": "a" * 60})).status_code == 200
    assert (await _branding(world))["button_label"] == "a" * 60


async def test_patch_keeps_the_rest_of_settings(world):
    await _set_settings(world, {"logo_url": "/uploads/x.webp", "role_names": {"client": {"es": "Jugador"}}})
    assert (await _patch(world, {"button_label": "Ayuda"})).status_code == 200
    stored = await _stored(world)
    assert stored == {"logo_url": "/uploads/x.webp", "role_names": {"client": {"es": "Jugador"}}, "button_label": "Ayuda"}


@pytest.mark.parametrize(
    "value",
    ["a" * 61, "a<b", "<b>x</b>", "a>b", "a\nb", "a\tb", "a\x00b", "a\x7fb", 5, True, ["x"], {"a": 1}],
)
async def test_patch_invalid_label_is_422_with_only_the_code(world, value):
    await _set_settings(world, {"button_label": "Previa", "otro": 1})
    resp = await _patch(world, {"button_label": value, "otro": 2})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"error": {"code": "BUTTON_LABEL_INVALID"}}
    # nada se guarda, tampoco el resto de settings del mismo PATCH
    assert await _stored(world) == {"button_label": "Previa", "otro": 1}


@pytest.mark.parametrize("value", ["", "   ", None])
async def test_patch_empty_label_removes_it_and_branding_returns_null(world, value):
    await _set_settings(world, {"button_label": "Ayuda", "logo_url": "/uploads/x.webp"})
    resp = await _patch(world, {"button_label": value})
    assert resp.status_code == 200, resp.text
    assert "button_label" not in (await _stored(world))
    assert (await _stored(world))["logo_url"] == "/uploads/x.webp"
    assert (await _branding(world))["button_label"] is None


@pytest.mark.parametrize("user", ["agent_a", "client_ana"])
async def test_only_the_admin_changes_the_label(world, user):
    assert (await _patch(world, {"button_label": "Ayuda"}, user)).status_code == 403
    assert "button_label" not in (await _stored(world))


async def test_patch_requires_a_session(world):
    assert (await world.ac.patch(ME, json={"settings": {"button_label": "X"}})).status_code == 401


async def test_patch_without_label_key_does_not_touch_it(world):
    await _set_settings(world, {"button_label": "Ayuda"})
    assert (await _patch(world, {"wallet_currency": "USD"})).status_code == 200
    assert (await _stored(world))["button_label"] == "Ayuda"
