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
