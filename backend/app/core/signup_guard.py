"""
Limites de creacion de cuentas e interruptor de circuito para POST /auth/register (b07 seccion 10).

Fuente de verdad: tabla `account_creations` (una fila por cuenta creada con exito). Si la tabla no se puede leer o
escribir se usa un respaldo en memoria (con warning) y el registro sigue protegido.

Comprobaciones, en este orden, ANTES del captcha (para no gastar desafios):
1. Circuito global: cuentas de los ultimos 60 min (todas las IPs y proyectos) >= REGISTER_GLOBAL_MAX_PER_HOUR.
   Abre solo, se cierra solo cuando la ventana baja del limite. Estando abierto se decide desde memoria durante 5 s
   (sin tocar la base) para ser barato.
2. Global por minuto (REGISTER_GLOBAL_MAX_PER_MINUTE), IP por minuto (REGISTER_IP_MAX_PER_MINUTE) y IP por hora
   (REGISTER_IP_MAX_PER_HOUR).

Hacia afuera todo bloqueo es identico (429 RATE_LIMITED, Retry-After grueso): el motivo real (`reason`) es interno y
solo va a logs y a security_events. Consistencia en paralelo: un lock asyncio cubre "contar y reservar"; las reservas en
vuelo (cuentas que se estan creando) cuentan contra los limites hasta que se libera con `release`, asi nunca se rebasa
un limite con peticiones simultaneas (1 worker).
"""
import asyncio
import logging
import math
import time
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from uuid import uuid4

import aiosqlite

from app.config import settings
from app.core import security_events

logger = logging.getLogger("suportum.signup")

_HOUR = 3600
_MINUTE = 60
CIRCUIT_RECHECK_SECONDS = 5
BLOCKED_FLUSH_EVERY = 25
BLOCKED_FLUSH_SECONDS = 60
RETRY_AFTER_STEP = 30
RETRY_AFTER_MAX = 300

SERVER_STARTED_AT = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

Row = Tuple[int, str, Optional[str]]  # (epoch segundos, ip, project_id)


@dataclass
class Admission:
    ok: bool
    reason: str = ""  # interno: circuit | global_minute | ip_minute | ip_hour. Nunca sale al cliente
    retry_after: int = 0  # exacto (interno); usar coarse_retry_after antes de exponerlo


def coarse_retry_after(exact_seconds: int) -> int:
    """Valor de Retry-After para el cliente: multiplo de 30 s hacia arriba, minimo 30 y maximo 300."""
    steps = int(math.ceil(max(0, exact_seconds) / float(RETRY_AFTER_STEP)))
    return max(RETRY_AFTER_STEP, min(RETRY_AFTER_MAX, steps * RETRY_AFTER_STEP))


class _Circuit:
    def __init__(self) -> None:
        self.open = False
        self.event_id: Optional[str] = None
        self.opened_at = 0
        self.payload: Dict[str, Any] = {}
        self.blocked = 0
        self.flushed = 0
        self.last_flush = 0.0
        self.last_eval = 0.0
        self.retry_at = 0


_circuit = _Circuit()
_mem_rows: List[Row] = []
_pending_total = 0
_pending_ip: Dict[str, int] = {}
_reconciled = False
_lock: Optional[asyncio.Lock] = None
_lock_loop: Optional[asyncio.AbstractEventLoop] = None


def _now() -> int:
    return int(time.time())


def reset() -> None:
    """Vacia el estado en memoria (tests)."""
    global _circuit, _pending_total, _reconciled, _lock, _lock_loop
    _circuit = _Circuit()
    _mem_rows.clear()
    _pending_ip.clear()
    _pending_total = 0
    _reconciled = False
    _lock = None
    _lock_loop = None


def _get_lock() -> asyncio.Lock:
    """Lock ligado al loop actual (en Python 3.9 un Lock creado en otro loop falla)."""
    global _lock, _lock_loop
    loop = asyncio.get_running_loop()
    if _lock is None or _lock_loop is not loop:
        _lock = asyncio.Lock()
        _lock_loop = loop
    return _lock


def settings_snapshot() -> Dict[str, Any]:
    return {
        "REGISTER_IP_MAX_PER_HOUR": settings.REGISTER_IP_MAX_PER_HOUR,
        "REGISTER_IP_MAX_PER_MINUTE": settings.REGISTER_IP_MAX_PER_MINUTE,
        "REGISTER_GLOBAL_MAX_PER_MINUTE": settings.REGISTER_GLOBAL_MAX_PER_MINUTE,
        "REGISTER_GLOBAL_MAX_PER_HOUR": settings.REGISTER_GLOBAL_MAX_PER_HOUR,
        "REGISTER_CAPTCHA_ENABLED": settings.REGISTER_CAPTCHA_ENABLED,
        "CAPTCHA_TTL_SECONDS": settings.CAPTCHA_TTL_SECONDS,
        "CAPTCHA_MAX_FAILS_PER_10MIN": settings.CAPTCHA_MAX_FAILS_PER_10MIN,
        "CAPTCHA_MAX_PER_MINUTE": settings.CAPTCHA_MAX_PER_MINUTE,
    }


async def _load_rows(db: aiosqlite.Connection, now: int) -> List[Row]:
    """Cuentas de la ultima hora desde la tabla; si falla, respaldo en memoria."""
    try:
        async with db.execute(
            "SELECT CAST(strftime('%s', created_at) AS INTEGER), ip, project_id FROM account_creations"
            " WHERE created_at > datetime(?, 'unixepoch')",
            (now - _HOUR,),
        ) as cur:
            return [(int(r[0]), r[1], r[2]) for r in await cur.fetchall()]
    except Exception as exc:
        logger.warning("signup_guard: account_creations unreadable (%s), using memory fallback", type(exc).__name__)
        _mem_rows[:] = [r for r in _mem_rows if r[0] > now - _HOUR]
        return list(_mem_rows)


def _wait_for(stamps: List[int], limit: int, window: int, now: int, pending: int) -> int:
    """Segundos exactos hasta que la ventana vuelva a tener sitio. 0 si ya lo tiene."""
    n = len(stamps) + pending
    if n < limit:
        return 0
    k = n - limit + 1  # entradas que deben salir de la ventana
    if k > len(stamps):
        return 1
    return max(1, stamps[k - 1] + window - now)


def _iso(epoch: int) -> str:
    return datetime.fromtimestamp(epoch, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_iso(value: Any, default: int) -> int:
    try:
        return int(datetime.strptime(str(value), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp())
    except ValueError:
        return default


def _per_minute_peak(rows: List[Row]) -> int:
    buckets = Counter(r[0] // _MINUTE for r in rows)
    return max(buckets.values()) if buckets else 0


async def _open_circuit(db: aiosqlite.Connection, rows: List[Row], now: int, retry_wait: int) -> None:
    c = _circuit
    ips = Counter(r[1] for r in rows).most_common(10)
    projects = Counter(r[2] for r in rows).most_common(5)
    c.payload = {
        "triggered_at": _iso(now),
        "window_seconds": _HOUR,
        "limit": settings.REGISTER_GLOBAL_MAX_PER_HOUR,
        "count_in_window": len(rows),
        "top_ips": [{"ip": ip, "count": n} for ip, n in ips],
        "top_projects": [{"project_id": p, "count": n} for p, n in projects],
        "per_minute_peak": _per_minute_peak(rows),
        "settings_snapshot": settings_snapshot(),
        "server_started_at": SERVER_STARTED_AT,
        "blocked_attempts": 0,
    }
    c.open = True
    c.opened_at = now
    c.blocked = 0
    c.flushed = 0
    c.last_flush = time.monotonic()
    c.last_eval = time.monotonic()
    c.retry_at = now + retry_wait
    c.event_id = await security_events.open_circuit_event(db, c.payload)


async def _close_circuit(db: aiosqlite.Connection, now: int) -> None:
    c = _circuit
    updates = {
        "closed_at": _iso(now),
        "blocked_attempts": c.blocked,
        "duration_seconds": max(0, now - c.opened_at),
    }
    await security_events.close_circuit_event(db, c.event_id, updates)
    c.open = False
    c.event_id = None
    c.blocked = 0
    c.flushed = 0
    c.payload = {}


async def _flush_blocked(db: aiosqlite.Connection) -> None:
    c = _circuit
    c.last_flush = time.monotonic()
    if c.event_id and c.blocked != c.flushed:
        c.payload["blocked_attempts"] = c.blocked
        if await security_events.update_payload(db, c.event_id, c.payload):
            c.flushed = c.blocked


async def _block_circuit(db: aiosqlite.Connection, now: int) -> Admission:
    c = _circuit
    c.blocked += 1
    if c.blocked - c.flushed >= BLOCKED_FLUSH_EVERY or time.monotonic() - c.last_flush >= BLOCKED_FLUSH_SECONDS:
        await _flush_blocked(db)
    return Admission(False, "circuit", max(1, c.retry_at - now))


async def _reconcile_once(db: aiosqlite.Connection, rows: List[Row], now: int) -> None:
    """Tras un reinicio: adopta un evento de circuito que quedo abierto, o lo cierra si la ventana ya bajo."""
    global _reconciled
    if _reconciled:
        return
    _reconciled = True
    found = await security_events.find_open_circuit_event(db)
    if found is None:
        return
    event_id, payload = found
    c = _circuit
    if len(rows) >= settings.REGISTER_GLOBAL_MAX_PER_HOUR:
        c.open = True
        c.event_id = event_id
        c.payload = payload
        c.opened_at = _parse_iso(payload.get("triggered_at"), now)
        c.blocked = int(payload.get("blocked_attempts", 0))
        c.flushed = c.blocked
        c.last_flush = time.monotonic()
        c.last_eval = 0.0
    else:
        await security_events.close_circuit_event(
            db, event_id,
            {"closed_at": _iso(now), "blocked_attempts": int(payload.get("blocked_attempts", 0)),
             "duration_seconds": max(0, now - _parse_iso(payload.get("triggered_at"), now)),
             "closed_reason": "restart_reconcile"},
        )


async def admit(db: aiosqlite.Connection, ip: str) -> Admission:
    """
    Decide si esta IP puede intentar crear una cuenta ahora. Si ok, deja una RESERVA que el llamador debe liberar con
    `release(ip)` (en un finally). No lanza.
    """
    global _pending_total
    try:
        async with _get_lock():
            return await _admit_locked(db, ip)
    except Exception as exc:
        # Un fallo del guardian no debe tumbar el registro ni abrirlo sin control: se deja pasar con aviso.
        logger.warning("signup_guard: admit failed (%s), allowing", type(exc).__name__)
        _pending_total += 1
        _pending_ip[ip] = _pending_ip.get(ip, 0) + 1
        return Admission(True)


async def _admit_locked(db: aiosqlite.Connection, ip: str) -> Admission:
    global _pending_total
    c = _circuit
    now = _now()
    mono = time.monotonic()

    if c.open and mono - c.last_eval < CIRCUIT_RECHECK_SECONDS:
        return await _block_circuit(db, now)

    rows = await _load_rows(db, now)
    await _reconcile_once(db, rows, now)
    limit_hour = settings.REGISTER_GLOBAL_MAX_PER_HOUR
    stamps = sorted(r[0] for r in rows)

    if c.open:
        c.last_eval = mono
        if len(rows) >= limit_hour:
            c.retry_at = now + _wait_for(stamps, limit_hour, _HOUR, now, 0)
            return await _block_circuit(db, now)
        await _close_circuit(db, now)
    elif len(rows) >= limit_hour:
        await _open_circuit(db, rows, now, _wait_for(stamps, limit_hour, _HOUR, now, 0))
        return await _block_circuit(db, now)
    elif len(rows) + _pending_total >= limit_hour:
        # Solo las reservas en vuelo llenan el cupo: bloqueo transitorio, sin abrir el circuito
        return Admission(False, "circuit_pending", 1)

    pend_ip = _pending_ip.get(ip, 0)
    glob_min = [t for t in stamps if t > now - _MINUTE]
    ip_stamps = [r[0] for r in rows if r[1] == ip]
    ip_stamps.sort()
    ip_min = [t for t in ip_stamps if t > now - _MINUTE]

    checks = [
        ("global_minute", _wait_for(glob_min, settings.REGISTER_GLOBAL_MAX_PER_MINUTE, _MINUTE, now, _pending_total)),
        ("ip_minute", _wait_for(ip_min, settings.REGISTER_IP_MAX_PER_MINUTE, _MINUTE, now, pend_ip)),
        ("ip_hour", _wait_for(ip_stamps, settings.REGISTER_IP_MAX_PER_HOUR, _HOUR, now, pend_ip)),
    ]
    exceeded = [(scope, wait) for scope, wait in checks if wait > 0]
    if exceeded:
        for scope, _wait in exceeded:
            if scope != "global_minute":
                await security_events.record_aggregated(
                    db, security_events.KIND_RATE_LIMITED, ip, scope,
                    {"limit": _scope_limit(scope), "window_seconds": _HOUR if scope == "ip_hour" else _MINUTE},
                )
            else:
                logger.warning("security_event kind=%s ip=%s count=%s",
                               security_events.KIND_RATE_LIMITED, "-", "global_minute")
        return Admission(False, exceeded[0][0], max(wait for _s, wait in exceeded))

    _pending_total += 1
    _pending_ip[ip] = pend_ip + 1
    return Admission(True)


def _scope_limit(scope: str) -> int:
    return {
        "ip_minute": settings.REGISTER_IP_MAX_PER_MINUTE,
        "ip_hour": settings.REGISTER_IP_MAX_PER_HOUR,
    }.get(scope, 0)


def release(ip: str) -> None:
    """Libera la reserva tomada por `admit`."""
    global _pending_total
    _pending_total = max(0, _pending_total - 1)
    left = _pending_ip.get(ip, 0) - 1
    if left > 0:
        _pending_ip[ip] = left
    else:
        _pending_ip.pop(ip, None)


async def record_creation(db: aiosqlite.Connection, ip: str, project_id: str, user_id: str) -> None:
    """
    Registra la cuenta creada. Va en la MISMA transaccion que el INSERT de users: el llamador hace el commit. Si la
    tabla falla se loguea y queda el respaldo en memoria; nunca rompe el registro.
    """
    now = _now()
    _mem_rows[:] = [r for r in _mem_rows if r[0] > now - _HOUR]
    _mem_rows.append((now, ip, project_id))
    try:
        await db.execute(
            "INSERT INTO account_creations (id, ip, project_id, user_id, created_at)"
            " VALUES (?, ?, ?, ?, datetime(?, 'unixepoch'))",
            (uuid4().hex, ip, project_id, user_id, now),
        )
    except Exception as exc:
        logger.warning("signup_guard: account_creations insert failed (%s), memory fallback only", type(exc).__name__)


async def record_captcha_abuse(db: aiosqlite.Connection, ip: str) -> None:
    await security_events.record_aggregated(
        db, security_events.KIND_CAPTCHA_ABUSE, ip, "captcha_fails",
        {"limit": settings.CAPTCHA_MAX_FAILS_PER_10MIN, "window_seconds": 600},
    )
