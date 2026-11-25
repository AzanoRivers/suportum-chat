import logging
import sqlite3
from typing import Optional

import aiosqlite
from pathlib import Path
from app.config import settings

logger = logging.getLogger("suportum")

_db: Optional[aiosqlite.Connection] = None


async def get_db() -> aiosqlite.Connection:
    global _db
    if _db is None:
        _db = await aiosqlite.connect(settings.DATABASE_URL)
        _db.row_factory = aiosqlite.Row
        await _db.execute("PRAGMA journal_mode=WAL")
        await _db.execute("PRAGMA foreign_keys=ON")
    return _db


async def close_db() -> None:
    global _db
    if _db is not None:
        await _db.close()
        _db = None


_SKIP_IF_PREFIX = "-- skip-if:"


async def _already_applied(db: aiosqlite.Connection, sql: str) -> bool:
    """True si el script declara `-- skip-if: <SELECT>` en su primera linea y la consulta devuelve alguna fila."""
    first_line = sql.lstrip("﻿").splitlines()[0].strip() if sql.strip() else ""
    if not first_line.startswith(_SKIP_IF_PREFIX):
        return False
    async with db.execute(first_line[len(_SKIP_IF_PREFIX):].strip()) as cursor:
        return await cursor.fetchone() is not None


async def run_migrations() -> None:
    """
    Ejecuta todas las migraciones en migrations/*.sql, ordenadas alfabeticamente
    por nombre de archivo. Cada script debe ser idempotente (usar
    "IF NOT EXISTS" en tablas/indices). Si un script contiene una sentencia no
    idempotente (ej. ALTER TABLE ADD COLUMN) que ya fue aplicada en una corrida
    previa, el error se trata como ya aplicado y se continua con el resto.

    Migraciones que reconstruyen una tabla no pueden ser idempotentes en SQL puro. Para eso la primera linea del
    script puede ser `-- skip-if: <SELECT>`: si esa consulta devuelve alguna fila, el script ya esta aplicado y no se
    ejecuta (ver 011_account_creations_uuid.sql).
    """
    db = await get_db()
    migrations_dir = Path(__file__).parent.parent / "migrations"
    for sql_path in sorted(migrations_dir.glob("*.sql")):
        sql = sql_path.read_text(encoding="utf-8")
        if await _already_applied(db, sql):
            logger.info("Migracion %s ya aplicada (skip-if), se omite", sql_path.name)
            continue
        try:
            await db.executescript(sql)
        except sqlite3.OperationalError as exc:
            message = str(exc).lower()
            if "duplicate column name" in message or "already exists" in message:
                logger.info("Migracion %s ya aplicada, se omite", sql_path.name)
                continue
            raise
    await db.commit()
