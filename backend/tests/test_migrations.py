"""
Las migraciones (migrations/*.sql) corren con el runner real (app.database.run_migrations), que las ejecuta todas en
cada arranque y trata "duplicate column name" / "already exists" como ya aplicado.

Cubre:
- Una base nueva: todas corren, y correrlas otra vez no falla.
- Una base que YA tenia aplicadas las anteriores (como la de produccion): al llegar las nuevas se agregan sus columnas
  y los datos existentes se conservan. En particular, la 006 se aplico en algunas bases sin la columna `reason`, que
  agrega la 007: `CREATE TABLE IF NOT EXISTS` no agrega columnas a una tabla existente.
"""
from pathlib import Path

import aiosqlite
import pytest_asyncio

import app.database as database

MIGRATIONS_DIR = Path(database.__file__).resolve().parent.parent / "migrations"


@pytest_asyncio.fixture
async def conn(monkeypatch):
    connection = await aiosqlite.connect(":memory:")

    async def fake_get_db():
        return connection

    monkeypatch.setattr(database, "get_db", fake_get_db)
    yield connection
    await connection.close()


async def _columns(connection, table):
    async with connection.execute(f"PRAGMA table_info({table})") as cur:
        return [row[1] for row in await cur.fetchall()]


async def _apply_until(connection, last_file):
    """Aplica las migraciones en orden hasta `last_file` (inclusive), como si fueran las de un despliegue anterior."""
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        await connection.executescript(path.read_text(encoding="utf-8"))
        if path.name == last_file:
            break
    await connection.commit()


async def test_fresh_database_runs_every_migration_twice(conn):
    await database.run_migrations()
    await database.run_migrations()

    users = await _columns(conn, "users")
    assert {"banned", "banned_until", "banned_at", "banned_by"} <= set(users)
    log = await _columns(conn, "user_bans_log")
    assert {"id", "project_id", "user_id", "email", "username", "action", "until", "actor_id",
            "actor_username", "source", "created_at", "reason"} <= set(log)


async def test_database_with_the_ban_history_but_without_reason_gets_the_column(conn):
    # La base de un despliegue que ya tenia 001 a 006: la tabla del historial existe SIN la columna reason
    await _apply_until(conn, "006_user_bans_log.sql")
    assert "reason" not in await _columns(conn, "user_bans_log")
    await conn.execute("INSERT INTO projects (id, name, slug, api_key) VALUES ('p1', 'P', 'p', 'k')")
    await conn.execute(
        "INSERT INTO user_bans_log (id, project_id, user_id, email, username, action, actor_id, actor_username, source)"
        " VALUES ('e1', 'p1', 'c1', 'ana@x.com', 'ana', 'ban', 'a1', 'boss', 'command')"
    )
    await conn.commit()

    await database.run_migrations()
    await database.run_migrations()  # y volver a correr sigue sin fallar

    assert "reason" in await _columns(conn, "user_bans_log")
    # Los eventos que ya existian se conservan, con motivo vacio
    async with conn.execute("SELECT id, action, reason FROM user_bans_log") as cur:
        assert [tuple(r) for r in await cur.fetchall()] == [("e1", "ban", None)]


async def test_database_from_before_the_bans_gets_every_new_column(conn):
    await _apply_until(conn, "004_support_chats.sql")
    assert "banned" not in await _columns(conn, "users")

    await database.run_migrations()

    assert {"banned", "banned_until", "banned_at", "banned_by"} <= set(await _columns(conn, "users"))
    assert "reason" in await _columns(conn, "user_bans_log")



async def _id_type(connection):
    async with connection.execute("PRAGMA table_info(account_creations)") as cur:
        return {row[1]: row[2] for row in await cur.fetchall()}["id"]


async def test_account_creations_old_autoincrement_table_is_rebuilt_keeping_rows(conn):
    await _apply_until(conn, "010_drop_redundant_direct_index.sql")
    assert await _id_type(conn) == "INTEGER"
    await conn.execute("INSERT INTO account_creations (ip, project_id, user_id, created_at) VALUES ('1.1.1.1', 'p', 'u', '2026-01-01 10:00:00')")
    await conn.execute("INSERT INTO account_creations (ip, created_at) VALUES ('2.2.2.2', '2026-01-02 10:00:00')")
    await conn.commit()

    await database.run_migrations()
    await database.run_migrations()  # idempotente: la segunda vez se omite

    assert await _id_type(conn) == "TEXT"
    async with conn.execute("SELECT id, ip, project_id, user_id, created_at FROM account_creations ORDER BY ip") as cur:
        rows = [tuple(r) for r in await cur.fetchall()]
    assert [r[1:] for r in rows] == [("1.1.1.1", "p", "u", "2026-01-01 10:00:00"), ("2.2.2.2", None, None, "2026-01-02 10:00:00")]
    assert len({r[0] for r in rows}) == 2 and all(len(r[0]) == 32 for r in rows)
    async with conn.execute("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='account_creations'") as cur:
        names = {r[0] for r in await cur.fetchall()}
    assert {"idx_account_creations_ip_created", "idx_account_creations_created"} <= names
    async with conn.execute("SELECT name FROM sqlite_master WHERE name='account_creations_new'") as cur:
        assert await cur.fetchone() is None


async def test_account_creations_fresh_database_is_text_and_accepts_inserts(conn):
    await database.run_migrations()
    await database.run_migrations()
    assert await _id_type(conn) == "TEXT"
    await conn.execute("INSERT INTO account_creations (id, ip) VALUES ('abc', '1.1.1.1')")
    await conn.execute("DELETE FROM account_creations WHERE created_at < datetime('now', '-7 days')")
    await conn.commit()
    async with conn.execute("SELECT id FROM account_creations") as cur:
        assert [r[0] for r in await cur.fetchall()] == ["abc"]


async def test_skip_if_header_skips_script_only_when_query_returns_a_row(conn):
    assert await database._already_applied(conn, "-- skip-if: SELECT 1\nDROP TABLE x;") is True
    assert await database._already_applied(conn, "-- skip-if: SELECT 1 WHERE 0\nDROP TABLE x;") is False
    assert await database._already_applied(conn, "CREATE TABLE a(b);") is False


async def test_maintenance_and_note_color_columns_are_added_to_an_existing_database(conn):
    # b27 y b29: una base que ya tenia hasta la 017 recibe las columnas nuevas y conserva sus datos
    await _apply_until(conn, "017_wallet.sql")
    assert "sessions_valid_after" not in await _columns(conn, "projects")
    assert "color" not in await _columns(conn, "notes")
    await conn.execute("INSERT INTO projects (id, name, slug, api_key) VALUES ('p1', 'P', 'p', 'k')")
    await conn.execute("INSERT INTO users (id, project_id, email, username, password, role) VALUES ('u1', 'p1', 'a@x.com', 'a', 'x', 'client')")
    await conn.execute(
        "INSERT INTO notes (id, project_id, user_id, title, body, position, created_at, updated_at)"
        " VALUES ('n1', 'p1', 'u1', 'T', '', 0, 'x', 'x')"
    )
    await conn.commit()

    await database.run_migrations()
    await database.run_migrations()  # idempotente

    assert {"maintenance_enabled", "maintenance_message", "sessions_valid_after"} <= set(await _columns(conn, "projects"))
    assert "color" in await _columns(conn, "notes")
    async with conn.execute("SELECT maintenance_enabled, maintenance_message, sessions_valid_after FROM projects") as cur:
        assert [tuple(r) for r in await cur.fetchall()] == [(0, None, 0)]
    async with conn.execute("SELECT id, color FROM notes") as cur:
        assert [tuple(r) for r in await cur.fetchall()] == [("n1", None)]


async def test_user_preferences_column_is_added_to_an_existing_database(conn):
    # b37: una base que ya tenia hasta la 020 recibe `users.preferences` y conserva sus filas; los usuarios quedan con '{}'
    await _apply_until(conn, "020_wallet_operations.sql")
    assert "preferences" not in await _columns(conn, "users")
    await conn.execute("INSERT INTO projects (id, name, slug, api_key) VALUES ('p1', 'P', 'p', 'k')")
    await conn.execute("INSERT INTO users (id, project_id, email, username, password, role) VALUES ('u1', 'p1', 'a@x.com', 'a', 'x', 'client')")
    await conn.execute("INSERT INTO users (id, project_id, email, username, password, role) VALUES ('u2', 'p1', 'b@x.com', 'b', 'y', 'admin')")
    await conn.commit()

    await database.run_migrations()
    await database.run_migrations()  # idempotente

    assert "preferences" in await _columns(conn, "users")
    async with conn.execute("SELECT id, email, username, role, preferences FROM users ORDER BY id") as cur:
        assert [tuple(r) for r in await cur.fetchall()] == [
            ("u1", "a@x.com", "a", "client", "{}"),
            ("u2", "b@x.com", "b", "admin", "{}"),
        ]
    async with conn.execute("SELECT name, \"notnull\", dflt_value FROM pragma_table_info('users') WHERE name = 'preferences'") as cur:
        assert [tuple(r) for r in await cur.fetchall()] == [("preferences", 1, "'{}'")]
