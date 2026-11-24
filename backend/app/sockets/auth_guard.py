"""
Control de expiracion del token en un socket abierto.

El JWT solo se valida en `connect`. Este modulo guarda su `exp` en la sesion del socket y revisa
cada evento entrante. Si el token vencio, el evento no se procesa, se responde `AUTH_TOKEN_EXPIRED`
y arranca un temporizador de gracia por socket. El cliente renueva el token por REST y lo envia con
`auth:refresh`. Si la gracia se cumple sin un token valido, el servidor desconecta el socket.

Ademas el servidor avisa de forma proactiva: al conectar (y en cada `auth:refresh`) programa UN temporizador por
socket al `exp` del token. Si al cumplirse no llego un token valido, emite `session:expired` y arranca la misma
gracia, de modo que un chat inactivo se entera sin esperar a un evento del usuario.

Tambien rechaza tokens revocados por `SESSIONS_VALID_AFTER` (`iat` anterior al corte): `AUTH_SESSION_REVOKED`.

El cliente no calcula nada: solo obedece al servidor.
"""
import asyncio
import functools
import logging
import time
from typing import Any, Awaitable, Callable, Dict, Optional, Tuple

from app.config import settings
from app.core.auth import is_revoked
from app.sockets.server import sio

logger = logging.getLogger("suportum")

# (namespace, sid) -> tarea de gracia pendiente. Se limpia al renovar, al desconectar o al vencer la gracia.
_grace_tasks: Dict[Tuple[str, str], "asyncio.Task[None]"] = {}


# (namespace, sid) -> tarea del aviso proactivo al `exp`. Un solo temporizador por socket.
_expiry_tasks: Dict[Tuple[str, str], "asyncio.Task[None]"] = {}


def _now() -> float:
    return time.time()


def is_expired(session: Optional[dict]) -> bool:
    """True si la sesion tiene un `exp` y ya paso. Una sesion sin `exp` no se considera vencida."""
    if not session:
        return False
    exp = session.get("exp")
    if not isinstance(exp, (int, float)):
        return False
    return _now() >= float(exp)


def session_error_code(session: Optional[dict]) -> Optional[str]:
    """Codigo de error si la sesion del socket ya no es valida (revocada o vencida), o None si sigue vigente."""
    if not session:
        return None
    if is_revoked(session.get("iat")):
        return "AUTH_SESSION_REVOKED"
    if is_expired(session):
        return "AUTH_TOKEN_EXPIRED"
    return None


def pending_expiry_count() -> int:
    """Cantidad de temporizadores de aviso proactivo activos (para pruebas y diagnostico)."""
    return len(_expiry_tasks)


def pending_grace_count() -> int:
    """Cantidad de temporizadores de gracia activos (para pruebas y diagnostico)."""
    return len(_grace_tasks)


def cancel_grace(namespace: str, sid: str) -> None:
    """Cancela el temporizador de gracia de un socket, si existe."""
    task = _grace_tasks.pop((namespace, sid), None)
    if task is not None and not task.done() and task is not asyncio.current_task():
        task.cancel()


def start_grace(namespace: str, sid: str) -> None:
    """Arranca la gracia si no hay una en curso. No la reinicia con cada evento rechazado."""
    key = (namespace, sid)
    if key in _grace_tasks:
        return
    _grace_tasks[key] = asyncio.ensure_future(_disconnect_after_grace(namespace, sid))


def cancel_expiry(namespace: str, sid: str) -> None:
    """Cancela el temporizador de aviso proactivo de un socket, si existe."""
    task = _expiry_tasks.pop((namespace, sid), None)
    if task is not None and not task.done() and task is not asyncio.current_task():
        task.cancel()


def cancel_session_timers(namespace: str, sid: str) -> None:
    """Limpia todos los temporizadores de un socket (aviso proactivo y gracia). Se llama al desconectar."""
    cancel_expiry(namespace, sid)
    cancel_grace(namespace, sid)


def schedule_expiry(namespace: str, sid: str, exp: object) -> None:
    """
    Programa (reemplazando el anterior) el aviso proactivo al `exp` del token. Sin `exp` numerico no programa nada.
    Debe llamarse en connect y tras cada `auth:refresh` valido.
    """
    cancel_expiry(namespace, sid)
    if isinstance(exp, bool) or not isinstance(exp, (int, float)):
        return
    _expiry_tasks[(namespace, sid)] = asyncio.ensure_future(_notify_at_expiry(namespace, sid, float(exp)))


async def _notify_at_expiry(namespace: str, sid: str, exp: float) -> None:
    """Duerme hasta `exp`, y si el socket sigue con ese token vencido emite `session:expired` y arranca la gracia."""
    key = (namespace, sid)
    try:
        remaining = exp - _now()
        while remaining > 0:
            await asyncio.sleep(remaining)
            remaining = exp - _now()
        _expiry_tasks.pop(key, None)
        session = await sio.get_session(sid, namespace=namespace)
        if not session or session.get("exp") != exp:
            return
        code = session_error_code(session) or "AUTH_TOKEN_EXPIRED"
        await sio.emit("session:expired", {"code": code}, to=sid, namespace=namespace)
        start_grace(namespace, sid)
    except asyncio.CancelledError:
        return
    except Exception:
        _expiry_tasks.pop(key, None)
        logger.exception("Error notifying session expiry")


async def _disconnect_after_grace(namespace: str, sid: str) -> None:
    """Espera la gracia y desconecta el socket. Nunca lanza."""
    try:
        await asyncio.sleep(settings.SOCKET_AUTH_GRACE_SECONDS)
    except asyncio.CancelledError:
        return
    _grace_tasks.pop((namespace, sid), None)
    try:
        logger.info("Socket auth grace elapsed, disconnecting sid=%s", sid)
        await sio.disconnect(sid, namespace=namespace)
    except Exception:
        logger.exception("Error disconnecting socket after auth grace")


def requires_fresh_token(event: str) -> Callable[[Callable[..., Awaitable[Any]]], Callable[..., Awaitable[Any]]]:
    """
    Fabrica del decorador para handlers de eventos entrantes: si el token de la sesion vencio, no ejecuta el handler,
    emite `error` con `AUTH_TOKEN_EXPIRED` (mas el nombre del evento rechazado, `event`) y arranca la gracia.
    """
    def decorator(handler: Callable[..., Awaitable[Any]]) -> Callable[..., Awaitable[Any]]:
        @functools.wraps(handler)
        async def wrapper(namespace: str, sid: str, *args: Any) -> Any:
            try:
                session = await sio.get_session(sid, namespace=namespace)
            except Exception:
                session = None
            code = session_error_code(session)
            if code is not None:
                await sio.emit(
                    "error",
                    {"code": code, "event": event},
                    to=sid,
                    namespace=namespace,
                )
                start_grace(namespace, sid)
                return None
            return await handler(namespace, sid, *args)

        return wrapper

    return decorator
