"""
Modo mantenimiento del proyecto (b27).

Con el mantenimiento activo, client y agent no pueden entrar: el guard comun de REST, el login, el registro, la renovacion
de sesion y el handshake de sockets responden `503 MAINTENANCE`. El admin nunca se ve afectado. Al activar se fija
`sessions_valid_after = ahora`: todo token de un rol no admin emitido antes (`iat` menor) queda vencido de verdad
(`401 AUTH_SESSION_EXPIRED`), haya o no mantenimiento. Los endpoints de intake por `sk_live_` no pasan por aqui.

Los helpers no lanzan: devuelven un `Block` (o None) y el llamador decide como responder.
"""
import logging
import time
from dataclasses import dataclass
from typing import Any, List, Optional

import aiosqlite
from fastapi import HTTPException

logger = logging.getLogger("suportum")

MESSAGE_MAX = 200
CODE_MAINTENANCE = "MAINTENANCE"
CODE_SESSION_EXPIRED = "AUTH_SESSION_EXPIRED"
ADMIN_ROLE = "admin"


@dataclass
class State:
    enabled: bool
    message: Optional[str]
    sessions_valid_after: int


@dataclass
class Block:
    """Motivo por el que una cuenta no admin no puede seguir: codigo, estado HTTP y texto del admin (solo MAINTENANCE)."""
    code: str
    status: int
    message: Optional[str] = None

    def to_http_exception(self) -> HTTPException:
        if self.code == CODE_MAINTENANCE:
            return HTTPException(
                status_code=self.status,
                detail={"error": {"code": self.code, "message": self.message}},
            )
        return HTTPException(status_code=self.status, detail=self.code)


def _col(row: Any, key: str, default: Any) -> Any:
    """Lee una columna de una fila (sqlite3.Row o dict); si la columna no esta devuelve `default` (proyecto sin migrar)."""
    try:
        value = row[key]
    except (KeyError, IndexError):
        return default
    return default if value is None else value


def state_from_row(row: Any) -> State:
    message = _col(row, "maintenance_message", None)
    return State(
        enabled=bool(_col(row, "maintenance_enabled", 0)),
        message=message if isinstance(message, str) and message else None,
        sessions_valid_after=int(_col(row, "sessions_valid_after", 0)),
    )


async def get_state(db: aiosqlite.Connection, project_id: str) -> Optional[State]:
    """Estado de mantenimiento del proyecto (siempre filtrado por project_id), o None si no existe."""
    async with db.execute(
        "SELECT maintenance_enabled, maintenance_message, sessions_valid_after FROM projects WHERE id = ?",
        (project_id,),
    ) as cursor:
        row = await cursor.fetchone()
    return state_from_row(row) if row is not None else None


def iat_is_stale(iat: object, sessions_valid_after: int) -> bool:
    """True si el token (emitido en `iat`) es anterior al corte. Con corte activo (> 0) un `iat` ausente o invalido cuenta como vencido."""
    if sessions_valid_after <= 0:
        return False
    if isinstance(iat, bool) or not isinstance(iat, (int, float)):
        return True
    return float(iat) < sessions_valid_after


def evaluate(state: Optional[State], role: str, iat: object, check_maintenance: bool = True) -> Optional[Block]:
    """
    Decision pura para una cuenta ya autenticada. El admin pasa siempre. Para los demas: mantenimiento activo
    (`503 MAINTENANCE`, solo si `check_maintenance`), luego `iat` anterior al corte (`401 AUTH_SESSION_EXPIRED`).
    """
    if state is None or role == ADMIN_ROLE:
        return None
    if check_maintenance and state.enabled:
        return Block(CODE_MAINTENANCE, 503, state.message)
    if iat_is_stale(iat, state.sessions_valid_after):
        return Block(CODE_SESSION_EXPIRED, 401)
    return None


async def check_account(
    db: aiosqlite.Connection, project_id: str, role: str, iat: object, check_maintenance: bool = True
) -> Optional[Block]:
    """Igual que `evaluate`, leyendo el estado del proyecto. El admin no consulta la base."""
    if role == ADMIN_ROLE:
        return None
    return evaluate(await get_state(db, project_id), role, iat, check_maintenance)


def now_epoch() -> int:
    return int(time.time())


async def apply_change(
    db: aiosqlite.Connection, project_id: str, enabled: bool, message: Optional[str]
) -> State:
    """
    Activa o desactiva el mantenimiento. Activar guarda el texto (o NULL) y fija `sessions_valid_after = ahora`. Desactivar
    pone el texto en NULL y NO toca `sessions_valid_after` (las sesiones vencidas siguen vencidas).
    """
    if enabled:
        await db.execute(
            "UPDATE projects SET maintenance_enabled = 1, maintenance_message = ?, sessions_valid_after = ?,"
            " updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?",
            (message, now_epoch(), project_id),
        )
    else:
        await db.execute(
            "UPDATE projects SET maintenance_enabled = 0, maintenance_message = NULL,"
            " updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?",
            (project_id,),
        )
    await db.commit()
    state = await get_state(db, project_id)
    return state if state is not None else State(enabled, message, 0)


def _namespace_sids(sio: Any, namespace: str) -> List[str]:
    """Todos los sockets conectados al namespace (un namespace por proyecto). Nunca lanza."""
    try:
        return [sid for sid, _eio in sio.manager.get_participants(namespace, None)]
    except Exception:
        logger.exception("Error listing sockets of namespace")
        return []


async def _session_role(sio: Any, sid: str, namespace: str) -> Optional[str]:
    try:
        session = await sio.get_session(sid, namespace=namespace)
    except Exception:
        return None
    role = session.get("role") if isinstance(session, dict) else None
    return role if isinstance(role, str) else None


async def disconnect_non_admin(sio: Any, namespace: str) -> int:
    """
    Al activar: a cada socket conectado de un rol que no es admin le emite `maintenance:started` y lo desconecta. Un socket
    sin sesion legible se trata como no admin (falla cerrado). Devuelve cuantos desconecto. Nunca lanza.
    """
    count = 0
    for sid in _namespace_sids(sio, namespace):
        try:
            if await _session_role(sio, sid, namespace) == ADMIN_ROLE:
                continue
            await sio.emit("maintenance:started", {}, to=sid, namespace=namespace)
            await sio.disconnect(sid, namespace=namespace)
            count += 1
        except Exception:
            logger.exception("Error disconnecting socket for maintenance")
    return count


async def notify_ended(sio: Any, namespace: str) -> int:
    """Al desactivar: emite `maintenance:ended` a los sockets de admin conectados. Devuelve cuantos. Nunca lanza."""
    count = 0
    for sid in _namespace_sids(sio, namespace):
        try:
            if await _session_role(sio, sid, namespace) != ADMIN_ROLE:
                continue
            await sio.emit("maintenance:ended", {}, to=sid, namespace=namespace)
            count += 1
        except Exception:
            logger.exception("Error notifying maintenance end")
    return count
