"""
Registro de eventos de seguridad para un monitor futuro (b07 seccion 10). No hay endpoint de lectura: solo estos
helpers (`list_events` es el punto de lectura del monitor).

Toda escritura es a prueba de fallos: si la base falla se registra un warning y se sigue, nunca se rompe el registro
de cuentas. Cada evento deja ademas una linea `logger.warning("security_event kind=... ip=... count=...")`.

Tipos: REGISTRATION_CIRCUIT_OPEN (critical, abierto/cerrado), REGISTRATION_RATE_LIMITED (warning, agregado por IP y
hora con contador `hits`), CAPTCHA_ABUSE (warning, agregado igual). Los eventos agregados no escriben una fila por
intento: el contador vive en memoria y se vuelca en la fila cada FLUSH_EVERY intentos o FLUSH_SECONDS segundos (y
`flush_pending` / `list_events` lo vuelcan antes de leer).

Memoria y filas acotadas (un atacante con muchas IPs no puede generar crecimiento ilimitado):
- `_agg` poda cada PRUNE_SECONDS las entradas de horas pasadas (volcando antes lo pendiente) y tiene un tope duro de
  MAX_AGG_ENTRIES claves; al superarlo desaloja la mas vieja, tambien volcando antes sus hits.
- Tope por hora de filas NUEVAS de eventos agregados (MAX_NEW_AGG_ROWS_PER_HOUR). Superado, el intento ya no inserta fila:
  solo se cuenta en memoria (`suppressed_total`) y se deja una linea de log (la primera y luego una de cada
  SUPPRESSED_LOG_EVERY). Las filas existentes siguen acumulando `hits` con normalidad.
"""
import json
import logging
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple
from uuid import uuid4

import aiosqlite

logger = logging.getLogger("suportum.security")

KIND_CIRCUIT_OPEN = "REGISTRATION_CIRCUIT_OPEN"
KIND_RATE_LIMITED = "REGISTRATION_RATE_LIMITED"
KIND_CAPTCHA_ABUSE = "CAPTCHA_ABUSE"
# b21: claves de servidor del ingreso de ordenes. Los dos primeros son agregados por IP y hora (warning); los dos
# ultimos son una fila por accion (info). Nunca llevan la clave completa: solo el prefijo visible.
KIND_SERVER_KEY_INVALID = "server_key_invalid"
KIND_SERVER_KEY_IP_DENIED = "server_key_ip_denied"
KIND_SERVER_KEY_CREATED = "server_key_created"
KIND_SERVER_KEY_REVOKED = "server_key_revoked"
# b22: reclamo de compras por el comprador. El fallo es agregado por IP, usuario y hora (warning, sin referencia ni id de
# pago); el exito es una fila por accion (info) con el usuario y el id de la orden.
KIND_ORDER_CLAIM_FAILED = "order_claim_failed"
KIND_ORDER_CLAIM_SUCCESS = "order_claim_success"
# b23: rotacion de la api_key publica por el admin. Una fila por accion (info), con el usuario; nunca la clave.
KIND_PROJECT_KEY_ROTATED = "project_key_rotated"
# b23 T4: el admin activa o apaga la validacion de dominio del proyecto (payload con el nuevo valor).
KIND_PROJECT_DOMAIN_POLICY_CHANGED = "project_domain_policy_changed"
# b26: movimiento manual de dinero del admin a una cuenta (ids y monto, sin concepto).
KIND_WALLET_TRANSFER = "wallet_transfer"
# b27: el admin activa o apaga el modo mantenimiento (una fila por accion, info; payload con el usuario y el nuevo estado, NUNCA el texto).
KIND_MAINTENANCE_CHANGED = "maintenance_changed"
# b28: el admin cambia la moneda por defecto del chat (una fila por accion, info; payload con el usuario y las monedas anterior y nueva).
KIND_CURRENCY_CHANGED = "currency_changed"
# b31: el admin cambia o restablece los nombres de los roles (una fila por accion, info; payload con el usuario, los roles tocados y, desde b34, los idiomas tocados en `languages`, NUNCA los textos).
KIND_ROLE_NAMES_CHANGED = "role_names_changed"
KIND_ROLE_NAMES_RESET = "role_names_reset"
# b35: un usuario del staff exporta ordenes, movimientos o cuentas a Excel (una fila por archivo generado, info; payload con el usuario, el recurso y la cantidad de filas, NUNCA los filtros ni el contenido).
KIND_DATA_EXPORTED = "data_exported"
# b23 T5: login, registro o socket con `enforce_domain = 1` desde un dominio que no es el del proyecto (agregado por IP, superficie y hora).
KIND_DOMAIN_MISMATCH = "domain_mismatch"
# b41: la cookie de refresh se uso desde un sitio distinto al que inicio la sesion (o el token no lleva origen). Warning, una fila
# como maximo por (usuario, origen) cada ORIGIN_MISMATCH_THROTTLE_SECONDS; payload con el usuario y el origen recibido truncado.
KIND_REFRESH_ORIGIN_MISMATCH = "refresh_origin_mismatch"

AGG_WINDOW_SECONDS = 3600
FLUSH_EVERY = 10
FLUSH_SECONDS = 60
PRUNE_SECONDS = 60
MAX_AGG_ENTRIES = 5000
MAX_NEW_AGG_ROWS_PER_HOUR = 200
SUPPRESSED_LOG_EVERY = 100
ORIGIN_MISMATCH_THROTTLE_SECONDS = 300
ORIGIN_MISMATCH_MAX_KEYS = 2000
ORIGIN_MISMATCH_MAX_ORIGIN_CHARS = 100


@dataclass
class _Agg:
    event_id: str
    hits: int
    flushed: int
    payload: Dict[str, Any]
    started: float
    last_flush: float
    ip: Optional[str]
    kind: str = ""


_agg: "OrderedDict[Tuple[str, str, str], _Agg]" = OrderedDict()
_last_prune = 0.0
_rows_window_start = 0.0
_rows_in_window = 0
_suppressed = 0
# b41: ultimo registro de refresh_origin_mismatch por (usuario, origen), en orden de insercion (el mas viejo primero).
_origin_seen: "OrderedDict[Tuple[str, str], float]" = OrderedDict()


def reset() -> None:
    global _last_prune, _rows_window_start, _rows_in_window, _suppressed
    _agg.clear()
    _origin_seen.clear()
    _last_prune = 0.0
    _rows_window_start = 0.0
    _rows_in_window = 0
    _suppressed = 0


def suppressed_total() -> int:
    """Intentos agregados contados solo en memoria por haber superado el tope de filas nuevas por hora."""
    return _suppressed


def _row_budget_left(mono: float) -> bool:
    """True si aun se puede insertar una fila nueva en esta hora (y la reserva)."""
    global _rows_window_start, _rows_in_window
    if _rows_window_start == 0.0 or mono - _rows_window_start >= AGG_WINDOW_SECONDS:
        _rows_window_start = mono
        _rows_in_window = 0
    if _rows_in_window >= MAX_NEW_AGG_ROWS_PER_HOUR:
        return False
    _rows_in_window += 1
    return True


async def _prune(db: aiosqlite.Connection, mono: float) -> None:
    """Quita entradas de horas pasadas, volcando antes lo pendiente. Como mucho una vez cada PRUNE_SECONDS."""
    global _last_prune
    if _last_prune and mono - _last_prune < PRUNE_SECONDS:
        return
    _last_prune = mono
    for key, st in list(_agg.items()):
        if mono - st.started >= AGG_WINDOW_SECONDS:
            if st.hits > st.flushed:
                await _flush(db, st)
            if _agg.get(key) is st:
                del _agg[key]


async def _store(db: aiosqlite.Connection, key: Tuple[str, str, str], st: _Agg) -> None:
    """Guarda la entrada respetando el tope duro: desaloja las mas viejas volcando antes sus hits."""
    while key not in _agg and len(_agg) >= MAX_AGG_ENTRIES:
        old_key = next(iter(_agg))
        old = _agg.pop(old_key)
        if old.hits > old.flushed:
            await _flush(db, old)
    _agg[key] = st


def _log(kind: str, ip: Optional[str], count: Any) -> None:
    logger.warning("security_event kind=%s ip=%s count=%s", kind, ip or "-", count)


def _normalize_since(since: str) -> str:
    """'2026-01-02T03:04:05Z' o con fraccion -> 'YYYY-MM-DD HH:MM:SS' (formato de created_at)."""
    return since.replace("T", " ").rstrip("Z").split(".")[0][:19]


async def record_event(
    db: aiosqlite.Connection,
    kind: str,
    severity: str,
    payload: Dict[str, Any],
    project_id: Optional[str] = None,
    ip: Optional[str] = None,
) -> Optional[str]:
    """Inserta un evento. Devuelve su id, o None si fallo (nunca lanza)."""
    event_id = str(uuid4())
    try:
        await db.execute(
            "INSERT INTO security_events (id, kind, severity, project_id, ip, payload) VALUES (?, ?, ?, ?, ?, ?)",
            (event_id, kind, severity, project_id, ip, json.dumps(payload)),
        )
        await db.commit()
    except Exception as exc:
        logger.warning("security_event write failed kind=%s error=%s", kind, type(exc).__name__)
        _log(kind, ip, payload.get("count_in_window", payload.get("hits", 1)))
        return None
    _log(kind, ip, payload.get("count_in_window", payload.get("hits", 1)))
    return event_id


async def update_payload(db: aiosqlite.Connection, event_id: str, payload: Dict[str, Any]) -> bool:
    try:
        await db.execute("UPDATE security_events SET payload = ? WHERE id = ?", (json.dumps(payload), event_id))
        await db.commit()
        return True
    except Exception as exc:
        logger.warning("security_event update failed error=%s", type(exc).__name__)
        return False


async def open_circuit_event(db: aiosqlite.Connection, payload: Dict[str, Any]) -> Optional[str]:
    return await record_event(db, KIND_CIRCUIT_OPEN, "critical", payload)


async def close_circuit_event(db: aiosqlite.Connection, event_id: Optional[str], updates: Dict[str, Any]) -> bool:
    """Cierra el evento: mezcla `updates` en el payload y completa resolved_at. False si no pudo (se loguea)."""
    if not event_id:
        _log(KIND_CIRCUIT_OPEN + "_CLOSED", None, updates.get("blocked_attempts", 0))
        return False
    try:
        async with db.execute("SELECT payload FROM security_events WHERE id = ?", (event_id,)) as cur:
            row = await cur.fetchone()
        payload: Dict[str, Any] = json.loads(row[0]) if row else {}
        payload.update(updates)
        await db.execute(
            "UPDATE security_events SET payload = ?, resolved_at = datetime('now') WHERE id = ?",
            (json.dumps(payload), event_id),
        )
        await db.commit()
    except Exception as exc:
        logger.warning("security_event close failed error=%s", type(exc).__name__)
        return False
    _log(KIND_CIRCUIT_OPEN + "_CLOSED", None, updates.get("blocked_attempts", 0))
    return True


async def find_open_circuit_event(db: aiosqlite.Connection) -> Optional[Tuple[str, Dict[str, Any]]]:
    """Ultimo evento de circuito sin cerrar (por ejemplo tras un reinicio con el circuito abierto)."""
    try:
        async with db.execute(
            "SELECT id, payload FROM security_events WHERE kind = ? AND resolved_at IS NULL"
            " ORDER BY created_at DESC LIMIT 1",
            (KIND_CIRCUIT_OPEN,),
        ) as cur:
            row = await cur.fetchone()
        return (row[0], json.loads(row[1])) if row else None
    except Exception as exc:
        logger.warning("security_event lookup failed error=%s", type(exc).__name__)
        return None


async def _flush(db: aiosqlite.Connection, st: _Agg) -> None:
    st.payload["hits"] = st.hits
    st.payload["last_seen"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if await update_payload(db, st.event_id, st.payload):
        st.flushed = st.hits
        st.last_flush = time.monotonic()
        _log(st.kind, st.ip, st.hits)


async def record_aggregated(
    db: aiosqlite.Connection,
    kind: str,
    ip: Optional[str],
    scope: str,
    extra: Optional[Dict[str, Any]] = None,
) -> None:
    """
    Evento warning deduplicado: una fila por (kind, ip, scope) y por hora, con contador `hits`. El primer intento
    inserta la fila; los siguientes solo suben el contador en memoria, que se vuelca cada FLUSH_EVERY o FLUSH_SECONDS.
    Nunca lanza.
    """
    try:
        key = (kind, ip or "-", scope)
        mono = time.monotonic()
        await _prune(db, mono)
        st = _agg.get(key)
        if st is not None and mono - st.started >= AGG_WINDOW_SECONDS:
            if st.hits > st.flushed:
                await _flush(db, st)
            st = None
        if st is None:
            st = await _adopt(db, kind, ip, scope, mono)
        if st is None:
            if not _row_budget_left(mono):
                _count_suppressed(kind, ip)
                return
            payload: Dict[str, Any] = {"scope": scope, "hits": 1}
            payload.update(extra or {})
            event_id = await record_event(db, kind, "warning", payload, ip=ip)
            if event_id is None:
                return
            await _store(db, key, _Agg(event_id, 1, 1, payload, mono, mono, ip, kind))
            return
        await _store(db, key, st)
        st.hits += 1
        if st.hits - st.flushed >= FLUSH_EVERY or mono - st.last_flush >= FLUSH_SECONDS:
            await _flush(db, st)
    except Exception as exc:
        logger.warning("security_event aggregate failed kind=%s error=%s", kind, type(exc).__name__)


def _origin_mismatch_due(user_id: str, origin: str, mono: float) -> bool:
    """True (y lo anota) si pasaron ORIGIN_MISMATCH_THROTTLE_SECONDS desde el ultimo evento de este (usuario, origen). Memoria acotada."""
    while _origin_seen:
        oldest_key = next(iter(_origin_seen))
        if mono - _origin_seen[oldest_key] < ORIGIN_MISMATCH_THROTTLE_SECONDS:
            break
        del _origin_seen[oldest_key]
    key = (user_id, origin)
    last = _origin_seen.get(key)
    if last is not None and mono - last < ORIGIN_MISMATCH_THROTTLE_SECONDS:
        return False
    _origin_seen.pop(key, None)
    _origin_seen[key] = mono
    while len(_origin_seen) > ORIGIN_MISMATCH_MAX_KEYS:
        _origin_seen.popitem(last=False)
    return True


async def record_refresh_origin_mismatch(
    db: aiosqlite.Connection,
    user_id: str,
    project_id: str,
    origin: Optional[str],
    ip: Optional[str],
) -> bool:
    """
    b41: registra `refresh_origin_mismatch` (warning) con el usuario del token, el origen recibido truncado y la IP. Como mucho una
    fila por (usuario, origen) cada ORIGIN_MISMATCH_THROTTLE_SECONDS. True si escribio una fila nueva. Nunca lanza.
    """
    try:
        received = (origin or "")[:ORIGIN_MISMATCH_MAX_ORIGIN_CHARS]
        if not _origin_mismatch_due(user_id, received, time.monotonic()):
            return False
        payload: Dict[str, Any] = {"user_id": user_id, "origin": received}
        return await record_event(db, KIND_REFRESH_ORIGIN_MISMATCH, "warning", payload, project_id=project_id or None, ip=ip) is not None
    except Exception as exc:
        logger.warning("security_event origin mismatch failed error=%s", type(exc).__name__)
        return False


def _count_suppressed(kind: str, ip: Optional[str]) -> None:
    global _suppressed
    _suppressed += 1
    if _suppressed == 1 or _suppressed % SUPPRESSED_LOG_EVERY == 0:
        logger.warning("security_event suppressed kind=%s ip=%s suppressed_total=%s", kind, ip or "-", _suppressed)


async def _adopt(db: aiosqlite.Connection, kind: str, ip: Optional[str], scope: str, mono: float) -> Optional[_Agg]:
    """Fila de la ultima hora de este (kind, ip, scope), p.ej. de antes de un reinicio."""
    try:
        async with db.execute(
            "SELECT id, payload, CAST(strftime('%s','now') AS INTEGER) - CAST(strftime('%s', created_at) AS INTEGER)"
            " FROM security_events WHERE kind = ? AND ip IS ? AND created_at >= datetime('now', ?)"
            " ORDER BY created_at DESC",
            (kind, ip, "-%d seconds" % AGG_WINDOW_SECONDS),
        ) as cur:
            rows = await cur.fetchall()
        for row in rows:
            payload = json.loads(row[1])
            if payload.get("scope") == scope:
                hits = int(payload.get("hits", 1))
                return _Agg(row[0], hits, hits, payload, mono - float(row[2]), mono, ip, kind)
    except Exception as exc:
        logger.warning("security_event adopt failed error=%s", type(exc).__name__)
    return None


async def flush_pending(db: aiosqlite.Connection) -> None:
    """Vuelca los contadores en memoria que aun no estan en su fila."""
    for st in list(_agg.values()):
        if st.hits > st.flushed:
            await _flush(db, st)


async def list_events(
    db: aiosqlite.Connection,
    kind: Optional[str] = None,
    since: Optional[str] = None,
    limit: int = 100,
) -> List[Dict[str, Any]]:
    """
    Lectura para el monitor futuro. Mas recientes primero. `since` acepta 'YYYY-MM-DD HH:MM:SS' o ISO 8601 UTC.
    Cada item: id, kind, severity, created_at, resolved_at, project_id, ip, payload (dict). Devuelve [] si falla.
    """
    limit = max(1, min(int(limit), 1000))
    await flush_pending(db)
    sql = "SELECT id, kind, severity, created_at, resolved_at, project_id, ip, payload FROM security_events"
    where: List[str] = []
    params: List[Any] = []
    if kind:
        where.append("kind = ?")
        params.append(kind)
    if since:
        where.append("created_at >= ?")
        params.append(_normalize_since(since))
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY created_at DESC, rowid DESC LIMIT ?"
    params.append(limit)
    try:
        async with db.execute(sql, params) as cur:
            rows = await cur.fetchall()
    except Exception as exc:
        logger.warning("security_event read failed error=%s", type(exc).__name__)
        return []
    return [
        {
            "id": r[0], "kind": r[1], "severity": r[2], "created_at": r[3], "resolved_at": r[4],
            "project_id": r[5], "ip": r[6], "payload": json.loads(r[7]),
        }
        for r in rows
    ]
