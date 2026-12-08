"""
b39: correcciones de la revision amplia. Bases y carpetas de subida temporales (mundo de pruebas de intake y tmp_path).

- Un admin no puede borrar archivos de otro proyecto con un `logo_url` ajeno o con `..` (PATCH /projects/me y helper).
- GET /setup/branding devuelve la marca del proyecto de la clave publica, nunca la de otro.
- role_names por PATCH /projects/me deja el mismo evento de auditoria que PUT /projects/role-names.
- La migracion 020 termina completa tras un corte y no cambia una base completa.
"""
import io
import json
from pathlib import Path
from unittest.mock import AsyncMock

import aiosqlite
import pytest
import pytest_asyncio
from PIL import Image

import app.api.v1.projects as projects_module
import app.database as database
from app.config import settings
from app.core import rate_limit, security_events
from app.database import get_db
from intake_world import KEY_A, KEY_B, PA, PB, bearer, world  # noqa: F401  (fixture)

ME = "/api/v1/projects/me"
LOGO = ME + "/logo"
BRANDING = "/api/v1/setup/branding"
ROLE_NAMES = "/api/v1/projects/role-names"
EMPTY_BRANDING = {
    "logo_url": None, "project_name": None, "button_label": None, "position": None,
    "home_title": None, "theme": None, "button_style": None,
}


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    rate_limit._buckets.clear()
    monkeypatch.setattr(projects_module.sio, "emit", AsyncMock())
    yield
    rate_limit._buckets.clear()


def H(world, user="admin_a"):
    return bearer(world.users[user])


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), color=(255, 0, 0)).save(buf, format="PNG")
    return buf.getvalue()


def _branding_file(project_id: str, name: str, content: bytes = b"x") -> Path:
    directory = Path(settings.UPLOAD_DIR) / project_id / "branding"
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / name
    target.write_bytes(content)
    return target


async def _set_settings(world, value, project=PA):
    await world.exec("UPDATE projects SET settings = ? WHERE id = ?", (json.dumps(value), project))


async def _stored(world, project=PA):
    return json.loads((await world.sql("SELECT settings FROM projects WHERE id = ?", (project,)))[0]["settings"])


async def _patch(world, settings_value, user="admin_a"):
    return await world.ac.patch(ME, json={"settings": settings_value}, headers=H(world, user))


# ---------------------------------------------------------------------------
# 1. Un admin no puede borrar archivos de otro proyecto
# ---------------------------------------------------------------------------

async def test_patch_with_the_logo_of_another_project_is_rejected_and_nothing_is_saved_or_deleted(world):
    foreign = _branding_file(PB, "logo-b.webp")
    await _set_settings(world, {"language": "en"})

    resp = await _patch(world, {"logo_url": f"/uploads/{PB}/branding/logo-b.webp", "button_label": "Hola"})
    assert resp.status_code == 422
    assert resp.json() == {"error": {"code": "LOGO_URL_INVALID"}}
    assert foreign.is_file()
    # nada del PATCH se guardo, ni siquiera el otro ajuste enviado en el mismo cuerpo
    assert await _stored(world) == {"language": "en"}

    # y los endpoints de logo, que borran el valor guardado, tampoco llegan a tocar el archivo ajeno
    assert (await world.ac.delete(LOGO, headers=H(world))).status_code == 404
    assert foreign.is_file()


@pytest.mark.parametrize("bad", [
    "/uploads/proj-a/branding/../../proj-b/branding/logo-b.webp",
    "/uploads/proj-a/branding/../logo-b.webp",
    "/uploads/proj-a/branding/..",
    "/uploads/proj-a/branding/..%2Flogo-b.webp",
    "/uploads/proj-a/branding/sub/logo-b.webp",
    "/uploads/proj-a/branding//logo-b.webp",
    "/uploads/proj-a/branding/..\\logo-b.webp",
    "/uploads/proj-a/branding/a b.webp",
    "/uploads/proj-a/branding/.hidden",
    "/uploads/proj-a/branding/",
    "/uploads/proj-a/",
    "/uploads/proj-a-evil/branding/logo-a.webp",
    "/uploads/proj-b/branding/logo-b.webp",
    "/uploads/logo-b.webp",
    "uploads/proj-a/branding/logo-a.webp",
    "http://evil.test/uploads/proj-a/branding/logo-a.webp",
    "",
    5,
    True,
    ["/uploads/proj-a/branding/logo-a.webp"],
    {"url": "/uploads/proj-a/branding/logo-a.webp"},
])
async def test_patch_rejects_every_logo_url_that_is_not_exactly_a_file_of_the_admins_project(world, bad):
    _branding_file(PA, "logo-a.webp")
    foreign = _branding_file(PB, "logo-b.webp")
    await _set_settings(world, {"language": "en"})

    resp = await _patch(world, {"logo_url": bad})
    assert resp.status_code == 422, resp.text
    assert resp.json() == {"error": {"code": "LOGO_URL_INVALID"}}
    assert foreign.is_file()
    assert await _stored(world) == {"language": "en"}


async def test_patch_with_null_removes_the_logo_and_its_file_and_keeps_the_rest(world):
    mine = _branding_file(PA, "logo-a.webp")
    await _set_settings(world, {"logo_url": f"/uploads/{PA}/branding/logo-a.webp", "button_label": "Ayuda"})

    resp = await _patch(world, {"logo_url": None})
    assert resp.status_code == 200, resp.text
    assert "logo_url" not in resp.json()["settings"]
    assert not mine.exists()
    assert await _stored(world) == {"button_label": "Ayuda"}
    # idempotente: sin logo, null no falla
    assert (await _patch(world, {"logo_url": None})).status_code == 200


async def test_patch_with_null_never_deletes_a_foreign_file_even_if_the_stored_value_points_at_it(world):
    foreign = _branding_file(PB, "logo-b.webp")
    # valor envenenado guardado antes del arreglo
    await _set_settings(world, {"logo_url": f"/uploads/{PB}/branding/logo-b.webp"})

    resp = await _patch(world, {"logo_url": None})
    assert resp.status_code == 200
    assert foreign.is_file()
    assert await _stored(world) == {}


async def test_uploaded_logo_flow_still_works_with_the_path_the_upload_returned(world):
    resp = await world.ac.post(LOGO, files={"file": ("logo.png", _png(), "image/png")}, headers=H(world))
    assert resp.status_code == 200, resp.text
    url = resp.json()["logo_url"]
    assert url.startswith(f"/uploads/{PA}/branding/")
    assert (Path(settings.UPLOAD_DIR) / url[len("/uploads/"):]).is_file()

    # el front lo reenvia en el PATCH tras subir: sigue valido y no borra el archivo
    resp = await _patch(world, {"logo_url": url, "button_label": "Ayuda"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["settings"]["logo_url"] == url
    assert (Path(settings.UPLOAD_DIR) / url[len("/uploads/"):]).is_file()

    resp = await world.ac.delete(LOGO, headers=H(world))
    assert resp.status_code == 200 and resp.json() == {"logo_url": None}
    assert not (Path(settings.UPLOAD_DIR) / url[len("/uploads/"):]).exists()


async def test_patch_accepts_another_existing_file_of_the_same_project_but_not_a_missing_one(world):
    await _set_settings(world, {"logo_url": f"/uploads/{PA}/branding/logo-a.webp"})
    _branding_file(PA, "logo-a.webp")
    _branding_file(PA, "logo-new.webp")

    assert (await _patch(world, {"logo_url": f"/uploads/{PA}/branding/logo-missing.webp"})).status_code == 422
    resp = await _patch(world, {"logo_url": f"/uploads/{PA}/branding/logo-new.webp"})
    assert resp.status_code == 200
    assert (await _stored(world))["logo_url"] == f"/uploads/{PA}/branding/logo-new.webp"


async def test_upload_and_delete_endpoints_never_remove_a_foreign_file_pointed_by_the_stored_value(world):
    foreign = _branding_file(PB, "logo-b.webp")
    await _set_settings(world, {"logo_url": f"/uploads/{PB}/branding/logo-b.webp"})

    resp = await world.ac.post(LOGO, files={"file": ("logo.png", _png(), "image/png")}, headers=H(world))
    assert resp.status_code == 200
    assert foreign.is_file()

    await _set_settings(world, {"logo_url": f"/uploads/{PB}/branding/logo-b.webp"})
    assert (await world.ac.delete(LOGO, headers=H(world))).status_code == 200
    assert foreign.is_file()
    assert "logo_url" not in await _stored(world)


def test_delete_helper_requires_the_callers_branding_prefix(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(tmp_path))
    mine = _branding_file("proj-a", "logo.webp")
    other = _branding_file("proj-b", "logo.webp")
    evil_neighbour = _branding_file("proj-a-evil", "logo.webp")
    chat_file = tmp_path / "proj-a" / "chat"
    chat_file.mkdir(parents=True)
    (chat_file / "photo.webp").write_bytes(b"x")
    outside = tmp_path.parent / "outside-b39.txt"
    outside.write_bytes(b"x")
    try:
        for url in [
            "/uploads/proj-b/branding/logo.webp",
            "/uploads/proj-a-evil/branding/logo.webp",
            "/uploads/proj-a/chat/photo.webp",
            "/uploads/proj-a/branding/../../proj-b/branding/logo.webp",
            "/uploads/proj-a/branding/../../../outside-b39.txt",
            "/uploads/../outside-b39.txt",
            "/uploads/",
            "",
        ]:
            projects_module._delete_logo_file(url, "proj-a")
        assert other.is_file() and evil_neighbour.is_file() and outside.is_file()
        assert (chat_file / "photo.webp").is_file() and mine.is_file()

        projects_module._delete_logo_file("/uploads/proj-a/branding/logo.webp", "proj-a")
        assert not mine.exists() and other.is_file()
        # borrar de nuevo un archivo que ya no existe no rompe
        projects_module._delete_logo_file("/uploads/proj-a/branding/logo.webp", "proj-a")
    finally:
        outside.unlink()


# ---------------------------------------------------------------------------
# 2. GET /setup/branding por clave publica
# ---------------------------------------------------------------------------

async def _brand(world, key=None):
    resp = await world.ac.get(BRANDING, params={"api_key": key} if key is not None else None)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_each_key_sees_only_its_own_brand(world):
    await _set_settings(world, {"logo_url": f"/uploads/{PA}/branding/a.webp", "button_label": "Ayuda A", "theme": "dark"}, PA)
    await _set_settings(world, {"logo_url": f"/uploads/{PB}/branding/b.webp", "button_label": "Help B", "position": "top-left"}, PB)

    a = await _brand(world, KEY_A)
    b = await _brand(world, KEY_B)
    assert a["project_name"] == "A" and a["logo_url"] == f"/uploads/{PA}/branding/a.webp" and a["button_label"] == "Ayuda A"
    assert a["theme"] == "dark" and a["position"] is None
    assert b["project_name"] == "B" and b["logo_url"] == f"/uploads/{PB}/branding/b.webp" and b["button_label"] == "Help B"
    assert b["position"] == "top-left" and b["theme"] is None
    assert set(a) == set(b) == set(EMPTY_BRANDING)


async def test_without_a_key_the_oldest_active_project_is_returned_deterministically(world):
    await world.exec("UPDATE projects SET created_at = '2026-02-01T00:00:00Z' WHERE id = ?", (PA,))
    await world.exec("UPDATE projects SET created_at = '2026-01-01T00:00:00Z' WHERE id = ?", (PB,))
    for _ in range(3):
        assert (await _brand(world))["project_name"] == "B"

    # mismo created_at: desempata el id
    await world.exec("UPDATE projects SET created_at = '2026-01-01T00:00:00Z'")
    for _ in range(3):
        assert (await _brand(world))["project_name"] == "A"

    # un proyecto inactivo no cuenta
    await world.exec("UPDATE projects SET is_active = 0 WHERE id = ?", (PA,))
    assert (await _brand(world))["project_name"] == "B"


async def test_unknown_and_inactive_keys_give_the_same_empty_shape(world):
    await world.exec("UPDATE projects SET is_active = 0 WHERE id = ?", (PB,))
    unknown = await _brand(world, "sproj_does_not_exist")
    inactive = await _brand(world, KEY_B)
    assert unknown == inactive == EMPTY_BRANDING
    # y nunca cae a la marca de otro proyecto activo
    assert (await _brand(world, KEY_A))["project_name"] == "A"


async def test_branding_by_key_is_public_and_leaks_nothing_more(world):
    resp = await world.ac.get(BRANDING, params={"api_key": KEY_A})
    assert resp.status_code == 200
    assert set(resp.json()) == set(EMPTY_BRANDING)
    assert KEY_A not in resp.text and PA not in resp.text


# ---------------------------------------------------------------------------
# 3. role_names por PATCH /projects/me deja el mismo evento que PUT
# ---------------------------------------------------------------------------

async def _events(kind):
    db = await get_db()
    return await security_events.list_events(db, kind=kind)


async def test_patch_role_names_records_the_same_event_as_put(world):
    resp = await _patch(world, {"role_names": {"client": {"es": "Jugador", "en": "Player"}, "agent": {"es": "Secreto"}}})
    assert resp.status_code == 200, resp.text
    resp = await world.ac.put(ROLE_NAMES, json={"client": {"es": "Otro"}}, headers=H(world, "admin_b"))
    assert resp.status_code == 200

    events = await _events(security_events.KIND_ROLE_NAMES_CHANGED)
    by_project = {e["project_id"]: e for e in events}
    assert by_project[PA]["payload"] == {"user_id": "admin_a", "roles": ["client", "agent"], "languages": ["es", "en"]}
    assert by_project[PB]["payload"] == {"user_id": "admin_b", "roles": ["client"], "languages": ["es"]}
    assert "Secreto" not in json.dumps(events) and "Jugador" not in json.dumps(events)


async def test_patch_role_names_records_only_real_changes(world):
    await _patch(world, {"role_names": {"client": {"es": "Jugador"}}})
    assert len(await _events(security_events.KIND_ROLE_NAMES_CHANGED)) == 1

    # mismo valor: sin cambio real, sin evento
    await _patch(world, {"role_names": {"client": {"es": "Jugador"}}})
    # otro ajuste que no toca los nombres: sin evento
    await _patch(world, {"button_label": "Ayuda"})
    assert len(await _events(security_events.KIND_ROLE_NAMES_CHANGED)) == 1

    # cambio parcial: solo el rol y el idioma que cambian
    await _patch(world, {"role_names": {"client": {"es": "Jugador", "en": "Player"}}})
    events = await _events(security_events.KIND_ROLE_NAMES_CHANGED)
    assert len(events) == 2
    assert sorted(len(e["payload"]["languages"]) for e in events) == [1, 1]
    assert {json.dumps(e["payload"], sort_keys=True) for e in events} == {
        json.dumps({"user_id": "admin_a", "roles": ["client"], "languages": ["es"]}, sort_keys=True),
        json.dumps({"user_id": "admin_a", "roles": ["client"], "languages": ["en"]}, sort_keys=True),
    }


async def test_patch_role_names_null_clears_names_with_a_changed_event_and_a_rejected_patch_leaves_none(world):
    await _patch(world, {"role_names": {"agent": {"en": "Booster"}}})
    resp = await _patch(world, {"role_names": None})
    assert resp.status_code == 200
    events = await _events(security_events.KIND_ROLE_NAMES_CHANGED)
    assert len(events) == 2
    assert {"user_id": "admin_a", "roles": ["agent"], "languages": ["en"]} in [e["payload"] for e in events]

    bad = await _patch(world, {"role_names": {"client": "texto suelto"}})
    assert bad.status_code == 400
    assert len(await _events(security_events.KIND_ROLE_NAMES_CHANGED)) == 2


# ---------------------------------------------------------------------------
# 4. Migracion 020 atomica ante un corte
# ---------------------------------------------------------------------------

MIGRATIONS_DIR = Path(database.__file__).resolve().parent.parent / "migrations"
WALLET_NEW_COLUMNS = ["operation", "transfer_id", "counterparty_id"]
WALLET_INDEX = "idx_wallet_entries_transfer"


@pytest_asyncio.fixture
async def conn(monkeypatch):
    connection = await aiosqlite.connect(":memory:")

    async def fake_get_db():
        return connection

    monkeypatch.setattr(database, "get_db", fake_get_db)
    yield connection
    await connection.close()


async def _apply_until_019(connection):
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        if path.name >= "020":
            break
        await connection.executescript(path.read_text(encoding="utf-8"))
    await connection.commit()


async def _wallet_columns(connection):
    async with connection.execute("PRAGMA table_info(wallet_entries)") as cur:
        return [(row[1], row[2], row[3], row[4], row[5]) for row in await cur.fetchall()]


async def _wallet_indexes(connection):
    async with connection.execute("PRAGMA index_list(wallet_entries)") as cur:
        return sorted(row[1] for row in await cur.fetchall())


async def _wallet_rows(connection):
    async with connection.execute("SELECT id, amount FROM wallet_entries ORDER BY id") as cur:
        return [tuple(r) for r in await cur.fetchall()]


async def _seed_wallet_row(connection):
    await connection.execute("INSERT INTO projects (id, name, slug, api_key) VALUES ('p1', 'P', 'p', 'k')")
    await connection.execute(
        "INSERT INTO wallet_entries (id, project_id, user_id, kind, amount, currency, concept, source, created_by, created_at)"
        " VALUES ('w1', 'p1', 'u1', 'asset', 500, 'USD', 'x', 'admin', 'a1', '2026-01-01T00:00:00Z')"
    )
    await connection.commit()


async def _reference_schema():
    """Esquema final de wallet_entries tras correr todo en una base nueva."""
    reference = await aiosqlite.connect(":memory:")
    try:
        for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
            await reference.executescript(path.read_text(encoding="utf-8"))
        return await _wallet_columns(reference), await _wallet_indexes(reference)
    finally:
        await reference.close()


async def test_migration_020_is_split_into_one_block_per_statement():
    sql = (MIGRATIONS_DIR / "020_wallet_operations.sql").read_text(encoding="utf-8")
    blocks = database.split_skip_if_blocks(sql)
    assert len(blocks) == 4
    assert all(block.splitlines()[0].startswith("-- skip-if:") for block in blocks)
    assert [("ADD COLUMN " + c) in block for c, block in zip(WALLET_NEW_COLUMNS, blocks)] == [True, True, True]
    assert "CREATE INDEX" in blocks[3] and WALLET_INDEX in blocks[3]
    assert chr(0x2014) not in sql


def test_split_keeps_single_header_scripts_whole_and_splits_each_skip_if_line():
    single = "-- skip-if: SELECT 1\n-- comentario\nCREATE TABLE t (a INTEGER);\nCREATE TABLE u (a INTEGER);\n"
    assert database.split_skip_if_blocks(single) == [single]
    no_header = "CREATE TABLE t (a INTEGER);\n"
    assert database.split_skip_if_blocks(no_header) == [no_header]
    multi = "-- skip-if: SELECT 1\nA;\n-- skip-if: SELECT 2\nB;\n"
    assert database.split_skip_if_blocks(multi) == ["-- skip-if: SELECT 1\nA;\n", "-- skip-if: SELECT 2\nB;\n"]
    # texto antes del primer skip-if: bloque sin condicion
    lead = "CREATE TABLE t (a INTEGER);\n-- skip-if: SELECT 2\nB;\n"
    assert database.split_skip_if_blocks(lead) == ["CREATE TABLE t (a INTEGER);\n", "-- skip-if: SELECT 2\nB;\n"]
    # con BOM
    assert database.split_skip_if_blocks(chr(0xFEFF) + single) == [single]
    assert database.split_skip_if_blocks("") == [""]


@pytest.mark.parametrize("already", [
    ["operation"],
    ["operation", "transfer_id"],
    ["operation", "transfer_id", "counterparty_id"],
])
async def test_a_partial_020_finishes_complete_and_keeps_the_data(conn, already):
    await _apply_until_019(conn)
    await _seed_wallet_row(conn)
    # el proceso murio despues de agregar solo las primeras columnas (sin indice)
    for column in already:
        await conn.execute(f"ALTER TABLE wallet_entries ADD COLUMN {column} TEXT")
    await conn.commit()

    await database.run_migrations()

    columns = [c[0] for c in await _wallet_columns(conn)]
    for column in WALLET_NEW_COLUMNS:
        assert columns.count(column) == 1
    assert WALLET_INDEX in await _wallet_indexes(conn)
    assert await _wallet_rows(conn) == [("w1", 500)]
    assert (await _reference_schema()) == (await _wallet_columns(conn), await _wallet_indexes(conn))


async def test_a_database_that_never_had_020_gets_everything_and_a_complete_one_does_not_change(conn):
    await _apply_until_019(conn)
    await _seed_wallet_row(conn)
    assert "operation" not in [c[0] for c in await _wallet_columns(conn)]

    await database.run_migrations()
    after_first = (await _wallet_columns(conn), await _wallet_indexes(conn))
    assert (await _reference_schema()) == after_first

    # ejecutar de nuevo (cada arranque) no falla ni cambia nada, ni los datos
    await database.run_migrations()
    await database.run_migrations()
    assert (await _wallet_columns(conn), await _wallet_indexes(conn)) == after_first
    assert await _wallet_rows(conn) == [("w1", 500)]


async def test_a_database_with_020_applied_the_old_way_is_left_untouched(conn):
    await _apply_until_019(conn)
    # la 020 de antes: tres ALTER y el indice, sin ninguna marca propia
    await conn.executescript(
        "ALTER TABLE wallet_entries ADD COLUMN operation TEXT;"
        "ALTER TABLE wallet_entries ADD COLUMN transfer_id TEXT;"
        "ALTER TABLE wallet_entries ADD COLUMN counterparty_id TEXT;"
        "CREATE INDEX IF NOT EXISTS idx_wallet_entries_transfer ON wallet_entries(project_id, transfer_id);"
    )
    await conn.commit()
    before = (await _wallet_columns(conn), await _wallet_indexes(conn))

    await database.run_migrations()
    await database.run_migrations()
    assert (await _wallet_columns(conn), await _wallet_indexes(conn)) == before
