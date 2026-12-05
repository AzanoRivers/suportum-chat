"""
Campos de ejecucion de la orden (b25): `estimated_at`, `payment_state` y `extra_details`. Validaciones puras, compartidas por
POST /orders, PATCH /orders y POST /integrations/orders. Ninguna lanza: devuelven `None` cuando el valor no es valido.

El contenido de `extra_details` es texto plano del usuario: nunca se registra en logs ni en security_events.
"""
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, List, Optional

# Estados de pago internos. `paid`, `partial`, `underpaid` y `overpaid` solo los fijara el endpoint de pago de b26; por PATCH
# del admin solo se admiten los de ADMIN_SETTABLE_PAYMENT_STATES.
PAYMENT_STATES = ("paid", "partial", "voided", "underpaid", "overpaid", "held")
ADMIN_SETTABLE_PAYMENT_STATES = ("voided", "held")

EXTRA_DETAILS_MAX_ITEMS = 20
EXTRA_LABEL_MAX = 60
EXTRA_VALUE_MAX = 500

ESTIMATED_MAX_PAST = timedelta(days=1)
ESTIMATED_MAX_FUTURE = timedelta(days=730)
ESTIMATED_MAX_LENGTH = 40

# Controles ASCII salvo tabulador y salto de linea (el valor puede ser multilinea)
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def normalize_estimated_at(value: Any, now: Optional[datetime] = None, check_range: bool = True) -> Optional[str]:
    """
    Fecha ISO 8601 -> `YYYY-MM-DDTHH:MM:SSZ` en UTC, o None si no es una fecha valida o cae fuera del rango (no anterior a
    hace 1 dia, no posterior a 2 anos). Sin zona horaria se toma como UTC. Con `check_range=False` solo valida forma y formato
    (lo usa el ingreso por API para resolver la idempotencia antes de exigir el rango).
    """
    if not isinstance(value, str) or len(value) > ESTIMATED_MAX_LENGTH:
        return None
    text = value.strip()
    if not text:
        return None
    if text[-1] in ("Z", "z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    parsed = parsed.astimezone(timezone.utc)
    if not check_range:
        return parsed.strftime("%Y-%m-%dT%H:%M:%SZ")
    current = now or datetime.now(timezone.utc)
    if parsed < current - ESTIMATED_MAX_PAST or parsed > current + ESTIMATED_MAX_FUTURE:
        return None
    return parsed.strftime("%Y-%m-%dT%H:%M:%SZ")


def _clean(text: str) -> Optional[str]:
    if _CONTROL_RE.search(text):
        return None
    return text.strip()


def normalize_extra_details(value: Any) -> Optional[List[dict]]:
    """
    Lista de `{ "label": str(1..60), "value": str(0..500) }`, maximo 20 elementos, solo esas dos claves. Devuelve la lista
    normalizada (texto recortado) o None si algo no cumple. Una lista vacia es valida (borra todo).
    """
    if not isinstance(value, list) or len(value) > EXTRA_DETAILS_MAX_ITEMS:
        return None
    result: List[dict] = []
    for item in value:
        if not isinstance(item, dict) or set(item.keys()) != {"label", "value"}:
            return None
        label, text = item["label"], item["value"]
        if not isinstance(label, str) or not isinstance(text, str):
            return None
        label_clean, text_clean = _clean(label), _clean(text)
        if label_clean is None or text_clean is None:
            return None
        if not 1 <= len(label_clean) <= EXTRA_LABEL_MAX or len(text_clean) > EXTRA_VALUE_MAX:
            return None
        result.append({"label": label_clean, "value": text_clean})
    return result


def dump_extra_details(items: List[dict]) -> Optional[str]:
    """JSON para la columna. Lista vacia -> NULL (sin detalles adicionales)."""
    return json.dumps(items, ensure_ascii=False) if items else None


def load_extra_details(raw: Optional[str]) -> List[dict]:
    """Lee la columna. Cualquier cosa que no sea una lista de objetos label/value da una lista vacia."""
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return []
    if not isinstance(parsed, list):
        return []
    return [
        {"label": item["label"], "value": item["value"]}
        for item in parsed
        if isinstance(item, dict) and isinstance(item.get("label"), str) and isinstance(item.get("value"), str)
    ]


def parse_payment_state_filter(raw: str) -> Optional[List[str]]:
    """csv de estados y/o `none`. Devuelve la lista o None si algun valor es desconocido o hay demasiados."""
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    if not parts or len(parts) > len(PAYMENT_STATES) + 1:
        return None
    if any(p != "none" and p not in PAYMENT_STATES for p in parts):
        return None
    return parts
