"""
Wallet (b26): libro de movimientos inmutable, saldos y pago de ordenes.

Dinero SIEMPRE en enteros (unidades menores, por ejemplo centavos). Saldo de una cuenta por moneda = suma de activos
(`asset`, entra dinero) menos suma de pasivos (`liability`, sale dinero). No hay edicion ni borrado de movimientos: una correccion
es un contra-movimiento (`reversal_of`, unico por movimiento).

Atomicidad: las escrituras de dinero NO usan la conexion compartida de la app (otra peticion podria hacer commit a mitad de
camino). `run_transaction` abre una conexion propia, toma un candado por bucle de eventos y corre todo dentro de un
`BEGIN IMMEDIATE`: o se confirma completo o se revierte completo. Es el unico lugar con un `except` amplio: convierte cualquier
fallo inesperado en `TxFail` y revierte; el resto del modulo devuelve resultados explicitos.

Toda sentencia sobre `wallet_entries` y `order_payments` filtra `project_id` (test estatico `tests/test_wallet_scope.py`).
"""
import asyncio
import json
import logging
import re
import weakref
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Dict, List, Optional, Sequence, Tuple
from uuid import uuid4

import aiosqlite

from app.config import settings
from app.core import currency as currencies
from app.core.utils import now_iso

logger = logging.getLogger("suportum")

MAX_AMOUNT = 10 ** 12
MONEY_STATES = ("paid", "partial", "underpaid", "overpaid")
PAYMENT_ENDPOINT_STATES = MONEY_STATES + ("voided", "held")
DEFAULT_CURRENCY = currencies.DEFAULT_CURRENCY
CURRENCY_RE = re.compile(r"^[A-Z]{3}$")

KIND_ASSET = "asset"
KIND_LIABILITY = "liability"
SOURCE_ORDER = "order"
SOURCE_ADMIN = "admin"

# Los movimientos de una orden llevan un codigo de concepto (el frontend lo traduce); el del admin es texto libre
CONCEPT_ORDER_PAYMENT = "ORDER_PAYMENT"
CONCEPT_ORDER_REVERSAL = "ORDER_REVERSAL"

_OPPOSITE = {KIND_ASSET: KIND_LIABILITY, KIND_LIABILITY: KIND_ASSET}


@dataclass
class TxFail:
    """Resultado de error de una transaccion: se revierte todo y se responde con este codigo."""
    code: str
    status: int


# ---------------------------------------------------------------------------
# Transaccion propia (conexion dedicada + candado)
# ---------------------------------------------------------------------------

_locks: "weakref.WeakKeyDictionary[Any, asyncio.Lock]" = weakref.WeakKeyDictionary()


def _write_lock() -> asyncio.Lock:
    """Un candado por bucle de eventos (en Python 3.9 un Lock se ata al bucle que lo crea; los tests usan un bucle por prueba)."""
    loop = asyncio.get_running_loop()
    lock = _locks.get(loop)
    if lock is None:
        lock = asyncio.Lock()
        _locks[loop] = lock
    return lock


async def run_transaction(work: Callable[[aiosqlite.Connection], Awaitable[Any]]) -> Any:
    """
    Corre `work(conn)` dentro de BEGIN IMMEDIATE sobre una conexion propia. Si devuelve un `TxFail` o lanza, se hace ROLLBACK y se
    devuelve un `TxFail`; si no, COMMIT y se devuelve lo que devolvio `work`. Nunca deja nada a medias.
    """
    async with _write_lock():
        conn: Optional[aiosqlite.Connection] = None
        try:
            conn = await aiosqlite.connect(settings.DATABASE_URL, isolation_level=None)
            conn.row_factory = aiosqlite.Row
            await conn.execute("PRAGMA foreign_keys=ON")
            await conn.execute("PRAGMA busy_timeout=10000")
            await conn.execute("BEGIN IMMEDIATE")
            result = await work(conn)
            if isinstance(result, TxFail):
                await conn.execute("ROLLBACK")
                return result
            await conn.execute("COMMIT")
            return result
        except asyncio.CancelledError:
            # Cancelada a mitad (cliente que se desconecta, timeout): rollback explicito y la cancelacion sigue su camino.
            # El candado lo libera el `async with`; la conexion se cierra en el `finally`.
            if conn is not None:
                try:
                    await asyncio.shield(conn.execute("ROLLBACK"))
                except BaseException:
                    logger.warning("wallet rollback after cancellation had nothing to undo")
            raise
        except Exception:
            logger.exception("wallet transaction failed and was rolled back")
            if conn is not None:
                try:
                    await conn.execute("ROLLBACK")
                except Exception:
                    logger.warning("wallet rollback had nothing to undo")
            return TxFail("INTERNAL_ERROR", 500)
        finally:
            if conn is not None:
                try:
                    await conn.close()
                except Exception:
                    logger.warning("wallet connection close failed")


# ---------------------------------------------------------------------------
# Validaciones puras
# ---------------------------------------------------------------------------

def valid_amount(value: Any) -> bool:
    """Entero positivo de hasta 10^12. bool, float (aunque sea 5.0) y texto no valen."""
    return isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= MAX_AMOUNT


def valid_currency(value: Any) -> bool:
    return isinstance(value, str) and CURRENCY_RE.fullmatch(value) is not None


def order_currency(details_raw: Optional[str]) -> Optional[str]:
    """Moneda declarada por la orden (`details.currency`), o None."""
    if not details_raw:
        return None
    try:
        parsed = json.loads(details_raw)
    except (ValueError, TypeError):
        return None
    value = parsed.get("currency") if isinstance(parsed, dict) else None
    return value if valid_currency(value) else None


# ---------------------------------------------------------------------------
# Lectura (conexion compartida o de transaccion: solo SELECT)
# ---------------------------------------------------------------------------

ENTRY_SELECT = (
    "SELECT e.id, e.user_id, e.kind, e.amount, e.currency, e.concept, e.source, e.order_id, e.order_payment_id,"
    " e.reversal_of, e.created_by, e.created_at, e.operation, e.transfer_id, e.counterparty_id,"
    " o.title AS order_title, cu.username AS counterparty_username,"
    " EXISTS(SELECT 1 FROM wallet_entries r WHERE r.reversal_of = e.id AND r.project_id = e.project_id) AS reversed"
    " FROM wallet_entries e LEFT JOIN orders o ON o.id = e.order_id AND o.project_id = e.project_id"
    " LEFT JOIN users cu ON cu.id = e.counterparty_id AND cu.project_id = e.project_id"
)


def entry_to_dict(row: aiosqlite.Row) -> dict:
    order_id = row["order_id"]
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "kind": row["kind"],
        "amount": row["amount"],
        "currency": row["currency"],
        "concept": row["concept"],
        "source": row["source"],
        "order_id": order_id,
        "order_reference": "ORD-" + str(order_id)[:8].upper() if order_id else None,
        "order_title": row["order_title"],
        "order_payment_id": row["order_payment_id"],
        "reversal_of": row["reversal_of"],
        "reversed": bool(row["reversed"]),
        "created_by": row["created_by"],
        "created_at": row["created_at"],
        "operation": row["operation"],
        "transfer_id": row["transfer_id"],
        "counterparty": (
            {"user_id": row["counterparty_id"], "username": row["counterparty_username"] or None}
            if row["counterparty_id"] else None
        ),
    }


def _balance_rows(rows: Sequence[aiosqlite.Row]) -> List[dict]:
    return [
        {
            "currency": r["currency"],
            "balance": int(r["assets"]) - int(r["liabilities"]),
            "assets": int(r["assets"]),
            "liabilities": int(r["liabilities"]),
        }
        for r in rows
    ]


async def balances(db: aiosqlite.Connection, project_id: str, user_id: str) -> List[dict]:
    """Saldo por moneda de una cuenta (sin convertir): [{currency, balance, assets, liabilities}] ordenado por moneda."""
    async with db.execute(
        "SELECT currency,"
        " COALESCE(SUM(CASE WHEN kind = 'asset' THEN amount END), 0) AS assets,"
        " COALESCE(SUM(CASE WHEN kind = 'liability' THEN amount END), 0) AS liabilities"
        " FROM wallet_entries WHERE project_id = ? AND user_id = ? GROUP BY currency ORDER BY currency",
        (project_id, user_id),
    ) as cursor:
        rows = await cursor.fetchall()
    return _balance_rows(rows)


async def balances_many(db: aiosqlite.Connection, project_id: str, user_ids: Sequence[str]) -> Dict[str, List[dict]]:
    result: Dict[str, List[dict]] = {uid: [] for uid in user_ids}
    if not user_ids:
        return result
    marks = ", ".join("?" for _ in user_ids)
    async with db.execute(
        "SELECT user_id, currency,"
        " COALESCE(SUM(CASE WHEN kind = 'asset' THEN amount END), 0) AS assets,"
        " COALESCE(SUM(CASE WHEN kind = 'liability' THEN amount END), 0) AS liabilities"
        " FROM wallet_entries WHERE project_id = ? AND user_id IN (" + marks + ")"
        " GROUP BY user_id, currency ORDER BY user_id, currency",
        (project_id, *user_ids),
    ) as cursor:
        rows = await cursor.fetchall()
    for row in rows:
        result[row["user_id"]].extend(_balance_rows([row]))
    return result


async def wallet_counts(db: aiosqlite.Connection, project_id: str, user_id: str) -> Dict[str, int]:
    async with db.execute(
        "SELECT COUNT(*) AS entries,"
        " COALESCE(SUM(CASE WHEN kind = 'asset' THEN 1 END), 0) AS assets,"
        " COALESCE(SUM(CASE WHEN kind = 'liability' THEN 1 END), 0) AS liabilities"
        " FROM wallet_entries WHERE project_id = ? AND user_id = ?",
        (project_id, user_id),
    ) as cursor:
        row = await cursor.fetchone()
    return {"entries": int(row["entries"]), "assets": int(row["assets"]), "liabilities": int(row["liabilities"])}


async def project_currency(db: aiosqlite.Connection, project_id: str) -> str:
    """Moneda por defecto del proyecto (`settings.wallet_currency`, de la lista cerrada) o USD."""
    async with db.execute("SELECT settings FROM projects WHERE id = ?", (project_id,)) as cursor:
        row = await cursor.fetchone()
    if row is not None and row["settings"]:
        try:
            parsed = json.loads(row["settings"])
        except (ValueError, TypeError):
            parsed = {}
        value = parsed.get("wallet_currency") if isinstance(parsed, dict) else None
        # b28: un valor guardado fuera de la lista (de antes de la lista cerrada) no se usa: cae a USD
        if currencies.is_supported(value):
            return value
    return DEFAULT_CURRENCY


async def order_payments(db: aiosqlite.Connection, project_id: str, order_id: str) -> List[dict]:
    async with db.execute(
        "SELECT id, order_id, state, amount, currency, note, created_by, created_at FROM order_payments"
        " WHERE project_id = ? AND order_id = ? ORDER BY rowid ASC",
        (project_id, order_id),
    ) as cursor:
        rows = await cursor.fetchall()
    return [dict(r) for r in rows]


def has_live_paid(payments: Sequence[dict]) -> bool:
    """
    Hay un pago `paid` vigente: uno `paid` posterior al ultimo `voided`. Es la fuente de verdad de "ya pagada" (el libro), no la
    marca `orders.payment_state`, que otros caminos (held, anulado) pueden sobrescribir.
    """
    live = False
    for payment in payments:
        if payment["state"] == "voided":
            live = False
        elif payment["state"] == "paid":
            live = True
    return live


def total_paid(payments: Sequence[dict]) -> int:
    """Pagado hasta ahora: suma de los pagos que mueven dinero hechos DESPUES del ultimo anulado (un anulado los revierte todos)."""
    total = 0
    for payment in payments:
        if payment["state"] == "voided":
            total = 0
        elif payment["state"] in MONEY_STATES:
            total += int(payment["amount"])
    return total


# ---------------------------------------------------------------------------
# Escritura (SOLO dentro de run_transaction: `conn` es la conexion de la transaccion)
# ---------------------------------------------------------------------------

async def create_entry(
    conn: aiosqlite.Connection,
    project_id: str,
    user_id: str,
    kind: str,
    amount: int,
    currency: str,
    concept: str,
    source: str,
    created_by: str,
    order_id: Optional[str] = None,
    order_payment_id: Optional[str] = None,
    reversal_of: Optional[str] = None,
    idempotency_key: Optional[str] = None,
    created_at: Optional[str] = None,
    operation: Optional[str] = None,
    transfer_id: Optional[str] = None,
    counterparty_id: Optional[str] = None,
) -> str:
    entry_id = str(uuid4())
    await conn.execute(
        "INSERT INTO wallet_entries (id, project_id, user_id, kind, amount, currency, concept, source, order_id,"
        " order_payment_id, reversal_of, idempotency_key, created_by, created_at, operation, transfer_id, counterparty_id)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            entry_id, project_id, user_id, kind, amount, currency, concept, source, order_id, order_payment_id,
            reversal_of, idempotency_key, created_by, created_at or now_iso(), operation, transfer_id, counterparty_id,
        ),
    )
    return entry_id


async def _unreversed_entries(conn: aiosqlite.Connection, project_id: str, order_id: str) -> List[aiosqlite.Row]:
    async with conn.execute(
        "SELECT id, user_id, kind, amount, currency FROM wallet_entries"
        " WHERE project_id = ? AND order_id = ? AND reversal_of IS NULL"
        " AND id NOT IN (SELECT reversal_of FROM wallet_entries WHERE project_id = ? AND reversal_of IS NOT NULL)"
        " ORDER BY rowid ASC",
        (project_id, order_id, project_id),
    ) as cursor:
        return list(await cursor.fetchall())


async def has_unreversed_entries(db: aiosqlite.Connection, project_id: str, order_id: str) -> bool:
    return len(await _unreversed_entries(db, project_id, order_id)) > 0


async def _payments_in_tx(conn: aiosqlite.Connection, project_id: str, order_id: str) -> List[dict]:
    return await order_payments(conn, project_id, order_id)


async def apply_order_payment(
    conn: aiosqlite.Connection,
    project_id: str,
    order_id: str,
    admin_id: str,
    state: str,
    amount: Optional[int],
    currency: Optional[str],
    note: Optional[str],
    idempotency_key: Optional[str],
    default_currency: str,
) -> Any:
    """
    Pago de una orden dentro de la transaccion abierta. Devuelve un `TxFail` o un dict:
    {duplicate, payment_id, user_ids (cuentas afectadas), order_status, entry_ids}.
    """
    async with conn.execute(
        "SELECT id, status, agent_id, client_id, payment_state, details FROM orders WHERE id = ? AND project_id = ?",
        (order_id, project_id),
    ) as cursor:
        order = await cursor.fetchone()
    if order is None:
        return TxFail("NOT_FOUND", 404)

    is_money = state in MONEY_STATES

    # 1. Idempotencia: la misma clave con el mismo cuerpo es el mismo resultado; con otro, conflicto
    if idempotency_key is not None:
        async with conn.execute(
            "SELECT id, order_id, state, amount, note FROM order_payments WHERE project_id = ? AND idempotency_key = ?",
            (project_id, idempotency_key),
        ) as cursor:
            previous = await cursor.fetchone()
        if previous is not None:
            same = (
                previous["order_id"] == order_id
                and previous["state"] == state
                and (not is_money or int(previous["amount"]) == amount)
                and (previous["note"] or None) == (note or None)
            )
            if not same:
                return TxFail("IDEMPOTENCY_CONFLICT", 409)
            return {"duplicate": True, "payment_id": previous["id"], "user_ids": [], "order_status": order["status"],
                    "entry_ids": []}

    payments = await _payments_in_tx(conn, project_id, order_id)

    # 2. Moneda: la de pagos previos, la de la orden, la pedida o la del proyecto. Pedir otra distinta es invalido
    existing = next((p["currency"] for p in reversed(payments) if p["state"] in MONEY_STATES), None)
    declared = existing or order_currency(order["details"])
    if currency is not None and declared is not None and currency != declared:
        return TxFail("VALIDATION_ERROR", 400)
    final_currency = declared or currency or default_currency
    # b28: nunca se mueve dinero en una moneda fuera de la lista (tambien una declarada por una orden anterior a la lista cerrada)
    if is_money and not currencies.is_supported(final_currency):
        return TxFail(currencies.CODE_NOT_SUPPORTED, 422)

    created_at = now_iso()
    payment_id = str(uuid4())
    new_status = order["status"]
    user_ids: List[str] = []
    entry_ids: List[str] = []

    live_paid = has_live_paid(payments)

    if is_money:
        if order["agent_id"] is None:
            return TxFail("NO_AGENT", 409)
        # "Ya pagada" sale del libro: un `paid` vigente (no anulado). Una orden settled cuyo pago se anulo se puede pagar de nuevo.
        if live_paid:
            return TxFail("ALREADY_SETTLED", 409)
        if order["status"] == "cancelled":
            return TxFail("ORDER_CANCELLED", 409)
        if amount is None:
            return TxFail("VALIDATION_ERROR", 400)
        await conn.execute(
            "INSERT INTO order_payments (id, project_id, order_id, state, amount, currency, note, idempotency_key,"
            " created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (payment_id, project_id, order_id, state, amount, final_currency, note, idempotency_key, admin_id, created_at),
        )
        entry_ids.append(await create_entry(
            conn, project_id, order["agent_id"], KIND_ASSET, amount, final_currency, CONCEPT_ORDER_PAYMENT, SOURCE_ORDER,
            admin_id, order_id, payment_id, created_at=created_at,
        ))
        user_ids.append(order["agent_id"])
        if order["client_id"] is not None:
            entry_ids.append(await create_entry(
                conn, project_id, order["client_id"], KIND_LIABILITY, amount, final_currency, CONCEPT_ORDER_PAYMENT,
                SOURCE_ORDER, admin_id, order_id, payment_id, created_at=created_at,
            ))
            if order["client_id"] != order["agent_id"]:
                user_ids.append(order["client_id"])
        if state == "paid" and order["status"] == "completed":
            new_status = "settled"
    elif state == "held":
        # Retenido: solo marca, sin movimiento. Nunca sobre una orden cancelada o settled, ni con un `paid` vigente (la marca
        # pisaria el estado real del libro: primero se anula el pago)
        if order["status"] == "cancelled":
            return TxFail("ORDER_CANCELLED", 409)
        if order["status"] == "settled" or live_paid:
            return TxFail("ALREADY_SETTLED", 409)
        await conn.execute(
            "INSERT INTO order_payments (id, project_id, order_id, state, amount, currency, note, idempotency_key,"
            " created_by, created_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)",
            (payment_id, project_id, order_id, state, final_currency, note, idempotency_key, admin_id, created_at),
        )
    else:
        # Anulado: contra-movimientos exactos de todo lo no revertido de la orden (una sola vez: indice unico en reversal_of)
        pending = await _unreversed_entries(conn, project_id, order_id)
        if not pending and order["payment_state"] == "voided":
            return TxFail("ALREADY_VOIDED", 409)
        await conn.execute(
            "INSERT INTO order_payments (id, project_id, order_id, state, amount, currency, note, idempotency_key,"
            " created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (payment_id, project_id, order_id, state, total_paid(payments), final_currency, note, idempotency_key,
             admin_id, created_at),
        )
        for entry in pending:
            entry_ids.append(await create_entry(
                conn, project_id, entry["user_id"], _OPPOSITE[entry["kind"]], int(entry["amount"]), entry["currency"],
                CONCEPT_ORDER_REVERSAL, SOURCE_ORDER, admin_id, order_id, payment_id, reversal_of=entry["id"],
                created_at=created_at,
            ))
            if entry["user_id"] not in user_ids:
                user_ids.append(entry["user_id"])

    await conn.execute(
        "UPDATE orders SET payment_state = ?, status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
        " WHERE id = ? AND project_id = ?",
        (state, new_status, order_id, project_id),
    )
    return {"duplicate": False, "payment_id": payment_id, "user_ids": user_ids, "order_status": new_status,
            "entry_ids": entry_ids}


async def ledger_state(conn: aiosqlite.Connection, project_id: str, order_id: str) -> Tuple[bool, bool]:
    """(hay un `paid` vigente, hay movimientos sin revertir) de una orden. Lee dentro de la transaccion que lo llama."""
    payments = await order_payments(conn, project_id, order_id)
    return has_live_paid(payments), len(await _unreversed_entries(conn, project_id, order_id)) > 0


OP_TOPUP = "topup"
OP_SEND = "send"
OP_WITHDRAW = "withdraw"
TRANSFER_OPERATIONS = (OP_TOPUP, OP_SEND, OP_WITHDRAW)
ENTRY_OPERATIONS = ("topup", "send_out", "send_in", "withdraw_out", "withdraw_in")


async def _balance_in_currency(conn: aiosqlite.Connection, project_id: str, user_id: str, currency: str) -> int:
    async with conn.execute(
        "SELECT COALESCE(SUM(CASE WHEN kind = 'asset' THEN amount END), 0)"
        " - COALESCE(SUM(CASE WHEN kind = 'liability' THEN amount END), 0) AS balance"
        " FROM wallet_entries WHERE project_id = ? AND user_id = ? AND currency = ?",
        (project_id, user_id, currency),
    ) as cursor:
        row = await cursor.fetchone()
    return int(row["balance"]) if row is not None else 0


async def _entry_ids_of_transfer(conn: aiosqlite.Connection, project_id: str, transfer_id: str) -> List[str]:
    async with conn.execute(
        "SELECT id FROM wallet_entries WHERE project_id = ? AND transfer_id = ? ORDER BY rowid ASC",
        (project_id, transfer_id),
    ) as cursor:
        return [r["id"] for r in await cursor.fetchall()]


async def apply_transfer(
    conn: aiosqlite.Connection,
    project_id: str,
    admin_id: str,
    operation: str,
    user_id: Optional[str],
    amount: int,
    currency: str,
    concept: str,
    idempotency_key: Optional[str],
) -> Any:
    """
    Operacion manual del admin (b30), toda dentro de la transaccion abierta. Devuelve TxFail o
    {duplicate, entry_id (el del admin), entry_ids (todos), user_ids (cuentas afectadas), counterparty_id}.
      topup    : el admin se suma saldo (1 movimiento, sin validar saldo).
      send     : admin -> cuenta activa del proyecto; exige saldo del admin en ESA moneda (`INSUFFICIENT_BALANCE`, 409).
      withdraw : cuenta activa -> admin; exige saldo de la cuenta en ESA moneda.
    En envio y retiro el par comparte `transfer_id`; la `Idempotency-Key` va solo en el movimiento del admin (indice unico).
    """
    counterparty_id = admin_id if operation == OP_TOPUP else user_id
    if counterparty_id is None or (operation != OP_TOPUP and counterparty_id == admin_id):
        return TxFail("VALIDATION_ERROR", 400)

    admin_operation = {OP_TOPUP: "topup", OP_SEND: "send_out", OP_WITHDRAW: "withdraw_in"}[operation]
    if idempotency_key is not None:
        async with conn.execute(
            "SELECT id, user_id, amount, currency, concept, operation, counterparty_id, transfer_id FROM wallet_entries"
            " WHERE project_id = ? AND idempotency_key = ?",
            (project_id, idempotency_key),
        ) as cursor:
            previous = await cursor.fetchone()
        if previous is not None:
            same = (
                previous["user_id"] == admin_id and previous["operation"] == admin_operation
                and previous["counterparty_id"] == counterparty_id and int(previous["amount"]) == amount
                and previous["currency"] == currency and previous["concept"] == concept
            )
            if not same:
                return TxFail("IDEMPOTENCY_CONFLICT", 409)
            entry_ids = [previous["id"]]
            if previous["transfer_id"]:
                entry_ids = await _entry_ids_of_transfer(conn, project_id, previous["transfer_id"])
            return {"duplicate": True, "entry_id": previous["id"], "entry_ids": entry_ids, "user_ids": [],
                    "counterparty_id": counterparty_id}

    if operation != OP_TOPUP:
        async with conn.execute(
            "SELECT id FROM users WHERE id = ? AND project_id = ? AND is_active = 1", (counterparty_id, project_id)
        ) as cursor:
            target = await cursor.fetchone()
        if target is None:
            return TxFail("NOT_FOUND", 404)
        # b28/b30: nunca se compensa con el saldo de otra moneda
        payer = admin_id if operation == OP_SEND else counterparty_id
        if await _balance_in_currency(conn, project_id, payer, currency) < amount:
            return TxFail("INSUFFICIENT_BALANCE", 409)

    created_at = now_iso()
    if operation == OP_TOPUP:
        entry_id = await create_entry(
            conn, project_id, admin_id, KIND_ASSET, amount, currency, concept, SOURCE_ADMIN, admin_id,
            idempotency_key=idempotency_key, created_at=created_at, operation="topup", counterparty_id=admin_id,
        )
        return {"duplicate": False, "entry_id": entry_id, "entry_ids": [entry_id], "user_ids": [admin_id],
                "counterparty_id": admin_id}

    transfer_id = str(uuid4())
    if operation == OP_SEND:
        admin_kind, other_kind, other_operation = KIND_LIABILITY, KIND_ASSET, "send_in"
    else:
        admin_kind, other_kind, other_operation = KIND_ASSET, KIND_LIABILITY, "withdraw_out"
    admin_entry = await create_entry(
        conn, project_id, admin_id, admin_kind, amount, currency, concept, SOURCE_ADMIN, admin_id,
        idempotency_key=idempotency_key, created_at=created_at, operation=admin_operation, transfer_id=transfer_id,
        counterparty_id=counterparty_id,
    )
    other_entry = await create_entry(
        conn, project_id, counterparty_id, other_kind, amount, currency, concept, SOURCE_ADMIN, admin_id,
        created_at=created_at, operation=other_operation, transfer_id=transfer_id, counterparty_id=admin_id,
    )
    return {"duplicate": False, "entry_id": admin_entry, "entry_ids": [admin_entry, other_entry],
            "user_ids": [admin_id, counterparty_id], "counterparty_id": counterparty_id}


# ---------------------------------------------------------------------------
# Socket: wallet:updated solo al dueno
# ---------------------------------------------------------------------------

async def emit_wallet_updated(db: aiosqlite.Connection, project_id: str, user_ids: Sequence[str]) -> None:
    """
    `wallet:updated { user_id, balances }` a la sala personal `user:<id>` de cada cuenta afectada (a la que solo entra ese usuario).
    Cada payload lleva SOLO el saldo de su dueno. Nunca lanza.
    """
    if not user_ids:
        return
    try:
        from app.sockets.server import sio

        async with db.execute(
            "SELECT api_key FROM projects WHERE id = ? AND is_active = 1", (project_id,)
        ) as cursor:
            project = await cursor.fetchone()
        if project is None:
            return
        namespace = "/" + project["api_key"]
        per_user = await balances_many(db, project_id, list(user_ids))
        for uid in user_ids:
            await sio.emit(
                "wallet:updated",
                {"user_id": uid, "balances": per_user.get(uid, [])},
                room="user:" + uid,
                namespace=namespace,
            )
    except Exception:
        logger.exception("Error emitting wallet:updated")
