"""
Wallet (b26): saldo y movimientos de la cuenta propia, y cuentas del proyecto para el admin.

GET  /wallet                 -> { balances: [{currency, balance, assets, liabilities}], default_currency, counts: {entries, assets, liabilities} }
GET  /wallet/entries         -> { entries, total, limit, offset, totals } (propios; el admin puede pasar ?user_id=)
GET  /wallet/accounts        -> admin: { accounts, total, limit, offset }
GET  /wallet/entries/export  -> mismos filtros que /wallet/entries, sin paginar, como .xlsx (staff, b35)
GET  /wallet/accounts/export -> mismos filtros que /wallet/accounts, sin paginar, como .xlsx (admin, b35)
POST /wallet/transfer        -> admin: 201 { entries, entry (el del admin), balances (del admin), duplicate } (200 si es un reintento
                                con la misma Idempotency-Key). Body { operation: topup|send|withdraw, user_id?, amount, currency, concept }

Los movimientos son INMUTABLES: este modulo no tiene rutas PUT, PATCH ni DELETE sobre ellos. El dinero siempre son enteros.
`project_id` sale SIEMPRE del JWT y TODA sentencia sobre `wallet_entries` lo filtra (test estatico `tests/test_wallet_scope.py`).
Una cuenta ajena pedida por un no admin, o inexistente para el admin, responde 404 (nunca revela si existe en otro proyecto).
"""
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, List, Literal, Optional, Tuple, Union

import aiosqlite
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

from app.core import currency as currencies, exports, role_names as roles, security_events, wallet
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
BALANCE_CHUNK = 500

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


async def _resolve_target(
    db: aiosqlite.Connection, project_id: str, own_id: str, role: str, user_id: Optional[str]
) -> Optional[str]:
    """
    Cuenta cuyos movimientos se leen: la propia, o la ajena pedida con `user_id`. Una cuenta ajena solo la lee el admin y dentro de
    su proyecto: para cualquier otro caso devuelve None (el llamador responde 404, nunca se revela si existe en otro proyecto).
    """
    if user_id is None or user_id == own_id:
        return own_id
    if role != "admin" or not await _account_exists(db, project_id, user_id):
        return None
    return user_id


def _entry_filters(
    project_id: str,
    target: str,
    kind: Optional[str],
    operation: Optional[str],
    currency: Optional[str],
    order_id: Optional[str],
    q: Optional[str],
    from_: Optional[str],
    to: Optional[str],
) -> Union[Tuple[List[str], List[Any]], JSONResponse]:
    """
    Condiciones de movimientos (compartidas por GET /wallet/entries y su exportacion b35): `(condiciones, params)` o la respuesta 400 ya armada.
    Siempre filtra por proyecto y por cuenta. Nunca lanza.
    """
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
    return conditions, params


def _entry_order_by(sort: str, dir: str) -> str:
    direction = "ASC" if dir == "asc" else "DESC"
    column = "e.amount" if sort == "amount" else "e.created_at"
    return column + " " + direction + ", e.rowid " + direction


def _account_filters(project_id: str, role: Optional[str], q: Optional[str]) -> Tuple[List[str], List[Any]]:
    """Condiciones de cuentas (compartidas por GET /wallet/accounts y su exportacion b35): solo usuarios activos del proyecto."""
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
    return conditions, params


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

    target = await _resolve_target(db, project_id, own_id, role, user_id)
    if target is None:
        return error_response("NOT_FOUND", 404)

    filters = _entry_filters(project_id, target, kind, operation, currency, order_id, q, from_, to)
    if isinstance(filters, JSONResponse):
        return filters
    conditions, params = filters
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

    async with db.execute(
        wallet.ENTRY_SELECT + where + " ORDER BY " + _entry_order_by(sort, dir) + " LIMIT ? OFFSET ?",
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

    conditions, params = _account_filters(project_id, role, q)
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


# ---------------------------------------------------------------------------
# Exportacion a Excel (b35): mismos filtros que los listados, sin paginar. Van junto a sus listados.
# ---------------------------------------------------------------------------

@router.get("/entries/export")
async def export_entries(
    request: Request,
    kind: Optional[Literal["asset", "liability"]] = Query(default=None),
    operation: Optional[Literal["topup", "send_out", "send_in", "withdraw_out", "withdraw_in"]] = Query(default=None),
    currency: Optional[str] = Query(default=None, max_length=3),
    order_id: Optional[str] = Query(default=None, max_length=64),
    q: Optional[str] = Query(default=None, max_length=MAX_SEARCH),
    from_: Optional[str] = Query(default=None, alias="from", max_length=40),
    to: Optional[str] = Query(default=None, max_length=40),
    sort: Literal["created", "amount"] = Query(default="created"),
    dir: Literal["asc", "desc"] = Query(default="desc"),
    user_id: Optional[str] = Query(default=None, max_length=64),
    lang: Optional[str] = Query(default=None, max_length=20),
    scoped: dict = Depends(require_role("agent", "admin")),
    db: aiosqlite.Connection = Depends(get_db),
):
    project_id: str = scoped["project"]["id"]
    own_id: str = scoped["user_id"]
    role: str = scoped["role"]

    if not exports.allow_export(own_id):
        return error_response("RATE_LIMITED", 429, {"Retry-After": str(exports.EXPORT_WINDOW_SECONDS)})

    target = await _resolve_target(db, project_id, own_id, role, user_id)
    if target is None:
        return error_response("NOT_FOUND", 404)

    filters = _entry_filters(project_id, target, kind, operation, currency, order_id, q, from_, to)
    if isinstance(filters, JSONResponse):
        return filters
    conditions, params = filters
    where = " WHERE " + " AND ".join(conditions)

    # Una fila de mas basta para saber que se paso del tope: no se genera nada y el usuario afina los filtros
    async with db.execute(
        wallet.ENTRY_SELECT + where + " ORDER BY " + _entry_order_by(sort, dir) + " LIMIT ?",
        tuple(params) + (exports.MAX_EXPORT_ROWS + 1,),
    ) as cursor:
        rows = await cursor.fetchall()
    if len(rows) > exports.MAX_EXPORT_ROWS:
        return error_response(exports.CODE_TOO_LARGE, 422)

    names = await roles.get_names(db, project_id) or roles.empty_names()
    entries = [wallet.entry_to_dict(r) for r in rows]
    content = await exports.render(exports.build_entries_file, entries, exports.resolve_lang(lang), names)
    if content is None:
        return error_response("INTERNAL_ERROR", 500)

    await exports.record_export(db, request, project_id, own_id, exports.RESOURCE_WALLET_ENTRIES, len(entries))
    return exports.xlsx_response(content, "wallet-entries")


@router.get("/accounts/export")
async def export_accounts(
    request: Request,
    role: Optional[Literal["client", "agent", "admin"]] = Query(default=None),
    q: Optional[str] = Query(default=None, max_length=MAX_SEARCH),
    lang: Optional[str] = Query(default=None, max_length=20),
    scoped: dict = Depends(require_role("admin")),
    db: aiosqlite.Connection = Depends(get_db),
):
    project_id: str = scoped["project"]["id"]
    admin_id: str = scoped["user_id"]

    if not exports.allow_export(admin_id):
        return error_response("RATE_LIMITED", 429, {"Retry-After": str(exports.EXPORT_WINDOW_SECONDS)})

    conditions, params = _account_filters(project_id, role, q)
    where = " WHERE " + " AND ".join(conditions)
    async with db.execute(
        "SELECT u.id, u.username, u.email, u.role FROM users u" + where + " ORDER BY u.username ASC, u.id ASC LIMIT ?",
        tuple(params) + (exports.MAX_EXPORT_ROWS + 1,),
    ) as cursor:
        rows = await cursor.fetchall()
    if len(rows) > exports.MAX_EXPORT_ROWS:
        return error_response(exports.CODE_TOO_LARGE, 422)

    # Saldos por tandas: SQLite limita las variables enlazadas de una sentencia
    per_user: dict = {}
    ids = [r["id"] for r in rows]
    for start in range(0, len(ids), BALANCE_CHUNK):
        per_user.update(await wallet.balances_many(db, project_id, ids[start:start + BALANCE_CHUNK]))
    accounts = [
        {"username": r["username"], "email": r["email"], "role": r["role"], "balances": per_user.get(r["id"], [])}
        for r in rows
    ]

    names = await roles.get_names(db, project_id) or roles.empty_names()
    default_currency = await wallet.project_currency(db, project_id)
    content = await exports.render(
        exports.build_accounts_file, accounts, default_currency, exports.resolve_lang(lang), names
    )
    if content is None:
        return error_response("INTERNAL_ERROR", 500)

    await exports.record_export(db, request, project_id, admin_id, exports.RESOURCE_WALLET_ACCOUNTS, len(accounts))
    return exports.xlsx_response(content, "wallet-accounts")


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
