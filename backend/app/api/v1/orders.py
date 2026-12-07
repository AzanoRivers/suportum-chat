"""
REST endpoints para gestion de ordenes.

POST   /orders              : crea orden (client/agent/admin)
POST   /orders/claim        : el comprador (client) vincula una compra de invitado probando posesion del comprobante (b22)
GET    /orders              : listado con filtros, busqueda, orden y paginacion en el servidor (b22)
GET    /orders/export       : mismos filtros y orden que el listado, sin paginar, como archivo .xlsx (staff, b35)
GET    /orders/{order_id}   : get individual con IDOR por rol
PATCH  /orders/{order_id}   : actualiza status, agent_id, details, estimated_at, payment_state y extra_details (b25)
DELETE /orders/{order_id}   : solo admin, retorna 204

Al crear y al hacer PATCH exitoso, emite order:updated via Socket.IO al room orders:board
en el namespace /<api_key>.
"""
import hmac
import json
import logging
import re
from dataclasses import dataclass
from typing import Optional, List, Dict, Any, Literal, Tuple, Union
from uuid import uuid4

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, Request, Response, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.core import currency as currencies, exports, rate_limit, role_names as roles, security_events, wallet
from app.core.bans import active_ban
from app.core.client_ip import client_ip
from app.core.guards import get_scoped_project, require_role
from app.core.errors import error_response
from app.core.order_fields import (
    ADMIN_SETTABLE_PAYMENT_STATES,
    dump_extra_details,
    load_extra_details,
    normalize_estimated_at,
    normalize_extra_details,
    parse_payment_state_filter,
)
from app.database import FOLD_FUNCTION, fold_text, get_db
from app.sockets.server import sio

logger = logging.getLogger("suportum")

router = APIRouter()

# ---------------------------------------------------------------------------
# Maquina de estados
# Claves: (status_actual, status_nuevo) -> set de roles permitidos
# ---------------------------------------------------------------------------

_VALID_TRANSITIONS: Dict[tuple, set] = {
    ("pending",   "active"):    {"agent", "admin"},
    ("pending",   "cancelled"): {"client", "agent", "admin"},
    ("active",    "taken"):     {"agent", "admin"},
    ("active",    "cancelled"): {"agent", "admin"},
    ("taken",     "completed"): {"agent", "admin"},
    ("completed", "settled"):   {"admin"},
    ("taken",     "cancelled"): {"agent", "admin"},
}

VALID_STATUSES: set = {"pending", "active", "taken", "completed", "settled", "cancelled"}

# Estados terminales: no pueden transicionar a ninguno. `completed` ya NO es terminal (b26): solo pasa a `settled`, y a `settled`
# se llega unicamente por el endpoint de pago (PATCH con status=settled se rechaza antes de mirar la transicion).
TERMINAL_STATUSES = frozenset({"settled", "cancelled"})
TERMINAL_STATUS = "settled"

# SELECT comun de lectura. LEFT JOIN: una orden de ingreso por API puede no tener cuenta de chat (client_id NULL).
# client_name sale de la cuenta si existe, si no del nombre y por ultimo del correo que declaro el comercio.
ORDER_SELECT = (
    "SELECT o.id, o.project_id, o.type, o.title, o.details, o.status,"
    "       o.client_id, COALESCE(c.username, o.customer_name, o.customer_email) AS client_name,"
    "       o.agent_id,  a.username AS agent_name,"
    "       o.created_at, o.updated_at,"
    "       o.source, o.payment_id, o.external_order_id, o.customer_email,"
    "       o.estimated_at, o.payment_state, o.extra_details"
    " FROM orders o"
    " LEFT JOIN users c ON o.client_id = c.id"
    " LEFT JOIN users a ON o.agent_id = a.id"
)

# Ordenes de ingreso por API (source='api'): estas claves de details las fija el comercio con su pago y NADIE las reescribe por
# PATCH (ni el cliente ni el staff). El staff si edita notas, prioridad y claves propias.
API_LOCKED_DETAILS_KEYS = ("reference", "amount", "currency", "payment", "items")

# GET /orders: tope temporal (el widget pide sin parametros y recibe hasta DEFAULT_LIST_LIMIT)
DEFAULT_LIST_LIMIT = 500
MAX_LIST_LIMIT = 1000

# Limite de tamano del campo details (50 KB)
DETAILS_MAX_BYTES = 50 * 1024


def validate_order_transition(current: str, new: str, role: str) -> bool:
    """
    Retorna True si la transicion de estado es valida para el rol dado.
    Retorna False en cualquier otro caso (incluyendo estado terminal).
    """
    if current in TERMINAL_STATUSES:
        return False
    allowed_roles = _VALID_TRANSITIONS.get((current, new))
    if allowed_roles is None:
        return False
    return role in allowed_roles


# ---------------------------------------------------------------------------
# Modelos de request
# ---------------------------------------------------------------------------

class CreateOrderRequest(BaseModel):
    type: str = Field(..., min_length=1, max_length=100)
    title: str = Field(..., min_length=1, max_length=200)
    details: Optional[Dict[str, Any]] = None
    # b25: los tipos se validan a mano para responder 403 (client) o 400 con codigos propios. `payment_state` se declara solo
    # para detectar que llego: por POST nadie lo fija (client: 403, staff: 400).
    estimated_at: Optional[Any] = None
    extra_details: Optional[Any] = None
    payment_state: Optional[Any] = None


class PatchOrderRequest(BaseModel):
    status: Optional[str] = None
    agent_id: Optional[str] = None
    details: Optional[Dict[str, Any]] = None
    # b25: `null` es un valor (limpiar estimated_at), por eso se distingue con model_fields_set
    estimated_at: Optional[Any] = None
    extra_details: Optional[Any] = None
    payment_state: Optional[Any] = None


def _details_currency_supported(details: Optional[Dict[str, Any]]) -> bool:
    """b28: `details.currency`, si viene (y no es null), debe ser un codigo de la lista cerrada. Sin moneda siempre vale."""
    if not isinstance(details, dict) or details.get("currency") is None:
        return True
    return currencies.is_supported(details.get("currency"))


def _preserve_locked_details(original_raw: Optional[str], incoming: Dict[str, Any]) -> Dict[str, Any]:
    """details nuevo de una orden api: las claves reservadas se conservan del original aunque el PATCH las envie o las omita."""
    try:
        original = json.loads(original_raw) if original_raw else {}
    except (ValueError, TypeError):
        original = {}
    if not isinstance(original, dict):
        original = {}
    merged = dict(incoming)
    for key in API_LOCKED_DETAILS_KEYS:
        if key in original:
            merged[key] = original[key]
        else:
            merged.pop(key, None)
    return merged


# ---------------------------------------------------------------------------
# Helper: construye dict de orden desde una row de DB
# ---------------------------------------------------------------------------

def order_reference(order_id: str) -> str:
    """Referencia corta de lectura humana (la que el comprador cita en un ticket): ORD- + 8 primeros del id en mayusculas."""
    return "ORD-" + str(order_id)[:8].upper()


def _row_to_order(row: aiosqlite.Row, include_payment_state: bool = False) -> dict:
    """
    Orden como dict. `payment_state` es INTERNO: solo sale con include_payment_state=True (respuestas a staff y el evento al room
    del tablero, que es solo de agent y admin). Por defecto NUNCA se incluye, asi un llamador nuevo no lo filtra por olvido.
    """
    raw_details = row["details"]
    if raw_details:
        try:
            parsed_details: dict = json.loads(raw_details)
        except (json.JSONDecodeError, ValueError):
            parsed_details = {}
    else:
        parsed_details = {}

    order = {
        "id":           row["id"],
        "project_id":   row["project_id"],
        "type":         row["type"],
        "title":        row["title"],
        "details":      parsed_details,
        "status":       row["status"],
        "client_id":    row["client_id"],
        "client_name":  row["client_name"],
        "agent_id":     row["agent_id"],
        "agent_name":   row["agent_name"],
        "created_at":   row["created_at"],
        "updated_at":   row["updated_at"],
        "source":         row["source"],
        "reference":         order_reference(row["id"]),
        "payment_id":        row["payment_id"],
        "external_order_id": row["external_order_id"],
        "customer_email": row["customer_email"],
        "estimated_at":   row["estimated_at"],
        "extra_details":  load_extra_details(row["extra_details"]),
    }
    if include_payment_state:
        order["payment_state"] = row["payment_state"]
    return order


def _view_for_role(row: aiosqlite.Row, role: str) -> dict:
    """Orden tal como la ve ese rol: el client nunca recibe payment_state."""
    return _row_to_order(row, include_payment_state=role in ("agent", "admin"))


# ---------------------------------------------------------------------------
# Helper: emite order:updated via Socket.IO
# ---------------------------------------------------------------------------

async def _emit_order_updated(
    db: aiosqlite.Connection,
    project_id: str,
    order_dict: dict,
    action: str,
) -> None:
    try:
        async with db.execute(
            "SELECT api_key FROM projects WHERE id = ? AND is_active = 1",
            (project_id,),
        ) as cursor:
            project_row = await cursor.fetchone()

        if project_row is not None:
            api_key: str = project_row["api_key"]
            namespace: str = "/" + api_key
            await sio.emit(
                "order:updated",
                {"order": order_dict, "action": action},
                room="orders:board",
                namespace=namespace,
            )
    except Exception:
        logger.exception("Error emitting order:updated for order %s", order_dict.get("id"))


# ---------------------------------------------------------------------------
# POST /orders
# ---------------------------------------------------------------------------

@router.post("", status_code=201)
async def create_order(
    body: CreateOrderRequest,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]

    if not body.type or not body.type.strip():
        return error_response("VALIDATION_ERROR", 400)

    if not body.title or not body.title.strip():
        return error_response("VALIDATION_ERROR", 400)

    role: str = scoped["role"]
    sent = body.model_fields_set
    if role == "client" and ("estimated_at" in sent or "payment_state" in sent):
        return error_response("FORBIDDEN", 403)
    if "payment_state" in sent:
        return error_response("VALIDATION_ERROR", 400)  # por POST nadie fija el estado de pago

    estimated_value: Optional[str] = None
    if body.estimated_at is not None:
        estimated_value = normalize_estimated_at(body.estimated_at)
        if estimated_value is None:
            return error_response("VALIDATION_ERROR", 400)
    extra_value: Optional[str] = None
    if body.extra_details is not None:
        extra_items = normalize_extra_details(body.extra_details)
        if extra_items is None:
            return error_response("VALIDATION_ERROR", 400)
        extra_value = dump_extra_details(extra_items)

    details_str: Optional[str] = None
    if body.details is not None:
        if not _details_currency_supported(body.details):
            return currencies.not_supported_response()
        details_str = json.dumps(body.details)
        if len(details_str.encode("utf-8")) > DETAILS_MAX_BYTES:
            return error_response("UPLOAD_TOO_LARGE", 413)

    order_id = str(uuid4())

    await db.execute(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id, estimated_at, extra_details)"
        " VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)",
        (order_id, project_id, body.type.strip(), body.title.strip(), details_str, user_id, estimated_value, extra_value),
    )
    await db.commit()

    async with db.execute(
        ORDER_SELECT
        + " WHERE o.id = ? AND o.project_id = ?",
        (order_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()

    if row is None:
        return error_response("INTERNAL_ERROR", 500)

    # El evento va al tablero (solo staff): lleva payment_state. La respuesta, segun el rol de quien crea.
    await _emit_order_updated(db, project_id, _row_to_order(row, include_payment_state=True), "created")

    return {"order": _view_for_role(row, role)}


# ---------------------------------------------------------------------------
# POST /orders/claim (b22)
# ---------------------------------------------------------------------------

CLAIM_USER_MAX_FAILS = 5
CLAIM_IP_MAX_FAILS = 20
CLAIM_WINDOW_SECONDS = 3600
CLAIM_MAX_CANDIDATES = 20
_CLAIM_REFERENCE_RE = re.compile(r"(?:ORD-)?([0-9A-F]{8})", re.IGNORECASE)
# Prefijo que no puede coincidir con ningun id (los ids son hex y guiones): una referencia mal formada hace el mismo trabajo
_CLAIM_NO_MATCH_PREFIX = "--------"


class ClaimRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reference: str = Field(..., max_length=12)
    payment_id: str = Field(..., max_length=200)


def _same(left: str, right: str) -> bool:
    """Igualdad en tiempo constante entre dos textos (comparados como bytes UTF-8)."""
    return hmac.compare_digest(left.encode("utf-8"), right.encode("utf-8"))


async def _claim_candidates(db: aiosqlite.Connection, project_id: str, prefix: str) -> List[aiosqlite.Row]:
    async with db.execute(
        "SELECT o.id, o.payment_id, o.customer_email FROM orders o"
        " WHERE o.project_id = ? AND o.source = 'api' AND o.client_id IS NULL AND upper(substr(o.id, 1, 8)) = ?"
        " ORDER BY o.id LIMIT ?",
        (project_id, prefix, CLAIM_MAX_CANDIDATES),
    ) as cursor:
        return list(await cursor.fetchall())


async def _evaluate_claim(
    db: aiosqlite.Connection, project_id: str, user_id: str, reference: str, payment_id: str
) -> Optional[str]:
    """
    Id de la unica orden reclamable, o None. Hace SIEMPRE el mismo trabajo (consulta, lectura de la cuenta, bloqueo y una
    comparacion en tiempo constante por candidata y campo) acierte o falle, para que nada distinga el motivo del fallo.
    """
    match = _CLAIM_REFERENCE_RE.fullmatch(reference.strip())
    prefix = match.group(1).upper() if match is not None else _CLAIM_NO_MATCH_PREFIX
    sent_payment = payment_id.strip()

    candidates = await _claim_candidates(db, project_id, prefix)

    async with db.execute(
        "SELECT email FROM users WHERE id = ? AND project_id = ? AND is_active = 1 AND role = 'client'",
        (user_id, project_id),
    ) as cursor:
        user_row = await cursor.fetchone()
    account_email = (user_row["email"] if user_row is not None else "").strip().lower()
    banned = await active_ban(db, project_id, user_id) is not None

    eligible = user_row is not None and not banned and match is not None and bool(sent_payment) and bool(account_email)
    rows: List[Tuple[str, str, str]] = [
        (r["id"], r["payment_id"] or "", (r["customer_email"] or "").strip().lower()) for r in candidates
    ]
    if not rows:
        rows = [("", "", "")]  # misma cantidad minima de comparaciones cuando no hay candidatas
    matches: List[str] = []
    for order_id, stored_payment, stored_email in rows:
        payment_ok = _same(sent_payment, stored_payment)
        email_ok = _same(account_email, stored_email)
        if payment_ok and email_ok and eligible and order_id and stored_payment and stored_email:
            matches.append(order_id)
    return matches[0] if len(matches) == 1 else None


@router.post("/claim")
async def claim_order(
    body: ClaimRequest,
    request: Request,
    scoped: dict = Depends(require_role("client")),
    db: aiosqlite.Connection = Depends(get_db),
) -> Any:
    # El proyecto y el usuario salen SIEMPRE del JWT: nada del cuerpo los elige
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    ip = client_ip(request)
    user_key = "order_claim_fail:user:" + user_id
    ip_key = "order_claim_fail:ip:" + ip

    # El intento se registra ANTES de evaluar (sin await entre el chequeo y el registro), asi una rafaga paralela no pasa
    # el tope. Si resulta exito se descuenta: solo los fallos cuentan. Quien ya llego al tope no registra nada mas.
    if not rate_limit.check_rate_limit(user_key, CLAIM_USER_MAX_FAILS, CLAIM_WINDOW_SECONDS):
        return error_response("RATE_LIMITED", 429, {"Retry-After": str(CLAIM_WINDOW_SECONDS)})
    if not rate_limit.check_rate_limit(ip_key, CLAIM_IP_MAX_FAILS, CLAIM_WINDOW_SECONDS):
        rate_limit.release_attempt(user_key)
        return error_response("RATE_LIMITED", 429, {"Retry-After": str(CLAIM_WINDOW_SECONDS)})

    claimed_id = await _evaluate_claim(db, project_id, user_id, body.reference, body.payment_id)

    if claimed_id is not None:
        # Condicion en el propio UPDATE: si otra peticion la vinculo antes, esta no cambia nada y falla igual que el resto
        cursor = await db.execute(
            "UPDATE orders SET client_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
            " WHERE id = ? AND project_id = ? AND source = 'api' AND client_id IS NULL",
            (user_id, claimed_id, project_id),
        )
        changed = cursor.rowcount
        await cursor.close()
        await db.commit()
        if changed != 1:
            claimed_id = None

    if claimed_id is None:
        # Sin referencia ni id de pago: solo quien intento y cuantas veces (agregado por IP y hora)
        await security_events.record_aggregated(
            db, security_events.KIND_ORDER_CLAIM_FAILED, ip, user_id, {"user_id": user_id, "project_id": project_id}
        )
        return error_response("NOT_FOUND", 404)

    # Exito: el intento no cuenta (los fallos previos se conservan, un exito no los reinicia)
    rate_limit.release_attempt(user_key)
    rate_limit.release_attempt(ip_key)

    async with db.execute(
        ORDER_SELECT + " WHERE o.id = ? AND o.project_id = ?", (claimed_id, project_id)
    ) as cursor:
        row = await cursor.fetchone()
    if row is None:
        return error_response("INTERNAL_ERROR", 500)
    order_dict = _row_to_order(row)  # el client no recibe payment_state

    await security_events.record_event(
        db, security_events.KIND_ORDER_CLAIM_SUCCESS, "info",
        {"user_id": user_id, "order_id": claimed_id}, project_id=project_id, ip=ip,
    )
    await _emit_order_updated(db, project_id, _row_to_order(row, include_payment_state=True), "updated")
    return {"order": order_dict}


# ---------------------------------------------------------------------------
# GET /orders (b22: filtros, busqueda, orden y paginacion en el servidor)
# ---------------------------------------------------------------------------

# Limite cuando la peticion pagina u ordena explicitamente (el widget): sin offset ni sort rige el tope de compatibilidad.
MAX_PAGED_LIMIT = 200
MAX_TYPE_FILTERS = 20
MAX_SEARCH_LENGTH = 100
MAX_TYPES_RETURNED = 50

# FROM de conteos y tipos: mismos JOIN que ORDER_SELECT para que `q` pueda buscar por nombre de cliente y de agente.
_AGG_FROM = " FROM orders o LEFT JOIN users c ON o.client_id = c.id LEFT JOIN users a ON o.agent_id = a.id"

# Prioridad y monto salen de details (JSON). json_valid protege de un details que no sea JSON; CASE evalua perezosamente.
_PRIORITY_JSON = "CASE WHEN json_valid(o.details) THEN json_extract(o.details, '$.priority') END"
_PRIORITY_RANK_SQL = (
    "CASE " + _PRIORITY_JSON + " WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'low' THEN 1 ELSE 2 END"
)
_AMOUNT_SQL = (
    "CASE WHEN json_valid(o.details) AND json_type(o.details, '$.amount') IN ('integer', 'real')"
    " THEN json_extract(o.details, '$.amount') END"
)
# Lista blanca fija del orden: nada que venga del cliente se interpola en el SQL, solo se elige una entrada de aqui.
_SORT_COLUMNS: Dict[str, str] = {"activity": "o.updated_at", "created": "o.created_at"}

_json_ok: Optional[bool] = None


async def _json_available(db: aiosqlite.Connection) -> bool:
    """True si este SQLite tiene JSON1 (se comprueba una vez). Si no, amount/priority caen a un orden estable por updated_at."""
    global _json_ok
    if _json_ok is None:
        try:
            async with db.execute("SELECT json_valid('{}'), json_extract('[1]', '$[0]')") as cursor:
                await cursor.fetchone()
            _json_ok = True
        except Exception:
            logger.warning("SQLite without JSON1: order listing sorts by updated_at and filters priority by text")
            _json_ok = False
    return _json_ok


def _like_term(raw: str) -> str:
    """Patron `%termino%` normalizado (sin acentos ni mayusculas) con el escape de %, _ y barra invertida para LIKE ... ESCAPE."""
    folded = fold_text(raw.strip())
    escaped = folded.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return "%" + escaped + "%"


def _search_condition(term: str) -> Tuple[str, List[object]]:
    """Condicion OR sobre los campos buscables. Una sola condicion: el resto se une con AND y nunca la amplia."""
    fields = [
        "o.title",
        "'ORD-' || substr(o.id, 1, 8)",
        "o.type",
        "COALESCE(c.username, o.customer_name, o.customer_email)",
        "a.username",
        "o.customer_email",
        "o.payment_id",
        "o.external_order_id",
    ]
    pattern = _like_term(term)
    parts = [FOLD_FUNCTION + "(" + field + ") LIKE ? ESCAPE '\\'" for field in fields]
    return "(" + " OR ".join(parts) + ")", [pattern] * len(fields)


def _order_by(sort: str, direction: str, json_ok: bool) -> str:
    """ORDER BY completo. Los sin valor van al final con cualquier direccion y `o.id` desempata (mismo sentido)."""
    dir_sql = "ASC" if direction == "asc" else "DESC"
    if sort == "estimated":
        return "o.estimated_at IS NULL, o.estimated_at %s, o.id %s" % (dir_sql, dir_sql)
    if sort in _SORT_COLUMNS:
        return "%s %s, o.id %s" % (_SORT_COLUMNS[sort], dir_sql, dir_sql)
    if not json_ok:
        return "o.updated_at %s, o.id %s" % (dir_sql, dir_sql)
    if sort == "amount":
        return "(%s) IS NULL, (%s) %s, o.id %s" % (_AMOUNT_SQL, _AMOUNT_SQL, dir_sql, dir_sql)
    return "%s %s, o.id %s" % (_PRIORITY_RANK_SQL, dir_sql, dir_sql)  # priority


def _priority_condition(priority: str, json_ok: bool) -> Tuple[str, List[object]]:
    if json_ok:
        return "COALESCE(" + _PRIORITY_JSON + ", 'normal') = ?", [priority]

    # Sin JSON1: busqueda textual de la clave serializada por json.dumps (con o sin espacio tras los dos puntos)
    def has(value: str) -> str:
        return (
            "(COALESCE(o.details, '') LIKE '%\"priority\": \"" + value + "\"%'"
            " OR COALESCE(o.details, '') LIKE '%\"priority\":\"" + value + "\"%')"
        )

    if priority == "normal":
        return "NOT (" + " OR ".join(has(v) for v in ("low", "high", "urgent")) + ")", []
    return has(priority), []


@dataclass
class OrderFilters:
    """
    Condiciones acumuladas de un listado de ordenes (b35: las comparten GET /orders y GET /orders/export). Los parametros van
    siempre enlazados. `base` es todo salvo status y type, que se guardan aparte porque los conteos y los tipos excluyen uno.
    """
    base: List[str]
    base_params: List[object]
    status_conditions: List[str]
    status_params: List[object]
    type_conditions: List[str]
    type_params: List[object]
    json_ok: bool

    def conditions(self, with_status: bool = True, with_type: bool = True) -> List[str]:
        return (
            self.base
            + (self.status_conditions if with_status else [])
            + (self.type_conditions if with_type else [])
        )

    def params(self, with_status: bool = True, with_type: bool = True) -> List[object]:
        return (
            self.base_params
            + (self.status_params if with_status else [])
            + (self.type_params if with_type else [])
        )


async def _build_order_filters(
    db: aiosqlite.Connection,
    project_id: str,
    user_id: str,
    role: str,
    status: Optional[str],
    agent_id: Optional[str],
    client_id: Optional[str],
    type_param: Optional[str],
    priority: Optional[str],
    assignment: Optional[str],
    source: Optional[str],
    q: Optional[str],
    payment_state: Optional[str],
) -> Union[OrderFilters, JSONResponse]:
    """
    Reglas y validaciones de filtros de ordenes, en un solo lugar. Devuelve los filtros o la respuesta de error ya armada
    (VALIDATION_ERROR 400, FORBIDDEN 403): nunca lanza. El alcance por proyecto (y por dueno para un client) sale de aqui.
    """
    type_filters: List[str] = []
    if type_param is not None:
        type_filters = [t.strip() for t in type_param.split(",") if t.strip()]
        if len(type_filters) > MAX_TYPE_FILTERS or any(len(t) > 100 for t in type_filters):
            return error_response("VALIDATION_ERROR", 400)

    # b25: el estado de pago es interno. Un client que lo use como filtro recibe 403 (no hay filtro ni pista para el).
    payment_filters: List[str] = []
    if payment_state is not None:
        if role == "client":
            return error_response("FORBIDDEN", 403)
        parsed_filters = parse_payment_state_filter(payment_state)
        if parsed_filters is None:
            return error_response("VALIDATION_ERROR", 400)
        payment_filters = parsed_filters

    json_ok = await _json_available(db)

    # Condiciones por acumulacion, parametros siempre enlazados. `base` es todo salvo status y type.
    base: List[str] = ["o.project_id = ?"]
    base_params: List[object] = [project_id]

    if role == "client":
        # Client solo ve sus propias ordenes: ni client_id, agent_id, assignment, source ni q lo amplian
        base.append("o.client_id = ?")
        base_params.append(user_id)
    else:
        if client_id is not None:
            base.append("o.client_id = ?")
            base_params.append(client_id)
        if agent_id is not None:
            base.append("o.agent_id = ?")
            base_params.append(user_id if agent_id == "me" else agent_id)
        if assignment == "mine":
            base.append("o.agent_id = ?")
            base_params.append(user_id)
        elif assignment == "unassigned":
            base.append("o.agent_id IS NULL")
        if source is not None:
            base.append("o.source = ?")
            base_params.append(source)

    if payment_filters:
        states = [p for p in payment_filters if p != "none"]
        pieces: List[str] = []
        if states:
            pieces.append("o.payment_state IN (" + ", ".join("?" for _ in states) + ")")
            base_params.extend(states)
        if "none" in payment_filters:
            pieces.append("o.payment_state IS NULL")
        base.append("(" + " OR ".join(pieces) + ")")

    if priority is not None:
        cond, cond_params = _priority_condition(priority, json_ok)
        base.append(cond)
        base_params.extend(cond_params)

    if q is not None and q.strip():
        cond, cond_params = _search_condition(q)
        base.append(cond)
        base_params.extend(cond_params)

    status_conditions: List[str] = []
    status_params: List[object] = []
    if status is not None:
        requested_statuses = [s.strip() for s in status.split(",") if s.strip()]
        valid_requested = [s for s in requested_statuses if s in VALID_STATUSES]
        if valid_requested:
            status_conditions.append("o.status IN (" + ", ".join("?" for _ in valid_requested) + ")")
            status_params.extend(valid_requested)

    type_conditions: List[str] = []
    type_params: List[object] = []
    if type_filters:
        type_conditions.append("o.type IN (" + ", ".join("?" for _ in type_filters) + ")")
        type_params.extend(type_filters)

    return OrderFilters(base, base_params, status_conditions, status_params, type_conditions, type_params, json_ok)


@router.get("")
async def list_orders(
    status: Optional[str] = Query(default=None),
    agent_id: Optional[str] = Query(default=None),
    client_id: Optional[str] = Query(default=None),
    type: Optional[str] = Query(default=None, max_length=2200),
    priority: Optional[Literal["low", "normal", "high", "urgent"]] = Query(default=None),
    assignment: Optional[Literal["all", "mine", "unassigned"]] = Query(default=None),
    source: Optional[Literal["chat", "api"]] = Query(default=None),
    q: Optional[str] = Query(default=None, max_length=MAX_SEARCH_LENGTH),
    payment_state: Optional[str] = Query(default=None, max_length=100),
    sort: Optional[Literal["activity", "created", "amount", "priority", "estimated"]] = Query(default=None),
    dir: Optional[Literal["asc", "desc"]] = Query(default=None),
    limit_param: Optional[int] = Query(default=None, alias="limit", ge=1, le=MAX_LIST_LIMIT),
    offset: Optional[int] = Query(default=None, ge=0, le=10_000_000),
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> Any:
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    role: str = scoped["role"]

    # Un `limit` explicito junto con offset o sort (el widget) admite como maximo 200. Sin offset ni sort rige el tope de
    # compatibilidad (1000), y sin `limit` el defecto es 500.
    limit: int = DEFAULT_LIST_LIMIT if limit_param is None else limit_param
    if limit_param is not None and (offset is not None or sort is not None) and limit_param > MAX_PAGED_LIMIT:
        return error_response("VALIDATION_ERROR", 400)

    filters = await _build_order_filters(
        db, project_id, user_id, role, status, agent_id, client_id, type, priority, assignment, source, q, payment_state
    )
    if isinstance(filters, JSONResponse):
        return filters
    json_ok = filters.json_ok

    # Pagina: todos los filtros
    page_sql = (
        ORDER_SELECT + " WHERE " + " AND ".join(filters.conditions())
        + " ORDER BY " + _order_by(sort or "activity", dir or "desc", json_ok) + " LIMIT ? OFFSET ?"
    )
    page_params = filters.params() + [limit, offset or 0]
    async with db.execute(page_sql, tuple(page_params)) as cursor:
        rows = await cursor.fetchall()

    # total: todos los filtros
    total_sql = "SELECT COUNT(*)" + _AGG_FROM + " WHERE " + " AND ".join(filters.conditions())
    async with db.execute(total_sql, tuple(filters.params())) as cursor:
        total_row = await cursor.fetchone()

    # counts: todos los filtros MENOS status
    counts_sql = (
        "SELECT o.status, COUNT(*)" + _AGG_FROM + " WHERE " + " AND ".join(filters.conditions(with_status=False))
        + " GROUP BY o.status"
    )
    async with db.execute(counts_sql, tuple(filters.params(with_status=False))) as cursor:
        count_rows = await cursor.fetchall()
    counts: Dict[str, int] = {name: 0 for name in ("pending", "active", "taken", "completed", "settled", "cancelled")}
    for count_row in count_rows:
        counts[count_row[0]] = int(count_row[1])

    # types: todos los filtros MENOS type
    types_sql = (
        "SELECT DISTINCT o.type" + _AGG_FROM + " WHERE " + " AND ".join(filters.conditions(with_type=False))
        + " ORDER BY o.type LIMIT ?"
    )
    async with db.execute(types_sql, tuple(filters.params(with_type=False) + [MAX_TYPES_RETURNED])) as cursor:
        type_rows = await cursor.fetchall()

    return {
        "orders": [_view_for_role(row, role) for row in rows],
        "total": int(total_row[0]) if total_row is not None else 0,
        "limit": limit,
        "offset": offset or 0,
        "counts": counts,
        "types": [row[0] for row in type_rows],
    }


# ---------------------------------------------------------------------------
# GET /orders/export (b35): mismos filtros y orden que el listado, sin paginar, como .xlsx. Va ANTES de /{order_id}.
# ---------------------------------------------------------------------------

@router.get("/export")
async def export_orders(
    request: Request,
    status: Optional[str] = Query(default=None),
    agent_id: Optional[str] = Query(default=None),
    client_id: Optional[str] = Query(default=None),
    type: Optional[str] = Query(default=None, max_length=2200),
    priority: Optional[Literal["low", "normal", "high", "urgent"]] = Query(default=None),
    assignment: Optional[Literal["all", "mine", "unassigned"]] = Query(default=None),
    source: Optional[Literal["chat", "api"]] = Query(default=None),
    q: Optional[str] = Query(default=None, max_length=MAX_SEARCH_LENGTH),
    payment_state: Optional[str] = Query(default=None, max_length=100),
    sort: Optional[Literal["activity", "created", "amount", "priority", "estimated"]] = Query(default=None),
    dir: Optional[Literal["asc", "desc"]] = Query(default=None),
    lang: Optional[str] = Query(default=None, max_length=20),
    scoped: dict = Depends(require_role("agent", "admin")),
    db: aiosqlite.Connection = Depends(get_db),
) -> Any:
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    role: str = scoped["role"]

    if not exports.allow_export(user_id):
        return error_response("RATE_LIMITED", 429, {"Retry-After": str(exports.EXPORT_WINDOW_SECONDS)})

    filters = await _build_order_filters(
        db, project_id, user_id, role, status, agent_id, client_id, type, priority, assignment, source, q, payment_state
    )
    if isinstance(filters, JSONResponse):
        return filters

    # Una fila de mas basta para saber que se paso del tope: no se genera nada y el usuario afina los filtros
    sql = (
        ORDER_SELECT + " WHERE " + " AND ".join(filters.conditions())
        + " ORDER BY " + _order_by(sort or "activity", dir or "desc", filters.json_ok) + " LIMIT ?"
    )
    async with db.execute(sql, tuple(filters.params() + [exports.MAX_EXPORT_ROWS + 1])) as cursor:
        rows = await cursor.fetchall()
    if len(rows) > exports.MAX_EXPORT_ROWS:
        return error_response(exports.CODE_TOO_LARGE, 422)

    names = await roles.get_names(db, project_id) or roles.empty_names()
    orders = [_view_for_role(row, role) for row in rows]
    content = await exports.render(exports.build_orders_file, orders, exports.resolve_lang(lang), names)
    if content is None:
        return error_response("INTERNAL_ERROR", 500)

    await exports.record_export(db, request, project_id, user_id, exports.RESOURCE_ORDERS, len(orders))
    return exports.xlsx_response(content, "orders")


# ---------------------------------------------------------------------------
# GET /orders/{order_id}
# ---------------------------------------------------------------------------

@router.get("/{order_id}")
async def get_order(
    order_id: str,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    role: str = scoped["role"]

    base_select = ORDER_SELECT

    if role == "admin":
        query = base_select + " WHERE o.id = ? AND o.project_id = ?"
        fetch_params: tuple = (order_id, project_id)

    elif role == "agent":
        query = base_select + " WHERE o.id = ? AND o.project_id = ?"
        fetch_params = (order_id, project_id)

    else:
        # Client: solo sus propias ordenes; retorna 404 si no es suya (IDOR)
        query = base_select + " WHERE o.id = ? AND o.project_id = ? AND o.client_id = ?"
        fetch_params = (order_id, project_id, user_id)

    async with db.execute(query, fetch_params) as cursor:
        row = await cursor.fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")

    return {"order": _view_for_role(row, role)}


# ---------------------------------------------------------------------------
# PATCH /orders/{order_id}
# ---------------------------------------------------------------------------

@router.patch("/{order_id}")
async def patch_order(
    order_id: str,
    body: PatchOrderRequest,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    user_id: str = scoped["user_id"]
    role: str = scoped["role"]

    # Obtener orden actual con IDOR segun rol
    if role == "admin":
        fetch_query = (
            "SELECT id, status, agent_id, client_id, source, details, payment_state"
            " FROM orders WHERE id = ? AND project_id = ?"
        )
        fetch_params: tuple = (order_id, project_id)

    elif role == "agent":
        fetch_query = (
            "SELECT id, status, agent_id, client_id, source, details, payment_state"
            " FROM orders WHERE id = ? AND project_id = ?"
        )
        fetch_params = (order_id, project_id)

    else:
        # Client: solo sus propias ordenes
        fetch_query = (
            "SELECT id, status, agent_id, client_id, source, details, payment_state"
            " FROM orders WHERE id = ? AND project_id = ? AND client_id = ?"
        )
        fetch_params = (order_id, project_id, user_id)

    async with db.execute(fetch_query, fetch_params) as cursor:
        current_row = await cursor.fetchone()

    if current_row is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")

    current_status: str = current_row["status"]
    new_status: Optional[str] = body.status
    new_agent_id: Optional[str] = body.agent_id
    new_details: Optional[Dict[str, Any]] = body.details
    is_api_order: bool = current_row["source"] == "api"
    sent = body.model_fields_set

    # b25: permisos por campo, antes de validar valores (un client que lo envie recibe 403 aunque el valor sea invalido)
    if "estimated_at" in sent and role == "client":
        return error_response("FORBIDDEN", 403)
    if "payment_state" in sent and role != "admin":
        return error_response("FORBIDDEN", 403)

    estimated_set = "estimated_at" in sent
    new_estimated: Optional[str] = None
    if estimated_set and body.estimated_at is not None:
        new_estimated = normalize_estimated_at(body.estimated_at)
        if new_estimated is None:
            return error_response("VALIDATION_ERROR", 400)

    payment_state_set = "payment_state" in sent
    new_payment_state: Optional[str] = None
    if payment_state_set:
        # Solo `voided` y `held`: los demas estados (y limpiar el estado) los fija el endpoint de pago de b26
        if not isinstance(body.payment_state, str) or body.payment_state not in ADMIN_SETTABLE_PAYMENT_STATES:
            return error_response("VALIDATION_ERROR", 400)
        new_payment_state = body.payment_state

    extra_set = "extra_details" in sent
    new_extra: Optional[str] = None
    if extra_set:
        extra_items = normalize_extra_details(body.extra_details)
        if extra_items is None:
            return error_response("VALIDATION_ERROR", 400)
        new_extra = dump_extra_details(extra_items)

    if new_details is not None and is_api_order:
        # El comprador no toca el contenido de una orden de pago, y el staff no reescribe monto, pago, items ni referencia
        if role == "client":
            return error_response("FORBIDDEN", 403)
        new_details = _preserve_locked_details(current_row["details"], new_details)
    elif new_details is not None and not _details_currency_supported(new_details):
        return currencies.not_supported_response()

    # Validar transicion de estado si se solicita
    if new_status is not None:
        if new_status not in VALID_STATUSES or new_status == "settled":
            return error_response("VALIDATION_ERROR", 400)
        if new_status != current_status:
            if not validate_order_transition(current_status, new_status, role):
                return error_response("INVALID_TRANSITION", 400)

    # Validar permisos al cambiar agent_id
    if new_agent_id is not None:
        # Client no puede asignar agente
        if role == "client":
            return error_response("FORBIDDEN", 403)
        # Agent solo puede asignarse a si mismo
        if role == "agent" and new_agent_id != user_id:
            return error_response("FORBIDDEN", 403)
        # Verificar que el nuevo agent existe en el proyecto con role agent
        async with db.execute(
            "SELECT id FROM users WHERE id = ? AND project_id = ? AND role = 'agent' AND is_active = 1",
            (new_agent_id, project_id),
        ) as cursor:
            agent_row = await cursor.fetchone()
        if agent_row is None:
            return error_response("USER_NOT_FOUND", 404)

    # Validar tamano de details si se proporciona
    details_str: Optional[str] = None
    if new_details is not None:
        details_str = json.dumps(new_details)
        if len(details_str.encode("utf-8")) > DETAILS_MAX_BYTES:
            return error_response("UPLOAD_TOO_LARGE", 413)

    # Si no hay nada que cambiar, retornar error
    if (
        new_status is None and new_agent_id is None and new_details is None
        and not estimated_set and not payment_state_set and not extra_set
    ):
        return error_response("VALIDATION_ERROR", 400)

    def build_update(status_value: Optional[str]) -> Tuple[str, tuple]:
        """UPDATE dinamico; `status_value` es el estado final (puede diferir de `new_status`: completed pasa a settled)."""
        set_clauses: List[str] = []
        update_params: List[object] = []
        if status_value is not None:
            set_clauses.append("status = ?")
            update_params.append(status_value)
        if new_agent_id is not None:
            set_clauses.append("agent_id = ?")
            update_params.append(new_agent_id)
        if new_details is not None:
            set_clauses.append("details = ?")
            update_params.append(details_str)
        if estimated_set:
            set_clauses.append("estimated_at = ?")
            update_params.append(new_estimated)
        if payment_state_set:
            set_clauses.append("payment_state = ?")
            update_params.append(new_payment_state)
        if extra_set:
            set_clauses.append("extra_details = ?")
            update_params.append(new_extra)
        set_clauses.append("updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')")
        update_params.append(order_id)
        update_params.append(project_id)
        return "UPDATE orders SET " + ", ".join(set_clauses) + " WHERE id = ? AND project_id = ?", tuple(update_params)

    if payment_state_set or new_status == "completed":
        # b26: lo que toca el dinero (marcar payment_state, completar y quiza liquidar) se decide y escribe en UNA transaccion
        # con candado de escritura, leyendo el estado y el libro DENTRO de ella. Asi un pago en paralelo no deja una marca
        # `voided` sobre dinero vigente ni una orden `completed` con un `paid` vigente.
        async def work(conn: aiosqlite.Connection) -> Any:
            async with conn.execute(
                "SELECT status FROM orders WHERE id = ? AND project_id = ?", (order_id, project_id)
            ) as cursor:
                fresh = await cursor.fetchone()
            if fresh is None:
                return wallet.TxFail("NOT_FOUND", 404)
            fresh_status: str = fresh["status"]
            live_paid, has_entries = await wallet.ledger_state(conn, project_id, order_id)
            if new_status is not None and new_status != fresh_status and not validate_order_transition(fresh_status, new_status, role):
                return wallet.TxFail("INVALID_TRANSITION", 400)
            final_status = new_status
            if new_status == "completed" and fresh_status != "completed" and live_paid:
                final_status = "settled"
            if payment_state_set:
                effective_status = final_status or fresh_status
                if new_payment_state == "voided" and has_entries:
                    return wallet.TxFail("PAYMENT_ENDPOINT_REQUIRED", 409)
                if new_payment_state == "held":
                    if effective_status == "cancelled":
                        return wallet.TxFail("ORDER_CANCELLED", 409)
                    if effective_status == "settled":
                        return wallet.TxFail("ALREADY_SETTLED", 409)
                    if live_paid:
                        return wallet.TxFail("PAYMENT_ENDPOINT_REQUIRED", 409)
            sql, params = build_update(final_status)
            await conn.execute(sql, params)
            return {"ok": True}

        outcome = await wallet.run_transaction(work)
        if isinstance(outcome, wallet.TxFail):
            return error_response(outcome.code, outcome.status)
    else:
        sql, params = build_update(new_status)
        await db.execute(sql, params)
        await db.commit()

    # Leer orden actualizada con JOINs
    async with db.execute(
        ORDER_SELECT
        + " WHERE o.id = ? AND o.project_id = ?",
        (order_id, project_id),
    ) as cursor:
        updated_row = await cursor.fetchone()

    if updated_row is None:
        return error_response("INTERNAL_ERROR", 500)

    await _emit_order_updated(db, project_id, _row_to_order(updated_row, include_payment_state=True), "updated")

    return {"order": _view_for_role(updated_row, role)}


# ---------------------------------------------------------------------------
# DELETE /orders/{order_id}
# ---------------------------------------------------------------------------

@router.delete("/{order_id}", status_code=204)
async def delete_order(
    order_id: str,
    scoped: dict = Depends(get_scoped_project),
    db: aiosqlite.Connection = Depends(get_db),
) -> Response:
    role: str = scoped["role"]

    if role != "admin":
        raise HTTPException(status_code=403, detail="FORBIDDEN")

    project_id: str = scoped["project"]["id"]

    async with db.execute(
        "SELECT id FROM orders WHERE id = ? AND project_id = ?",
        (order_id, project_id),
    ) as cursor:
        row = await cursor.fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")

    await db.execute(
        "DELETE FROM orders WHERE id = ? AND project_id = ?",
        (order_id, project_id),
    )
    await db.commit()

    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Pago de la orden (b26): POST /orders/{id}/payment (solo admin) y GET /orders/{id}/payments (staff)
# ---------------------------------------------------------------------------

_IDEM_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")
PAYMENT_NOTE_MAX = 500


class PaymentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Los tipos se validan a mano para responder siempre `400 VALIDATION_ERROR`
    state: Optional[Any] = None
    amount: Optional[Any] = None
    currency: Optional[Any] = None
    note: Optional[Any] = None


def _parse_payment_body(body: PaymentRequest) -> Optional[Dict[str, Any]]:
    """Cuerpo normalizado del pago, o None si es invalido."""
    state = body.state
    if not isinstance(state, str) or state not in wallet.PAYMENT_ENDPOINT_STATES:
        return None
    amount = body.amount
    if state in wallet.MONEY_STATES:
        if not wallet.valid_amount(amount):
            return None
    elif amount is not None:
        return None
    currency = body.currency
    if currency is not None and not wallet.valid_currency(currency):
        return None
    note = body.note
    if note is not None:
        if not isinstance(note, str):
            return None
        note = note.strip()
        if len(note) > PAYMENT_NOTE_MAX or _IDEM_CONTROL_RE.search(note.replace("\n", " ").replace("\t", " ")):
            return None
        note = note or None
    return {"state": state, "amount": amount, "currency": currency, "note": note}


async def _payment_view(db: aiosqlite.Connection, project_id: str, order_id: str, payment_id: str) -> Optional[dict]:
    async with db.execute(
        "SELECT id, order_id, state, amount, currency, note, created_by, created_at FROM order_payments"
        " WHERE id = ? AND project_id = ? AND order_id = ?",
        (payment_id, project_id, order_id),
    ) as cursor:
        row = await cursor.fetchone()
    return dict(row) if row is not None else None


@router.post("/{order_id}/payment")
async def pay_order(
    order_id: str,
    body: PaymentRequest,
    request: Request,
    scoped: dict = Depends(require_role("admin")),
    db: aiosqlite.Connection = Depends(get_db),
):
    project_id: str = scoped["project"]["id"]
    admin_id: str = scoped["user_id"]

    idem_key: Optional[str] = request.headers.get("idempotency-key")
    if idem_key is not None:
        idem_key = idem_key.strip()
        if not idem_key or len(idem_key) > 120 or _IDEM_CONTROL_RE.search(idem_key):
            return error_response("VALIDATION_ERROR", 400)

    parsed = _parse_payment_body(body)
    if parsed is None:
        return error_response("VALIDATION_ERROR", 400)
    # b28: moneda bien formada pero fuera de la lista cerrada
    if parsed["currency"] is not None and not currencies.is_supported(parsed["currency"]):
        return currencies.not_supported_response()

    default_currency = await wallet.project_currency(db, project_id)

    async def work(conn: aiosqlite.Connection) -> Any:
        return await wallet.apply_order_payment(
            conn, project_id, order_id, admin_id, parsed["state"], parsed["amount"], parsed["currency"],
            parsed["note"], idem_key, default_currency,
        )

    result = await wallet.run_transaction(work)
    if isinstance(result, wallet.TxFail):
        if result.code == currencies.CODE_NOT_SUPPORTED:
            return currencies.not_supported_response()
        return error_response(result.code, result.status)

    duplicate: bool = result["duplicate"]
    payment = await _payment_view(db, project_id, order_id, result["payment_id"])
    async with db.execute(
        wallet.ENTRY_SELECT + " WHERE e.project_id = ? AND e.order_payment_id = ? ORDER BY e.rowid ASC",
        (project_id, result["payment_id"]),
    ) as cursor:
        entry_rows = await cursor.fetchall()
    async with db.execute(ORDER_SELECT + " WHERE o.id = ? AND o.project_id = ?", (order_id, project_id)) as cursor:
        order_row = await cursor.fetchone()
    if payment is None or order_row is None:
        return error_response("INTERNAL_ERROR", 500)

    payments = await wallet.order_payments(db, project_id, order_id)
    order_dict = _row_to_order(order_row, include_payment_state=True)

    if not duplicate:
        await _emit_order_updated(db, project_id, order_dict, "updated")
        await wallet.emit_wallet_updated(db, project_id, result["user_ids"])

    return JSONResponse(
        status_code=200 if duplicate else 201,
        content={
            "payment": payment,
            "order": order_dict,
            "total_paid": wallet.total_paid(payments),
            "entries": [wallet.entry_to_dict(r) for r in entry_rows],
            "duplicate": duplicate,
        },
    )


@router.get("/{order_id}/payments")
async def list_order_payments(
    order_id: str,
    scoped: dict = Depends(require_role("agent", "admin")),
    db: aiosqlite.Connection = Depends(get_db),
) -> dict:
    project_id: str = scoped["project"]["id"]
    async with db.execute(
        "SELECT id, details FROM orders WHERE id = ? AND project_id = ?", (order_id, project_id)
    ) as cursor:
        order = await cursor.fetchone()
    if order is None:
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    payments = await wallet.order_payments(db, project_id, order_id)
    currency = next((p["currency"] for p in reversed(payments) if p["state"] in wallet.MONEY_STATES), None)
    if currency is None:
        currency = wallet.order_currency(order["details"]) or await wallet.project_currency(db, project_id)
    return {"payments": payments, "total_paid": wallet.total_paid(payments), "currency": currency}
