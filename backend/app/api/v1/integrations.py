"""
Integraciones (b21).

Ingreso de ordenes desde el BACKEND del comercio (server a server, clave `sk_live_...`):
POST /integrations/orders                  : crea una orden confirmada por pago (reintentos con Idempotency-Key)
GET  /integrations/orders/{order_id}       : consulta una orden del proyecto de la clave por su id de Suportum (uuid)
GET  /integrations/orders?payment_id=...   : ordenes del proyecto con ese id de pago del comercio (no unico, max 50)

Cada orden tiene DOS ids: `id` (uuid de Suportum, identidad real, siempre atado a project_id) y `payment_id` (texto libre del
comercio, sin validar ni exigir unicidad, jamas usado como llave).

Gestion de claves de servidor (la usa el admin desde el widget, JWT normal, solo rol admin):
POST   /integrations/keys        : crea una clave (se muestra UNA sola vez)
GET    /integrations/keys        : lista (solo prefijo, nunca la clave)
DELETE /integrations/keys/{id}   : revoca (conserva la fila como auditoria)

El pago nunca lo confirma el navegador: el comercio lo verifica con su pasarela y recien entonces llama aqui.
Los errores son siempre `error_response` (solo codigo). Jamas se registra la clave, el Authorization ni el cuerpo.
"""
import hashlib
import json
import logging
import math
import re
import sqlite3
from datetime import datetime
from typing import Any, Dict, List, Optional, Union
from uuid import uuid4

import aiosqlite
from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictFloat, StrictInt, ValidationError, field_validator

from app.api.v1.orders import (
    DETAILS_MAX_BYTES,
    ORDER_SELECT,
    _emit_order_updated,
    _row_to_order,
    order_reference,
)
from app.core import currency as currencies, security_events
from app.core.orders_scope import (
    MAX_LOOKUP_ROWS,
    count_orders_with_payment_id,
    find_order,
    find_order_by_idempotency_key,
    find_order_by_reference,
    find_orders_by_payment_id,
)
from app.core.errors import (
    IDEMPOTENCY_CONFLICT,
    LIMIT_REACHED,
    PAYMENT_NOT_CONFIRMED,
    error_response,
)
from app.core.guards import require_role
from app.core.order_fields import (
    EXTRA_DETAILS_MAX_ITEMS,
    dump_extra_details,
    normalize_estimated_at,
    normalize_extra_details,
)
from app.core.server_keys import (
    MAX_ACTIVE_KEYS,
    MAX_ALLOWED_IPS,
    client_ip,
    generate_key,
    get_server_key_project,
    hash_key,
    normalize_ip_list,
    visible_prefix,
)
from app.database import get_db

logger = logging.getLogger("suportum")

router = APIRouter()

MAX_BODY_BYTES = DETAILS_MAX_BYTES  # 50 KB, el mismo tope que details
MAX_AMOUNT = 1_000_000_000
MAX_ITEMS = 50
MAX_DETAILS_DEPTH = 6
MAX_DETAILS_NODES = 1000

# Claves de details reservadas: si el cuerpo trae una igual se ignora la del cliente. Las que empiezan con `_` tambien.
RESERVED_DETAILS_KEYS = {"reference", "amount", "currency", "priority", "due_at", "notes", "payment", "items"}

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_CURRENCY_RE = re.compile(r"[A-Z]{3}")  # se usa con fullmatch: `$` aceptaria un salto de linea final
# due_at: fecha o fecha y hora ISO 8601 (YYYY-MM-DD, YYYY-MM-DDTHH:MM, YYYY-MM-DDTHH:MM:SS), fraccion opcional de 1 a 9
# digitos y zona opcional (Z o +HH:MM / -HH:MM). Igual en toda version de Python (fromisoformat cambia entre 3.9 y 3.11).
_DUE_AT_RE = re.compile(
    r"(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|z|[+-]\d{2}:\d{2})?)?",
    re.ASCII,
)
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

Number = Union[StrictInt, StrictFloat]


# ---------------------------------------------------------------------------
# Modelos del cuerpo (estrictos: extra = forbid en los objetos conocidos)
# ---------------------------------------------------------------------------

def _clean_text(value: str) -> str:
    """Quita espacios de los bordes y rechaza caracteres de control (ValueError lo convierte Pydantic en validacion)."""
    value = value.strip()
    if _CONTROL_RE.search(value):
        raise ValueError("control")
    return value


def _check_amount(value: Number, allow_zero: bool) -> Number:
    if isinstance(value, bool):
        raise ValueError("bool")
    try:
        number = float(value)
    except OverflowError:
        raise ValueError("amount")
    if not math.isfinite(number) or number > MAX_AMOUNT or number < 0 or (number == 0 and not allow_zero):
        raise ValueError("amount")
    return value


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CustomerIn(_Strict):
    email: str = Field(..., min_length=3, max_length=254)
    name: Optional[str] = Field(default=None, max_length=120)
    external_id: Optional[str] = Field(default=None, max_length=120)

    @field_validator("email")
    @classmethod
    def _email(cls, value: str) -> str:
        value = _clean_text(value)
        if not _EMAIL_RE.match(value):
            raise ValueError("email")
        return value.lower()

    @field_validator("name", "external_id")
    @classmethod
    def _opt_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = _clean_text(value)
        return value or None


class PaymentIn(_Strict):
    id: str = Field(..., min_length=1, max_length=200)
    status: str = Field(..., min_length=1, max_length=40)
    amount: Number
    currency: str
    provider: Optional[str] = Field(default=None, max_length=40)

    @field_validator("id")
    @classmethod
    def _payment_id(cls, value: str) -> str:
        # Dato del comercio: se guarda tal cual, sin validar formato ni unicidad. Solo se exige que no este vacio.
        value = _clean_text(value)
        if not value:
            raise ValueError("empty")
        return value

    @field_validator("amount")
    @classmethod
    def _amount(cls, value: Number) -> Number:
        return _check_amount(value, allow_zero=False)

    @field_validator("currency")
    @classmethod
    def _currency(cls, value: str) -> str:
        if not _CURRENCY_RE.fullmatch(value):
            raise ValueError("currency")
        return value

    @field_validator("status")
    @classmethod
    def _status(cls, value: str) -> str:
        return _clean_text(value)

    @field_validator("provider")
    @classmethod
    def _opt_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = _clean_text(value)
        return value or None


class ItemIn(_Strict):
    sku: Optional[str] = Field(default=None, max_length=80)
    name: str = Field(..., min_length=1, max_length=200)
    quantity: StrictInt = Field(..., ge=1, le=1_000_000)
    unit_amount: Number

    @field_validator("unit_amount")
    @classmethod
    def _unit_amount(cls, value: Number) -> Number:
        return _check_amount(value, allow_zero=True)

    @field_validator("sku", "name")
    @classmethod
    def _text(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_text(value)


class OrderIntakeIn(_Strict):
    type: str = Field(..., min_length=1, max_length=100)
    title: str = Field(..., min_length=1, max_length=200)
    external_order_id: Optional[str] = Field(default=None, max_length=120)
    customer: CustomerIn
    payment: PaymentIn
    priority: str = "normal"
    due_at: Optional[str] = Field(default=None, max_length=40)
    notes: Optional[str] = Field(default=None, max_length=2000)
    items: Optional[List[ItemIn]] = Field(default=None, max_length=MAX_ITEMS)
    details: Optional[Dict[str, Any]] = None
    # b25: tiempo estimado de entrega y detalles adicionales (texto plano). Forman parte del cuerpo y de su huella.
    estimated_at: Optional[str] = None
    extra_details: Optional[List[Dict[str, Any]]] = Field(default=None, max_length=EXTRA_DETAILS_MAX_ITEMS)

    @field_validator("estimated_at")
    @classmethod
    def _estimated_at(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        # Solo forma y formato: el rango (hace 1 dia a 2 anos) se exige al CREAR, despues de resolver la idempotencia
        normalized = normalize_estimated_at(value, check_range=False)
        if normalized is None:
            raise ValueError("estimated_at")
        return normalized

    @field_validator("extra_details")
    @classmethod
    def _extra_details(cls, value: Optional[List[Dict[str, Any]]]) -> Optional[List[Dict[str, Any]]]:
        if value is None:
            return None
        items = normalize_extra_details(value)
        if items is None:
            raise ValueError("extra_details")
        return items

    @field_validator("external_order_id")
    @classmethod
    def _external_order_id(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = _clean_text(value)
        return value or None

    @field_validator("type", "title")
    @classmethod
    def _required_text(cls, value: str) -> str:
        value = _clean_text(value)
        if not value:
            raise ValueError("empty")
        return value

    @field_validator("priority")
    @classmethod
    def _priority(cls, value: str) -> str:
        if value not in ("low", "normal", "high", "urgent"):
            raise ValueError("priority")
        return value

    @field_validator("due_at")
    @classmethod
    def _due_at(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        value = value.strip()
        match = _DUE_AT_RE.fullmatch(value)
        if match is None:
            raise ValueError("due_at")
        date_part, hm, sec, fraction, zone = match.groups()
        # Copia canonica solo para comprobar rangos (mes 13, hora 25, zona fuera de rango): fraccion de 6 digitos exactos
        canonical = date_part
        if hm is not None:
            canonical += "T" + hm + ":" + (sec or "00")
            if fraction:
                canonical += "." + (fraction + "000000")[:6]
        if zone:
            canonical += "+00:00" if zone in ("Z", "z") else zone
        try:
            datetime.fromisoformat(canonical)
        except ValueError:
            raise ValueError("due_at")
        # Se guarda con la Z final normalizada a +00:00
        return value[:-1] + "+00:00" if zone in ("Z", "z") else value

    @field_validator("notes")
    @classmethod
    def _notes(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_text(value)


# ---------------------------------------------------------------------------
# Lectura segura del cuerpo
# ---------------------------------------------------------------------------

def _reject_constant(_name: str) -> Any:
    raise ValueError("non-finite number")


def _details_shape_ok(value: Any) -> bool:
    """details libre pero acotado: profundidad y cantidad de nodos maximas (recorrido iterativo)."""
    stack: List[Any] = [(value, 1)]
    nodes = 0
    while stack:
        current, depth = stack.pop()
        nodes += 1
        if nodes > MAX_DETAILS_NODES or depth > MAX_DETAILS_DEPTH:
            return False
        if isinstance(current, dict):
            stack.extend((child, depth + 1) for child in current.values())
        elif isinstance(current, list):
            stack.extend((child, depth + 1) for child in current)
    return True


async def _read_json_body(request: Request) -> Union[dict, JSONResponse]:
    """
    Lee el cuerpo con tope duro de 50 KB: primero Content-Length y luego el tamano real (por si miente o no viene).
    Devuelve el dict o una respuesta de error (nunca lanza hacia el cliente).
    """
    declared = request.headers.get("content-length")
    if declared is not None:
        try:
            if int(declared) > MAX_BODY_BYTES:
                return error_response("UPLOAD_TOO_LARGE", 413)
        except ValueError:
            return error_response("VALIDATION_ERROR", 400)

    chunks: List[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > MAX_BODY_BYTES:
            return error_response("UPLOAD_TOO_LARGE", 413)
        chunks.append(chunk)

    try:
        parsed = json.loads(b"".join(chunks).decode("utf-8"), parse_constant=_reject_constant)
    except (ValueError, RecursionError):
        return error_response("VALIDATION_ERROR", 400)
    if not isinstance(parsed, dict):
        return error_response("VALIDATION_ERROR", 400)
    return parsed


# ---------------------------------------------------------------------------
# Mapeo a la fila orders
# ---------------------------------------------------------------------------

def _build_details(body: OrderIntakeIn, reference: str) -> Dict[str, Any]:
    details: Dict[str, Any] = {
        "reference": reference,
        "amount": body.payment.amount,
        "currency": body.payment.currency,
        "priority": body.priority,
    }
    if body.due_at is not None:
        details["due_at"] = body.due_at
    if body.notes:
        details["notes"] = body.notes
    details["payment"] = {
        "id": body.payment.id,
        "provider": body.payment.provider,
        "status": body.payment.status,
    }
    if body.items:
        details["items"] = [item.model_dump() for item in body.items]
    for key, value in (body.details or {}).items():
        if key in RESERVED_DETAILS_KEYS or key.startswith("_"):
            continue
        details[key] = value
    return details


def _body_fingerprint(raw: dict) -> str:
    """Huella del cuerpo recibido (canonico). Distingue un reintento identico de otra peticion con la misma Idempotency-Key."""
    canonical = json.dumps(raw, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _replay_or_conflict(existing: dict, stored_hash: str, fingerprint: str) -> JSONResponse:
    if stored_hash != fingerprint:
        return error_response(IDEMPOTENCY_CONFLICT, 409)
    return JSONResponse(status_code=200, content={"order": existing, "duplicate": True, "warnings": []})


# ---------------------------------------------------------------------------
# POST /integrations/orders
# ---------------------------------------------------------------------------

@router.post("/orders")
async def create_intake_order(
    request: Request,
    auth: dict = Depends(get_server_key_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> JSONResponse:
    # El proyecto sale SIEMPRE de la clave de servidor: nada del cuerpo, la URL ni los parametros lo elige
    project_id: str = auth["project"]["id"]

    idem_key: Optional[str] = request.headers.get("idempotency-key")
    if idem_key is not None:
        idem_key = idem_key.strip()
        if not idem_key or len(idem_key) > 120 or _CONTROL_RE.search(idem_key):
            return error_response("VALIDATION_ERROR", 400)

    raw = await _read_json_body(request)
    if isinstance(raw, JSONResponse):
        return raw

    try:
        body = OrderIntakeIn.model_validate(raw)
    except ValidationError:
        return error_response("VALIDATION_ERROR", 400)

    if body.details is not None and not _details_shape_ok(body.details):
        return error_response("VALIDATION_ERROR", 400)

    # b28: moneda bien formada pero fuera de la lista cerrada
    if not currencies.is_supported(body.payment.currency):
        return currencies.not_supported_response()

    if body.payment.status != "paid":
        return error_response(PAYMENT_NOT_CONFIRMED, 422)

    fingerprint = _body_fingerprint(raw)

    if idem_key is not None:
        previous = await find_order_by_idempotency_key(db, project_id, idem_key)
        if previous is not None:
            return _replay_or_conflict(previous[0], previous[1], fingerprint)

    # Solo se va a crear: aqui si se exige el rango de estimated_at (un reintento identico ya se resolvio arriba como repeticion)
    if body.estimated_at is not None and normalize_estimated_at(body.estimated_at) is None:
        return error_response("VALIDATION_ERROR", 400)

    order_id = str(uuid4())
    details = _build_details(body, order_reference(order_id))
    details_str = json.dumps(details, ensure_ascii=False)
    if len(details_str.encode("utf-8")) > DETAILS_MAX_BYTES:
        return error_response("UPLOAD_TOO_LARGE", 413)

    # payment.id no es llave: si ya hay ordenes con ese id en el proyecto se crea igual y se avisa con un warning
    warnings: List[str] = []
    if await count_orders_with_payment_id(db, project_id, body.payment.id) > 0:
        warnings.append("PAYMENT_ID_REPEATED")

    # Toda orden por endpoint queda de INVITADO (client_id NULL): el registro del chat no verifica el correo, asi que
    # vincular por correo dejaria a un tercero ver ordenes ajenas. El comprador cita `ORD-XXXXXXXX` o el id de pago.
    client_id: Optional[str] = None

    try:
        await db.execute(
            "INSERT INTO orders (id, project_id, type, title, details, status, client_id, source, payment_id,"
            " external_order_id, customer_email, customer_name, customer_external_id, idempotency_key,"
            " idempotency_hash, estimated_at, extra_details)"
            " VALUES (?, ?, ?, ?, ?, 'pending', ?, 'api', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                order_id, project_id, body.type, body.title, details_str, client_id, body.payment.id,
                body.external_order_id, body.customer.email, body.customer.name, body.customer.external_id,
                idem_key, fingerprint if idem_key is not None else None,
                body.estimated_at, dump_extra_details(body.extra_details or []),
            ),
        )
        await db.commit()
    except sqlite3.IntegrityError:
        # Carrera: otra peticion con la misma Idempotency-Key gano el indice unico. Se responde como reintento.
        # Sin rollback: la conexion es compartida y el INSERT fallido no deja nada pendiente (un rollback podria descartar
        # el INSERT sin commit de otra peticion en vuelo).
        winner = await find_order_by_idempotency_key(db, project_id, idem_key) if idem_key is not None else None
        if winner is None:
            logger.error("order intake insert failed without a matching idempotency key")
            return error_response("INTERNAL_ERROR", 500)
        return _replay_or_conflict(winner[0], winner[1], fingerprint)

    order_dict = await find_order(db, project_id, order_id)
    staff_dict = await find_order(db, project_id, order_id, include_payment_state=True)
    if order_dict is None or staff_dict is None:
        return error_response("INTERNAL_ERROR", 500)

    # El tablero (solo staff) recibe payment_state; la respuesta al comercio nunca lo lleva
    await _emit_order_updated(db, project_id, staff_dict, "created")
    return JSONResponse(status_code=201, content={"order": order_dict, "duplicate": False, "warnings": warnings})


# ---------------------------------------------------------------------------
# GET /integrations/orders?payment_id=...  y  GET /integrations/orders/{order_id}
# ---------------------------------------------------------------------------

@router.get("/orders")
async def list_intake_orders(
    payment_id: Optional[str] = Query(default=None, max_length=200),
    auth: dict = Depends(get_server_key_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> JSONResponse:
    project_id: str = auth["project"]["id"]
    if payment_id is None or not payment_id.strip():
        return error_response("VALIDATION_ERROR", 400)
    orders = await find_orders_by_payment_id(db, project_id, payment_id.strip())
    return JSONResponse(status_code=200, content={"orders": orders[:MAX_LOOKUP_ROWS]})


@router.get("/orders/{order_id}")
async def get_intake_order(
    order_id: str,
    auth: dict = Depends(get_server_key_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> JSONResponse:
    project_id: str = auth["project"]["id"]
    if not order_id or len(order_id) > 64:
        return error_response("NOT_FOUND", 404)
    order = await find_order(db, project_id, order_id)
    if order is None:
        # Tambien se acepta la referencia corta ORD-XXXXXXXX (con o sin prefijo), siempre dentro del proyecto
        order = await find_order_by_reference(db, project_id, order_id)
    if order is None:
        # Misma respuesta si no existe o es de otro proyecto: nunca se distingue
        return error_response("NOT_FOUND", 404)
    return JSONResponse(status_code=200, content={"order": order})

# ---------------------------------------------------------------------------
# Gestion de claves (solo admin, JWT normal)
# ---------------------------------------------------------------------------

class CreateKeyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(..., min_length=1, max_length=60)
    allowed_ips: Optional[List[str]] = Field(default=None, max_length=MAX_ALLOWED_IPS)

    @field_validator("label")
    @classmethod
    def _label(cls, value: str) -> str:
        value = _clean_text(value)
        if not value:
            raise ValueError("empty")
        return value


def _key_to_dict(row: aiosqlite.Row) -> dict:
    raw = row["allowed_ips"]
    try:
        allowed: Optional[list] = json.loads(raw) if raw else None
    except (ValueError, TypeError):
        allowed = None
    return {
        "id": row["id"],
        "label": row["label"],
        "key_prefix": row["key_prefix"],
        "allowed_ips": allowed,
        "created_at": row["created_at"],
        "last_used_at": row["last_used_at"],
        "revoked_at": row["revoked_at"],
    }


@router.post("/keys", status_code=201)
async def create_key(
    body: CreateKeyRequest,
    request: Request,
    scoped: dict = Depends(require_role("admin")),
    db: aiosqlite.Connection = Depends(get_db),
) -> JSONResponse:
    project_id: str = scoped["project"]["id"]

    allowed: Optional[List[str]] = None
    if body.allowed_ips:
        allowed = normalize_ip_list(body.allowed_ips)
        if allowed is None:
            return error_response("VALIDATION_ERROR", 400)

    key = generate_key()
    key_id = uuid4().hex
    prefix = visible_prefix(key)

    # El tope de claves activas se decide dentro del mismo INSERT (atomico, sin carrera entre dos creaciones)
    cursor = await db.execute(
        "INSERT INTO project_server_keys (id, project_id, label, key_prefix, key_hash, allowed_ips, created_by)"
        " SELECT ?, ?, ?, ?, ?, ?, ?"
        " WHERE (SELECT COUNT(*) FROM project_server_keys WHERE project_id = ? AND revoked_at IS NULL) < ?",
        (
            key_id, project_id, body.label, prefix, hash_key(key),
            json.dumps(allowed) if allowed else None, scoped["user_id"], project_id, MAX_ACTIVE_KEYS,
        ),
    )
    inserted = cursor.rowcount
    await cursor.close()
    await db.commit()
    if inserted < 1:
        return error_response(LIMIT_REACHED, 409)

    async with db.execute(
        "SELECT created_at FROM project_server_keys WHERE id = ? AND project_id = ?",
        (key_id, project_id),
    ) as cur:
        created = await cur.fetchone()

    await security_events.record_event(
        db, security_events.KIND_SERVER_KEY_CREATED, "info",
        {"key_prefix": prefix, "key_id": key_id, "actor_id": scoped["user_id"]},
        project_id=project_id, ip=client_ip(request),
    )

    # La clave completa viaja solo en esta respuesta y no debe quedar en caches
    return JSONResponse(
        status_code=201,
        content={
            "key": key,
            "id": key_id,
            "label": body.label,
            "key_prefix": prefix,
            "allowed_ips": allowed,
            "created_at": created["created_at"] if created is not None else None,
        },
        headers={"Cache-Control": "no-store"},
    )


@router.get("/keys")
async def list_keys(
    scoped: dict = Depends(require_role("admin")),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    async with db.execute(
        "SELECT id, label, key_prefix, allowed_ips, created_at, last_used_at, revoked_at"
        " FROM project_server_keys WHERE project_id = ? ORDER BY created_at DESC, rowid DESC",
        (project_id,),
    ) as cursor:
        rows = await cursor.fetchall()
    return {"keys": [_key_to_dict(row) for row in rows]}


@router.delete("/keys/{key_id}", status_code=204)
async def revoke_key(
    key_id: str,
    request: Request,
    scoped: dict = Depends(require_role("admin")),
    db: aiosqlite.Connection = Depends(get_db),
) -> Response:
    project_id: str = scoped["project"]["id"]
    async with db.execute(
        "SELECT id, key_prefix, revoked_at FROM project_server_keys WHERE id = ? AND project_id = ?",
        (key_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return error_response("NOT_FOUND", 404)

    if row["revoked_at"] is None:
        await db.execute(
            "UPDATE project_server_keys SET revoked_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
            " WHERE id = ? AND project_id = ? AND revoked_at IS NULL",
            (key_id, project_id),
        )
        await db.commit()
        await security_events.record_event(
            db, security_events.KIND_SERVER_KEY_REVOKED, "info",
            {"key_prefix": row["key_prefix"], "key_id": key_id, "actor_id": scoped["user_id"]},
            project_id=project_id, ip=client_ip(request),
        )
    return Response(status_code=204)
