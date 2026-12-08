import logging
import sqlite3
import unicodedata
from typing import Any, List, Optional

import aiosqlite
from pathlib import Path
from app.config import settings

logger = logging.getLogger("suportum")

_db: Optional[aiosqlite.Connection] = None

# Nombre de la funcion SQL de normalizacion que se registra en la conexion (busqueda sin acentos ni mayusculas, b22).
FOLD_FUNCTION = "suportum_fold"


def fold_text(value: Any) -> str:
    """Texto en minusculas y sin acentos (NFKD sin marcas combinantes). None y no texto: cadena vacia. Pura y deterministica."""
    if value is None:
        return ""
    text = unicodedata.normalize("NFKD", str(value))
    return "".join(ch for ch in text if not unicodedata.combining(ch)).casefold()


async def get_db() -> aiosqlite.Connection:
    global _db
    if _db is None:
        _db = await aiosqlite.connect(settings.DATABASE_URL)
        _db.row_factory = aiosqlite.Row
        await _db.execute("PRAGMA journal_mode=WAL")
        await _db.execute("PRAGMA foreign_keys=ON")
        # La conexion es un singleton: la funcion se registra una sola vez, al abrirla
        await _db.create_function(FOLD_FUNCTION, 1, fold_text, deterministic=True)
    return _db


async def close_db() -> None:
    global _db
    if _db is not None:
        await _db.close()
        _db = None


_SKIP_IF_PREFIX = "-- skip-if:"


def split_skip_if_blocks(sql: str) -> List[str]:
    """
    Parte un script en bloques por cada linea que empieza con `-- skip-if:` (la linea queda como primera del bloque). El texto
    anterior a la primera linea `-- skip-if:` es un bloque sin condicion. Sin lineas `-- skip-if:` devuelve el script entero.
    """
    blocks: List[List[str]] = [[]]
    for line in sql.lstrip("﻿").splitlines(keepends=True):
        if line.lstrip().startswith(_SKIP_IF_PREFIX) and any(part.strip() for part in blocks[-1]):
            blocks.append([])
        blocks[-1].append(line)
    return ["".join(block) for block in blocks if any(part.strip() for part in block)] or [sql]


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

    b39: un script puede llevar VARIAS lineas `-- skip-if:`. Cada una abre un bloque con su propia condicion que llega hasta la
    siguiente linea `-- skip-if:` o el final del archivo, y cada bloque se omite o se ejecuta por separado. Asi una
    migracion con varios ALTER (que no es atomica ante un corte del proceso) termina completa en el siguiente arranque.
    Un script con el `skip-if` solo en la primera linea es un unico bloque, igual que antes.
    """
    db = await get_db()
    migrations_dir = Path(__file__).parent.parent / "migrations"
    for sql_path in sorted(migrations_dir.glob("*.sql")):
        sql = sql_path.read_text(encoding="utf-8")
        for block in split_skip_if_blocks(sql):
            if await _already_applied(db, block):
                logger.info("Migracion %s ya aplicada (skip-if), se omite", sql_path.name)
                continue
            try:
                await db.executescript(block)
            except sqlite3.OperationalError as exc:
                message = str(exc).lower()
                if "duplicate column name" in message or "already exists" in message:
                    logger.info("Migracion %s ya aplicada, se omite", sql_path.name)
                    continue
                raise
    await db.commit()
