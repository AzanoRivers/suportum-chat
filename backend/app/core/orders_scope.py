"""
Aislamiento entre proyectos (b21 seccion 7b). Helper unico para armar lecturas de ordenes con el filtro de proyecto.

El `project_id` sale SIEMPRE de la clave de servidor o del JWT, jamas del cuerpo, la URL ni los parametros. Todo acceso a
`orders` por id, payment_id, correo o referencia pasa por aqui, de modo que el filtro no se pueda olvidar. El test
estatico `tests/test_orders_project_scope.py` verifica ademas que ninguna sentencia SQL de la app toque `orders` o
`project_server_keys` sin filtrar por project_id.
"""
import re
from typing import List, Optional, Tuple

import aiosqlite

from app.api.v1.orders import ORDER_SELECT, _row_to_order

_REFERENCE_RE = re.compile(r"^(?:ORD-)?([0-9A-F]{8})$", re.IGNORECASE)
MAX_LOOKUP_ROWS = 50


def scoped_order_query(project_id: str, condition: str, params: Tuple, limit: Optional[int] = None) -> Tuple[str, Tuple]:
    """SELECT de ordenes con `o.project_id = ?` SIEMPRE primero. `condition` es un fragmento fijo con placeholders `?`."""
    sql = ORDER_SELECT + " WHERE o.project_id = ? AND " + condition + " ORDER BY o.created_at DESC, o.rowid DESC"
    values: Tuple = (project_id,) + tuple(params)
    if limit is not None:
        sql += " LIMIT ?"
        values += (int(limit),)
    return sql, values


async def find_order(
    db: aiosqlite.Connection, project_id: str, order_id: str, include_payment_state: bool = False
) -> Optional[dict]:
    """
    Orden por id de Suportum (uuid) dentro del proyecto. Otro proyecto o inexistente: None (no se distingue).
    `include_payment_state` (b25) solo para el evento al tablero de staff: las respuestas al comercio nunca lo llevan.
    """
    sql, values = scoped_order_query(project_id, "o.id = ?", (order_id,), 1)
    async with db.execute(sql, values) as cursor:
        row = await cursor.fetchone()
    return _row_to_order(row, include_payment_state) if row is not None else None


async def find_orders_by_payment_id(db: aiosqlite.Connection, project_id: str, payment_id: str) -> List[dict]:
    """Ordenes del proyecto con ese payment_id del comercio (no es unico: pueden ser varias, maximo 50)."""
    sql, values = scoped_order_query(project_id, "o.payment_id = ?", (payment_id,), MAX_LOOKUP_ROWS)
    async with db.execute(sql, values) as cursor:
        rows = await cursor.fetchall()
    return [_row_to_order(row) for row in rows]


async def find_order_by_reference(db: aiosqlite.Connection, project_id: str, reference: str) -> Optional[dict]:
    """Orden por referencia corta `ORD-XXXXXXXX` (con o sin el prefijo) dentro del proyecto."""
    match = _REFERENCE_RE.match(reference.strip())
    if match is None:
        return None
    sql, values = scoped_order_query(project_id, "upper(substr(o.id, 1, 8)) = ?", (match.group(1).upper(),), 1)
    async with db.execute(sql, values) as cursor:
        row = await cursor.fetchone()
    return _row_to_order(row) if row is not None else None


async def count_orders_with_payment_id(db: aiosqlite.Connection, project_id: str, payment_id: str) -> int:
    async with db.execute(
        "SELECT COUNT(*) FROM orders WHERE project_id = ? AND payment_id = ?", (project_id, payment_id)
    ) as cursor:
        row = await cursor.fetchone()
    return int(row[0]) if row is not None else 0


async def find_order_by_idempotency_key(db: aiosqlite.Connection, project_id: str, key: str) -> Optional[Tuple[dict, str]]:
    """(orden, hash del cuerpo original) de una peticion previa con esa Idempotency-Key en el proyecto."""
    sql, values = scoped_order_query(project_id, "o.idempotency_key = ?", (key,), 1)
    async with db.execute(sql, values) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return None
    async with db.execute(
        "SELECT idempotency_hash FROM orders WHERE project_id = ? AND id = ?", (project_id, row["id"])
    ) as cursor:
        hash_row = await cursor.fetchone()
    return _row_to_order(row), (hash_row[0] if hash_row is not None and hash_row[0] else "")
