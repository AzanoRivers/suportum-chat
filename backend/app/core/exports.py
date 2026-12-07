"""
Exportacion a Excel (b35): ordenes, movimientos de wallet y cuentas de wallet como archivo .xlsx real.

El archivo se genera en el servidor con los datos que ya filtraron los endpoints (alcance por project_id y por rol): el front solo
descarga. Este modulo tiene tres partes:
- Textos fijos por idioma (es y en) para encabezados, estados, prioridades, operaciones y roles.
- Constructores de hojas (puros y sincronos: corren en un hilo con `render`, porque hay un solo worker y generar el archivo no
  debe bloquear el bucle de eventos).
- Ayudas de respuesta (limite por usuario, cabeceras de descarga, evento de seguridad).

Seguridad de la hoja: NINGUN texto de usuario puede convertirse en formula. Todo texto se escribe con `write_string`, el libro se
crea con `strings_to_formulas`, `strings_to_numbers` y `strings_to_urls` apagados, y ademas un texto que empieza por `=`, `+`,
`-`, `@`, tabulador o retorno lleva un `'` delante, por si el archivo se reexporta a CSV.

Importes: los movimientos de wallet viajan como enteros en unidades menores (centavos) y aqui salen como numeros en unidades mayores
segun los decimales de la moneda (CLP y COP sin decimales). El importe de una orden (`details.amount`) ya esta en unidades mayores y
sale tal cual. Nada de esto lanza para el flujo normal: `render` convierte cualquier fallo del generador en `None`.
"""
import logging
import math
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from io import BytesIO
from typing import Any, Callable, Dict, List, Optional, Sequence

import aiosqlite
import xlsxwriter
from fastapi import Request, Response
from starlette.concurrency import run_in_threadpool

from app.core import currency as currencies, rate_limit, role_names, security_events
from app.core.client_ip import client_ip

logger = logging.getLogger("suportum")

# Tope de filas por archivo: si hay mas se responde 422 EXPORT_TOO_LARGE y no se genera nada (el usuario afina los filtros)
MAX_EXPORT_ROWS = 10000
CODE_TOO_LARGE = "EXPORT_TOO_LARGE"

# Limite por usuario (compartido entre los tres recursos)
EXPORT_MAX_PER_WINDOW = 10
EXPORT_WINDOW_SECONDS = 60

RESOURCE_ORDERS = "orders"
RESOURCE_WALLET_ENTRIES = "wallet_entries"
RESOURCE_WALLET_ACCOUNTS = "wallet_accounts"

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DEFAULT_LANG = "en"

# Limite de Excel por celda de texto
MAX_CELL_CHARS = 32767
# Un texto que empieza asi se interpretaria como formula (o comando) al reexportar a CSV
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

_PLACEHOLDER_RE = re.compile(r"\{(name|admin)\}")

# ---------------------------------------------------------------------------
# Textos fijos por idioma
# ---------------------------------------------------------------------------

TEXTS: Dict[str, Dict[str, Any]] = {
    "en": {
        "sheets": {
            RESOURCE_ORDERS: "Orders",
            RESOURCE_WALLET_ENTRIES: "Wallet movements",
            RESOURCE_WALLET_ACCOUNTS: "Wallet accounts",
        },
        "cols": {
            "id": "Id",
            "title": "Title",
            "type": "Type",
            "status": "Status",
            "priority": "Priority",
            "amount": "Amount",
            "currency": "Currency",
            "source": "Source",
            "payment_state": "Payment state",
            "customer_email": "Customer email",
            "external_reference": "External reference",
            "created": "Created",
            "updated": "Updated",
            "estimated": "Estimated delivery",
            "date": "Date",
            "kind": "Type",
            "operation": "Operation",
            "concept": "Concept",
            "order": "Order",
            "username": "User",
            "email": "Email",
            "role": "Role",
            "balance": "Balance",
        },
        "status": {
            "pending": "Pending",
            "active": "Active",
            "taken": "Taken",
            "completed": "Completed",
            "settled": "Completed and paid",
            "cancelled": "Cancelled",
        },
        "priority": {"low": "Low", "normal": "Normal", "high": "High", "urgent": "Urgent"},
        "payment_state": {
            "paid": "Paid",
            "partial": "Partial",
            "voided": "Voided",
            "underpaid": "Underpaid",
            "overpaid": "Overpaid",
            "held": "Held",
        },
        "source": {"chat": "Chat", "api": "Web"},
        "kind": {"asset": "Asset", "liability": "Liability"},
        "operation": {
            "topup": "Self top-up",
            "send_out": "Sent to {name}",
            "send_in": "Received from {name}",
            "withdraw_out": "Withdrawn by {admin}",
            "withdraw_in": "Withdrawn from {name}",
        },
        "unknown_account": "an account",
        "concepts": {"ORDER_PAYMENT": "Order payment", "ORDER_REVERSAL": "Order payment reversal"},
        "default_roles": {"client": "Client", "agent": "Agent", "admin": "Admin"},
    },
    "es": {
        "sheets": {
            RESOURCE_ORDERS: "Órdenes",
            RESOURCE_WALLET_ENTRIES: "Movimientos de wallet",
            RESOURCE_WALLET_ACCOUNTS: "Cuentas de wallet",
        },
        "cols": {
            "id": "Id",
            "title": "Título",
            "type": "Tipo",
            "status": "Estado",
            "priority": "Prioridad",
            "amount": "Importe",
            "currency": "Moneda",
            "source": "Origen",
            "payment_state": "Estado de pago",
            "customer_email": "Correo del cliente",
            "external_reference": "Referencia externa",
            "created": "Creada",
            "updated": "Actualizada",
            "estimated": "Entrega estimada",
            "date": "Fecha",
            "kind": "Tipo",
            "operation": "Operación",
            "concept": "Concepto",
            "order": "Orden",
            "username": "Usuario",
            "email": "Correo",
            "role": "Rol",
            "balance": "Saldo",
        },
        "status": {
            "pending": "Pendiente",
            "active": "Activa",
            "taken": "Tomada",
            "completed": "Completada",
            "settled": "Completada y pagada",
            "cancelled": "Cancelada",
        },
        "priority": {"low": "Baja", "normal": "Normal", "high": "Alta", "urgent": "Urgente"},
        "payment_state": {
            "paid": "Pagado",
            "partial": "Pagado parcial",
            "voided": "Anulado",
            "underpaid": "Pago menor",
            "overpaid": "Pago mayor",
            "held": "Retenido",
        },
        "source": {"chat": "Chat", "api": "Web"},
        "kind": {"asset": "Activo", "liability": "Pasivo"},
        "operation": {
            "topup": "Recarga propia",
            "send_out": "Enviado a {name}",
            "send_in": "Recibido de {name}",
            "withdraw_out": "Retiro por {admin}",
            "withdraw_in": "Retirado de {name}",
        },
        "unknown_account": "una cuenta",
        "concepts": {"ORDER_PAYMENT": "Pago de orden", "ORDER_REVERSAL": "Reversa de pago de orden"},
        "default_roles": {"client": "Cliente", "agent": "Agente", "admin": "Admin"},
    },
}

# Anchos de columna (caracteres) por clave de columna
_WIDTHS: Dict[str, int] = {
    "id": 14, "title": 36, "type": 16, "status": 20, "priority": 12, "amount": 14, "currency": 10, "client": 20, "agent": 20,
    "source": 10, "payment_state": 16, "customer_email": 28, "external_reference": 20, "created": 20, "updated": 20,
    "estimated": 20, "date": 20, "kind": 12, "operation": 28, "concept": 36, "order": 30, "username": 22, "email": 30,
    "role": 14, "balance": 16,
}


def resolve_lang(raw: Optional[str]) -> str:
    """Idioma del archivo: `es` o `en` (los de role_names.LANGS). Ausente o invalido cae a `en`."""
    if isinstance(raw, str):
        value = raw.strip().lower()
        if value in role_names.LANGS:
            return value
    return DEFAULT_LANG


def role_label(names: role_names.RoleNames, role: str, lang: str) -> str:
    """Nombre del rol en ese idioma: el personalizado de b34 si existe, si no el nombre por defecto."""
    custom = names.get(role, {}).get(lang)
    if isinstance(custom, str) and custom.strip():
        return custom
    return str(TEXTS[lang]["default_roles"].get(role, role))


# ---------------------------------------------------------------------------
# Celdas
# ---------------------------------------------------------------------------

@dataclass
class Num:
    """Importe numerico en unidades mayores con los decimales que se muestran."""
    value: float
    decimals: int


def safe_text(value: Any) -> str:
    """Texto seguro para una celda: recortado al limite de Excel y neutralizado si empezaria como formula."""
    text = value if isinstance(value, str) else str(value)
    if len(text) > MAX_CELL_CHARS - 1:
        text = text[: MAX_CELL_CHARS - 1]
    if text.startswith(_FORMULA_PREFIXES):
        text = "'" + text
    return text


def currency_decimals(code: Any) -> int:
    """Decimales de la moneda (lista cerrada del backend); una desconocida usa 2, como el front."""
    return currencies.CURRENCY_DECIMALS.get(code, 2) if isinstance(code, str) else 2


def minor_to_major(minor: Any, decimals: int) -> Optional[Num]:
    """Entero en unidades menores a numero en unidades mayores. None si no es un entero (bool tampoco)."""
    if not isinstance(minor, int) or isinstance(minor, bool):
        return None
    return Num(minor / (10 ** decimals), decimals)


def major_number(value: Any, decimals: int) -> Optional[Num]:
    """Numero ya en unidades mayores (como `details.amount`). None si no es un numero finito (bool, texto, NaN, infinito)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return Num(number, decimals) if math.isfinite(number) else None


def parse_date(raw: Any) -> Any:
    """
    Fecha UTC como datetime sin zona (Excel no guarda zonas), None si esta vacia o, si no se entiende, el texto original. Un anio
    anterior a 1900 tampoco es una fecha de Excel: queda como texto.
    """
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    parsed: Optional[datetime] = None
    for fmt in ("%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%d %H:%M:%S"):
        try:
            parsed = datetime.strptime(text, fmt)
            break
        except ValueError:
            continue
    if parsed is None:
        try:
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return text
        if parsed.tzinfo is not None:
            parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
    return parsed if parsed.year >= 1900 else text


def _label(mapping: Dict[str, str], value: Any) -> Optional[str]:
    """Etiqueta localizada de un valor conocido; un valor desconocido sale tal cual y vacio sale vacio."""
    if value is None or value == "":
        return None
    return mapping.get(value, str(value)) if isinstance(value, str) else str(value)


# ---------------------------------------------------------------------------
# Libro y hoja
# ---------------------------------------------------------------------------

def _number_format(decimals: int) -> str:
    return "#,##0" if decimals <= 0 else "#,##0." + "0" * decimals


def _workbook(sheet_name: str, headers: Sequence[str], widths: Sequence[int], rows: Sequence[Sequence[Any]]) -> bytes:
    """
    Una hoja: encabezado en negrita, primera fila inmovilizada, autofiltro y anchos. Celdas: None (vacia), Num (numero),
    datetime (fecha) o texto (siempre con write_string, nunca formula).
    """
    buffer = BytesIO()
    workbook = xlsxwriter.Workbook(
        buffer,
        {
            "in_memory": True,
            "strings_to_formulas": False,
            "strings_to_numbers": False,
            "strings_to_urls": False,
            "remove_timezone": True,
        },
    )
    sheet = workbook.add_worksheet(sheet_name)
    bold = workbook.add_format({"bold": True})
    date_format = workbook.add_format({"num_format": "yyyy-mm-dd hh:mm:ss"})
    number_formats: Dict[int, Any] = {}

    for col, header in enumerate(headers):
        sheet.write_string(0, col, safe_text(header), bold)
        sheet.set_column(col, col, widths[col])

    for row_index, row in enumerate(rows, start=1):
        for col, cell in enumerate(row):
            if cell is None:
                continue
            if isinstance(cell, Num):
                fmt = number_formats.get(cell.decimals)
                if fmt is None:
                    fmt = workbook.add_format({"num_format": _number_format(cell.decimals)})
                    number_formats[cell.decimals] = fmt
                sheet.write_number(row_index, col, cell.value, fmt)
            elif isinstance(cell, datetime):
                sheet.write_datetime(row_index, col, cell, date_format)
            else:
                sheet.write_string(row_index, col, safe_text(cell))

    sheet.freeze_panes(1, 0)
    sheet.autofilter(0, 0, len(rows), len(headers) - 1)
    workbook.close()
    return buffer.getvalue()


# ---------------------------------------------------------------------------
# Ordenes
# ---------------------------------------------------------------------------

def orders_rows(orders: Sequence[dict], lang: str) -> List[List[Any]]:
    """Una fila por orden con lo que el listado ya devuelve al staff (`_view_for_role`), en el orden recibido."""
    t = TEXTS[lang]
    rows: List[List[Any]] = []
    for order in orders:
        details = order.get("details")
        if not isinstance(details, dict):
            details = {}
        raw_currency = details.get("currency")
        currency = raw_currency.strip().upper() if isinstance(raw_currency, str) and raw_currency.strip() else None
        priority = details.get("priority")
        if not isinstance(priority, str) or priority not in t["priority"]:
            priority = "normal"  # igual que el orden y el filtro del listado: sin prioridad valida cuenta como normal
        rows.append([
            order.get("reference"),
            order.get("title"),
            order.get("type"),
            _label(t["status"], order.get("status")),
            t["priority"][priority],
            major_number(details.get("amount"), currency_decimals(currency)),
            currency,
            order.get("client_name"),
            order.get("agent_name"),
            _label(t["source"], order.get("source")),
            _label(t["payment_state"], order.get("payment_state")),
            order.get("customer_email"),
            order.get("external_order_id"),
            parse_date(order.get("created_at")),
            parse_date(order.get("updated_at")),
            parse_date(order.get("estimated_at")),
        ])
    return rows


def build_orders_file(orders: Sequence[dict], lang: str, names: role_names.RoleNames) -> bytes:
    t = TEXTS[lang]
    cols = t["cols"]
    keys = [
        "id", "title", "type", "status", "priority", "amount", "currency", "client", "agent", "source", "payment_state",
        "customer_email", "external_reference", "created", "updated", "estimated",
    ]
    headers = [
        role_label(names, "client", lang) if k == "client" else role_label(names, "agent", lang) if k == "agent" else cols[k]
        for k in keys
    ]
    return _workbook(t["sheets"][RESOURCE_ORDERS], headers, [_WIDTHS[k] for k in keys], orders_rows(orders, lang))


# ---------------------------------------------------------------------------
# Movimientos de wallet
# ---------------------------------------------------------------------------

def _operation_text(entry: dict, lang: str, names: role_names.RoleNames) -> Optional[str]:
    operation = entry.get("operation")
    if not isinstance(operation, str) or not operation:
        return None
    t = TEXTS[lang]
    template = t["operation"].get(operation)
    if template is None:
        return operation
    counterparty = entry.get("counterparty")
    other = counterparty.get("username") if isinstance(counterparty, dict) else None
    values = {
        "name": other if isinstance(other, str) and other else t["unknown_account"],
        "admin": role_label(names, "admin", lang),
    }
    # Una sola pasada: un nombre de usuario con llaves no se vuelve a interpretar como marcador
    return _PLACEHOLDER_RE.sub(lambda m: values[m.group(1)], template)


def entries_rows(entries: Sequence[dict], lang: str, names: role_names.RoleNames) -> List[List[Any]]:
    t = TEXTS[lang]
    rows: List[List[Any]] = []
    for entry in entries:
        concept = entry.get("concept")
        # Los movimientos de una orden llevan un codigo de concepto; el del admin es texto libre y sale tal cual
        if entry.get("source") == "order" and isinstance(concept, str) and concept in t["concepts"]:
            concept = t["concepts"][concept]
        order_text = entry.get("order_title") or entry.get("order_reference")
        rows.append([
            parse_date(entry.get("created_at")),
            _label(t["kind"], entry.get("kind")),
            _operation_text(entry, lang, names),
            minor_to_major(entry.get("amount"), currency_decimals(entry.get("currency"))),
            entry.get("currency"),
            concept,
            order_text,
        ])
    return rows


def build_entries_file(entries: Sequence[dict], lang: str, names: role_names.RoleNames) -> bytes:
    t = TEXTS[lang]
    cols = t["cols"]
    keys = ["date", "kind", "operation", "amount", "currency", "concept", "order"]
    return _workbook(
        t["sheets"][RESOURCE_WALLET_ENTRIES],
        [cols[k] for k in keys],
        [_WIDTHS[k] for k in keys],
        entries_rows(entries, lang, names),
    )


# ---------------------------------------------------------------------------
# Cuentas de wallet
# ---------------------------------------------------------------------------

def account_currencies(accounts: Sequence[dict], default_currency: str) -> List[str]:
    """Monedas con movimientos entre las cuentas exportadas: la del proyecto primero (si aparece) y el resto ordenadas."""
    present = {b["currency"] for a in accounts for b in a.get("balances", []) if isinstance(b.get("currency"), str)}
    ordered = sorted(present - {default_currency})
    return ([default_currency] if default_currency in present else []) + ordered


def accounts_rows(accounts: Sequence[dict], money: Sequence[str], lang: str, names: role_names.RoleNames) -> List[List[Any]]:
    rows: List[List[Any]] = []
    for account in accounts:
        by_currency = {b["currency"]: b.get("balance") for b in account.get("balances", [])}
        row: List[Any] = [
            account.get("username"),
            account.get("email"),
            role_label(names, account.get("role", ""), lang) if account.get("role") in role_names.ROLES else account.get("role"),
        ]
        for code in money:
            decimals = currency_decimals(code)
            row.append(minor_to_major(by_currency.get(code, 0), decimals) or Num(0.0, decimals))
        rows.append(row)
    return rows


def build_accounts_file(accounts: Sequence[dict], default_currency: str, lang: str, names: role_names.RoleNames) -> bytes:
    t = TEXTS[lang]
    cols = t["cols"]
    money = account_currencies(accounts, default_currency)
    headers = [cols["username"], cols["email"], cols["role"]] + ["%s %s" % (cols["balance"], code) for code in money]
    widths = [_WIDTHS["username"], _WIDTHS["email"], _WIDTHS["role"]] + [_WIDTHS["balance"] for _ in money]
    return _workbook(t["sheets"][RESOURCE_WALLET_ACCOUNTS], headers, widths, accounts_rows(accounts, money, lang, names))


# ---------------------------------------------------------------------------
# Ayudas de respuesta
# ---------------------------------------------------------------------------

def allow_export(user_id: str) -> bool:
    """Limite por usuario con la infraestructura comun (10 exportaciones por minuto). False si ya llego al tope."""
    return rate_limit.check_rate_limit("export:" + user_id, EXPORT_MAX_PER_WINDOW, EXPORT_WINDOW_SECONDS)


async def render(builder: Callable[..., bytes], *args: Any) -> Optional[bytes]:
    """
    Genera el archivo en un hilo (un solo worker: no se bloquea el bucle). Devuelve los bytes o None si el generador fallo
    (se registra en el servidor y el llamador responde INTERNAL_ERROR).
    """
    try:
        return await run_in_threadpool(builder, *args)
    except Exception:
        logger.exception("excel export generation failed")
        return None


def xlsx_response(content: bytes, resource_slug: str) -> Response:
    """Respuesta de descarga: `suportum-<recurso>-YYYY-MM-DD.xlsx` (fecha UTC), sin cache."""
    day = datetime.now(tz=timezone.utc).strftime("%Y-%m-%d")
    filename = "suportum-%s-%s.xlsx" % (resource_slug, day)
    return Response(
        content=content,
        media_type=XLSX_MIME,
        headers={"Content-Disposition": 'attachment; filename="%s"' % filename, "Cache-Control": "no-store"},
    )


async def record_export(
    db: aiosqlite.Connection, request: Request, project_id: str, user_id: str, resource: str, rows: int
) -> None:
    """Evento `data_exported` (info): quien, que recurso, cuantas filas y la IP. Nunca los filtros ni el contenido."""
    await security_events.record_event(
        db, security_events.KIND_DATA_EXPORTED, "info",
        {"user_id": user_id, "resource": resource, "rows": rows},
        project_id=project_id, ip=client_ip(request),
    )
