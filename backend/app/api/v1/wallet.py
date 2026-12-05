"""
Wallet (b26): saldo y movimientos de la cuenta propia, y cuentas del proyecto para el admin.

GET  /wallet                 -> { balances: [{currency, balance, assets, liabilities}], default_currency, counts: {entries, assets, liabilities} }
GET  /wallet/entries         -> { entries, total, limit, offset, totals } (propios; el admin puede pasar ?user_id=)
GET  /wallet/accounts        -> admin: { accounts, total, limit, offset }
POST /wallet/transfer        -> admin: 201 { entries, entry (el del admin), balances (del admin), duplicate } (200 si es un reintento
                                con la misma Idempotency-Key). Body { operation: topup|send|withdraw, user_id?, amount, currency, concept }

Los movimientos son INMUTABLES: este modulo no tiene rutas PUT, PATCH ni DELETE sobre ellos. El dinero siempre son enteros.
`project_id` sale SIEMPRE del JWT y TODA sentencia sobre `wallet_entries` lo filtra (test estatico `tests/test_wallet_scope.py`).
Una cuenta ajena pedida por un no admin, o inexistente para el admin, responde 404 (nunca revela si existe en otro proyecto).
"""
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, List, Literal, Optional, Tuple

import aiosqlite
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

from app.core import currency as currencies, security_events, wallet
from app.core.client_ip import client_ip
from app.core.errors import error_response
from app.core.guards import get_scoped_project, require_role
from app.core.rate_limit import check_rate_limit
from app.database import FOLD_FUNCTION, fold_text, get_db

logger = logging.getLogger("suportum")

router = APIRouter()

CONCEPT_MAX = 200
MAX_PAGE = 100
DEFAULT_PAGE = 50
MAX_SEARCH = 100
TRANSFER_MAX_PER_MINUTE = 60

_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class TransferRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Los tipos se validan a mano para responder siempre `400 VALIDATION_ERROR`
    operation: Optional[Any] = None
    user_id: Optional[Any] = None
    amount: Optional[Any] = None
    currency: Optional[Any] = None
    concept: Optional[Any] = None


def _like(raw: str) -> str:
    folded = fold_text(raw.strip())
    return "%" + folded.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def _bound(value: str, end: bool) -> Optional[str]:
    """
    Limite de fecha como texto comparable con `created_at` (YYYY-MM-DDTHH:MM:SSZ). Una fecha sola (YYYY-MM-DD) cubre el dia
    completo: desde su 00:00:00 y, como limite superior, hasta el final del dia. None si no es una fecha valida.
    """
    value = value.strip()
    try:
        if _DATE_RE.match(value):
            day = datetime.strptime(value, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            if end:
                day = day + timedelta(days=1) - timedelta(seconds=1)
            return day.strftime("%Y-%m-%dT%H:%M:%SZ")
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


async def _account_exists(db: aiosqlite.Connection, project_id: str, user_id: str) -> bool:
    async with db.execute("SELECT 1 FROM users WHERE id = ? AND project_id = ?", (user_id, project_id)) as cursor:
        return await cursor.fetchone() is not None


@router.get("")
async def get_wallet(
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    default_currency = await wallet.project_currency(db, project_id)
    balances = await wallet.balances(db, project_id, user_id)
    # b28: la moneda por defecto siempre aparece (primero, aunque sin movimientos); las demas solo si tienen movimientos
    default_row = next((b for b in balances if b["currency"] == default_currency), None)
    if default_row is None:
        default_row = {"currency": default_currency, "balance": 0, "assets": 0, "liabilities": 0}
    ordered = [default_row] + [b for b in balances if b["currency"] != default_currency]
    return {
        "balances": ordered,
        "default_currency": default_currency,
        "counts": await wallet.wallet_counts(db, project_id, user_id),
    }


@router.get("/entries")
async def list_entries(
    kind: Optional[Literal["asset", "liability"]] = Query(default=None),
    operation: Optional[Literal["topup", "send_out", "send_in", "withdraw_out", "withdraw_in"]] = Query(default=None),
    currency: Optional[str] = Query(default=None, max_length=3),
    order_id: Optional[str] = Query(default=None, max_length=64),
    q: Optional[str] = Query(default=None, max_length=MAX_SEARCH),
    from_: Optional[str] = Query(default=None, alias="from", max_length=40),
    to: Optional[str] = Query(default=None, max_length=40),
    sort: Literal["created", "amount"] = Query(default="created"),
    dir: Literal["asc", "desc"] = Query(default="desc"),
    limit: int = Query(default=DEFAULT_PAGE, ge=1, le=MAX_PAGE),
    offset: int = Query(default=0, ge=0, le=10_000_000),
    user_id: Optional[str] = Query(default=None, max_length=64),
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
):
    project_id: str = scoped["project"]["id"]
    own_id: str = scoped["user_id"]
    role: str = scoped["role"]

    target = own_id
    if user_id is not None and user_id != own_id:
        # Cuenta ajena: solo el admin, y dentro de su proyecto. Para cualquier otro caso es 404 (no se revela nada)
        if role != "admin" or not await _account_exists(db, project_id, user_id):
            return error_response("NOT_FOUND", 404)
        target = user_id

    if currency is not None and not wallet.valid_currency(currency):
        return error_response("VALIDATION_ERROR", 400)

    conditions: List[str] = ["e.project_id = ?", "e.user_id = ?"]
    params: List[Any] = [project_id, target]
    if kind is not None:
        conditions.append("e.kind = ?")
        params.append(kind)
    if operation is not None:
        conditions.append("e.operation = ?")
        params.append(operation)
    if currency is not None:
        conditions.append("e.currency = ?")
        params.append(currency)
    if order_id is not None:
        conditions.append("e.order_id = ?")
        params.append(order_id)
    if q is not None and q.strip():
        pattern = _like(q)
        conditions.append(
            "(" + FOLD_FUNCTION + "(e.concept) LIKE ? ESCAPE '\\' OR " + FOLD_FUNCTION + "(COALESCE(o.title, '')) LIKE ? ESCAPE '\\')"
        )
        params.extend([pattern, pattern])
    if from_ is not None:
        lower = _bound(from_, end=False)
        if lower is None:
            return error_response("VALIDATION_ERROR", 400)
        conditions.append("e.created_at >= ?")
        params.append(lower)
    if to is not None:
        upper = _bound(to, end=True)
        if upper is None:
            return error_response("VALIDATION_ERROR", 400)
        conditions.append("e.created_at <= ?")
        params.append(upper)

    where = " WHERE " + " AND ".join(conditions)
    join = " FROM wallet_entries e LEFT JOIN orders o ON o.id = e.order_id AND o.project_id = e.project_id"

    async with db.execute("SELECT COUNT(*) AS n" + join + where, tuple(params)) as cursor:
        total_row = await cursor.fetchone()
    async with db.execute(
        "SELECT e.currency AS currency,"
        " COALESCE(SUM(CASE WHEN e.kind = 'asset' THEN e.amount END), 0) AS assets,"
        " COALESCE(SUM(CASE WHEN e.kind = 'liability' THEN e.amount END), 0) AS liabilities,"
        " COUNT(*) AS entries" + join + where + " GROUP BY e.currency ORDER BY e.currency",
        tuple(params),
    ) as cursor:
        total_rows = await cursor.fetchall()

    direction = "ASC" if dir == "asc" else "DESC"
    order_by = "e.amount " + direction + ", e.rowid " + direction if sort == "amount" else "e.created_at " + direction + ", e.rowid " + direction
    async with db.execute(
        wallet.ENTRY_SELECT + where + " ORDER BY " + order_by + " LIMIT ? OFFSET ?",
        tuple(params) + (limit, offset),
    ) as cursor:
        rows = await cursor.fetchall()

    return {
        "entries": [wallet.entry_to_dict(r) for r in rows],
        "total": int(total_row["n"]),
        "limit": limit,
        "offset": offset,
        "totals": [
            {
                "currency": r["currency"],
                "balance": int(r["assets"]) - int(r["liabilities"]),
                "assets": int(r["assets"]),
                "liabilities": int(r["liabilities"]),
                "entries": int(r["entries"]),
            }
            for r in total_rows
        ],
    }


@router.get("/accounts")
async def list_accounts(
    role: Optional[Literal["client", "agent", "admin"]] = Query(default=None),
    q: Optional[str] = Query(default=None, max_length=MAX_SEARCH),
    limit: int = Query(default=DEFAULT_PAGE, ge=1, le=MAX_PAGE),
    offset: int = Query(default=0, ge=0, le=10_000_000),
    scoped: dict = Depends(require_role("admin")),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]

    conditions: List[str] = ["u.project_id = ?", "u.is_active = 1"]
    params: List[Any] = [project_id]
    if role is not None:
        conditions.append("u.role = ?")
        params.append(role)
    if q is not None and q.strip():
        pattern = _like(q)
        conditions.append(
            "(" + FOLD_FUNCTION + "(u.username) LIKE ? ESCAPE '\\' OR " + FOLD_FUNCTION + "(u.email) LIKE ? ESCAPE '\\')"
        )
        params.extend([pattern, pattern])
    where = " WHERE " + " AND ".join(conditions)

    async with db.execute("SELECT COUNT(*) AS n FROM users u" + where, tuple(params)) as cursor:
        total_row = await cursor.fetchone()
    async with db.execute(
        "SELECT u.id, u.username, u.email, u.role FROM users u" + where + " ORDER BY u.username ASC, u.id ASC LIMIT ? OFFSET ?",
        tuple(params) + (limit, offset),
    ) as cursor:
        rows = await cursor.fetchall()

    per_user = await wallet.balances_many(db, project_id, [r["id"] for r in rows])
    return {
        "accounts": [
            {
                "user_id": r["id"],
                "username": r["username"],
                "email": r["email"],
                "role": r["role"],
                "balances": per_user.get(r["id"], []),
            }
            for r in rows
        ],
        "total": int(total_row["n"]),
        "limit": limit,
        "offset": offset,
    }


def _parse_transfer(body: TransferRequest) -> Optional[dict]:
    operation = body.operation
    if operation not in wallet.TRANSFER_OPERATIONS:
        return None
    user_id = body.user_id
    if user_id is not None and (not isinstance(user_id, str) or not user_id.strip() or len(user_id) > 64):
        return None
    if operation != wallet.OP_TOPUP and user_id is None:
        return None
    if not wallet.valid_amount(body.amount) or not wallet.valid_currency(body.currency):
        return None
    concept = body.concept
    if not isinstance(concept, str):
        return None
    concept = concept.strip()
    if len(concept) < 1 or len(concept) > CONCEPT_MAX or _CONTROL_RE.search(concept):
        return None
    return {
        "operation": operation, "user_id": user_id, "amount": body.amount, "currency": body.currency, "concept": concept,
    }


@router.post("/transfer")
async def transfer(
    body: TransferRequest,
    request: Request,
    scoped: dict = Depends(require_role("admin")),
    db: aiosqlite.Connection = Depends(get_db),
):
    project_id: str = scoped["project"]["id"]
    admin_id: str = scoped["user_id"]

    if not check_rate_limit("wallet_transfer:" + admin_id, TRANSFER_MAX_PER_MINUTE, 60):
        return error_response("RATE_LIMITED", 429, {"Retry-After": "60"})

    idem_key: Optional[str] = request.headers.get("idempotency-key")
    if idem_key is not None:
        idem_key = idem_key.strip()
        if not idem_key or len(idem_key) > 120 or _CONTROL_RE.search(idem_key):
            return error_response("VALIDATION_ERROR", 400)

    parsed = _parse_transfer(body)
    if parsed is None:
        return error_response("VALIDATION_ERROR", 400)
    # b30: recargar solo se hace sobre uno mismo; enviar y retirar exigen OTRA cuenta
    if parsed["operation"] == wallet.OP_TOPUP:
        if parsed["user_id"] is not None and parsed["user_id"] != admin_id:
            return error_response("VALIDATION_ERROR", 400)
    elif parsed["user_id"] == admin_id:
        return error_response("VALIDATION_ERROR", 400)
    # b28: moneda bien formada pero fuera de la lista cerrada
    if not currencies.is_supported(parsed["currency"]):
        return currencies.not_supported_response()

    async def work(conn: aiosqlite.Connection) -> Any:
        return await wallet.apply_transfer(
            conn, project_id, admin_id, parsed["operation"], parsed["user_id"], parsed["amount"], parsed["currency"],
            parsed["concept"], idem_key,
        )

    result = await wallet.run_transaction(work)
    if isinstance(result, wallet.TxFail):
        if result.code == currencies.CODE_NOT_SUPPORTED:
            return currencies.not_supported_response()
        return error_response(result.code, result.status)

    duplicate: bool = result["duplicate"]
    entries: List[dict] = []
    for entry_id in result["entry_ids"]:
        async with db.execute(
            wallet.ENTRY_SELECT + " WHERE e.project_id = ? AND e.id = ?", (project_id, entry_id)
        ) as cursor:
            entry_row = await cursor.fetchone()
        if entry_row is None:
            return error_response("INTERNAL_ERROR", 500)
        entries.append(wallet.entry_to_dict(entry_row))
    admin_entry = next((e for e in entries if e["id"] == result["entry_id"]), entries[0])

    if not duplicate:
        # Solo ids, operacion y monto: el concepto (texto libre) no se registra
        await security_events.record_event(
            db, security_events.KIND_WALLET_TRANSFER, "info",
            {
                "actor_id": admin_id, "operation": parsed["operation"], "amount": parsed["amount"],
                "currency": parsed["currency"], "counterparty_id": result["counterparty_id"],
            },
            project_id=project_id, ip=client_ip(request),
        )
        await wallet.emit_wallet_updated(db, project_id, result["user_ids"])

    return JSONResponse(
        status_code=200 if duplicate else 201,
        content={
            "entries": entries,
            "entry": admin_entry,
            "balances": await wallet.balances(db, project_id, admin_id),
            "duplicate": duplicate,
        },
    )
