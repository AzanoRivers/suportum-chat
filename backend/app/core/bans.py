"""
Bloqueo de usuarios (/ban y /unban, solo admin).

Un usuario bloqueado no puede enviar mensajes en ningun chat: general, directo ni Soporte
(texto, imagen, ni crear un chat nuevo). Puede seguir leyendo. El bloqueo puede ser permanente
o por una cantidad de dias, y un bloqueo vencido se trata como inexistente sin necesidad de
limpiarlo. Un admin no puede bloquear a otro admin (ni a si mismo).

La unica funcion que decide si alguien esta bloqueado es `active_ban`; la usan el socket
(message:send), la subida de imagenes y la creacion de chats de Soporte.

El estado actual vive en las columnas banned* de `users`. Cada bloqueo y desbloqueo ademas deja una
fila en `user_bans_log` (historial de solo agregar, sin clave foranea a users). `ban_user` y
`unban_user` son el unico punto que escribe ambas cosas, en la misma transaccion, asi que el comando
del chat y los botones de la pantalla Usuarios quedan registrados igual.
"""
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional
from uuid import uuid4

import aiosqlite

from app.core.utils import now_iso

logger = logging.getLogger("suportum")

# Duracion maxima de un bloqueo temporal: 10 anos. Para algo mayor existe el bloqueo permanente.
MAX_BAN_DAYS = 3650

# Largo maximo del motivo de un bloqueo (el motivo es obligatorio).
MAX_REASON_LENGTH = 200

# Eventos maximos que devuelve el historial de una persona.
HISTORY_LIMIT = 200

_ISO = "%Y-%m-%dT%H:%M:%SZ"

# Columnas de bloqueo para SELECT sobre `users` (listas y perfiles). `is_banned` ya aplica el vencimiento:
# un bloqueo vencido cuenta como libre. Quien bloqueo se resuelve a su nombre de usuario. `ban_count` es la
# cantidad de veces que se la ha bloqueado (por id o por correo), para ofrecer el historial solo si existe.
BAN_SELECT_SQL = (
    "CASE WHEN banned = 1 AND (banned_until IS NULL OR banned_until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
    " THEN 1 ELSE 0 END AS is_banned, banned_until, banned_at,"
    " (SELECT b.username FROM users b WHERE b.id = users.banned_by) AS banned_by_username,"
    " (SELECT l.reason FROM user_bans_log l WHERE l.project_id = users.project_id AND l.user_id = users.id"
    " AND l.action = 'ban' ORDER BY l.rowid DESC LIMIT 1) AS banned_reason,"
    " (SELECT COUNT(*) FROM user_bans_log l WHERE l.project_id = users.project_id AND l.action = 'ban'"
    " AND (l.user_id = users.id OR l.email = lower(users.email))) AS ban_count"
)


@dataclass(frozen=True)
class BanState:
    """Bloqueo vigente. `until` es None cuando es permanente."""
    until: Optional[str]


@dataclass(frozen=True)
class BanOutcome:
    """Resultado de /ban y /unban. `code` explica el fallo cuando `ok` es False."""
    ok: bool
    code: str = ""
    user_id: str = ""
    username: str = ""
    until: Optional[str] = None


async def active_ban(db: aiosqlite.Connection, project_id: str, user_id: str) -> Optional[BanState]:
    """Bloqueo vigente del usuario, o None si esta libre o el bloqueo ya vencio."""
    try:
        async with db.execute(
            "SELECT banned, banned_until FROM users WHERE id = ? AND project_id = ?",
            (user_id, project_id),
        ) as cur:
            row = await cur.fetchone()
    except Exception:
        # Si no se puede leer no se bloquea a nadie por error: el envio fallaria igual.
        logger.exception("Error reading ban state for user %s", user_id)
        return None
    if row is None or row[0] != 1:
        return None
    until: Optional[str] = row[1]
    if until is not None and until <= now_iso():
        return None
    return BanState(until=until)


async def _find_user(db: aiosqlite.Connection, project_id: str, ref: str) -> Optional[tuple]:
    """(id, username, role, email) del usuario cuyo nombre de usuario o correo coincide con `ref`."""
    key = ref.strip().lower()
    if not key:
        return None
    async with db.execute(
        "SELECT id, username, role, email FROM users"
        " WHERE project_id = ? AND (lower(username) = ? OR lower(email) = ?) LIMIT 1",
        (project_id, key, key),
    ) as cur:
        row = await cur.fetchone()
    return (row[0], row[1], row[2], row[3]) if row else None


def clean_reason(reason: Optional[str]) -> Optional[str]:
    """Motivo sin espacios de mas ni saltos de linea, o None si esta vacio."""
    if reason is None:
        return None
    cleaned = " ".join(reason.split())
    return cleaned or None


async def _log_event(
    db: aiosqlite.Connection,
    project_id: str,
    target: tuple,
    action: str,
    until: Optional[str],
    actor_id: str,
    source: str,
    reason: Optional[str] = None,
) -> None:
    """
    Agrega una fila al historial dentro de la transaccion en curso (el commit lo hace quien llama).
    `target` es (id, username, role, email). Guarda copias del correo (en minusculas) y del nombre de
    usuario del momento, y el nombre de quien lo hizo.
    """
    async with db.execute(
        "SELECT username FROM users WHERE id = ? AND project_id = ?", (actor_id, project_id)
    ) as cur:
        actor_row = await cur.fetchone()
    await db.execute(
        "INSERT INTO user_bans_log"
        " (id, project_id, user_id, email, username, action, until, actor_id, actor_username, source, reason)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            str(uuid4()), project_id, target[0], (target[3] or "").strip().lower(), target[1],
            action, until, actor_id, actor_row[0] if actor_row else "", source, reason,
        ),
    )


async def ban_user(
    db: aiosqlite.Connection,
    project_id: str,
    actor_id: str,
    ref: str,
    days: Optional[int],
    source: str = "command",
    reason: Optional[str] = None,
) -> BanOutcome:
    """
    Bloquea a `ref` (usuario o correo). `days` None = permanente. Re-bloquear reemplaza el plazo.
    `reason` es OBLIGATORIO: queda en el historial. Quien llama valida que no pase de MAX_REASON_LENGTH.
    """
    if clean_reason(reason) is None:
        return BanOutcome(False, "REASON_REQUIRED")
    user = await _find_user(db, project_id, ref)
    if user is None:
        return BanOutcome(False, "USER_NOT_FOUND")
    target_id, username, role, _email = user
    # Un admin no bloquea a otro admin. Como quien ejecuta el comando es admin, esto cubre tambien
    # el bloquearse a si mismo. Un intento rechazado no deja rastro en el historial.
    if role == "admin":
        return BanOutcome(False, "CANNOT_BAN_ADMIN", target_id, username)

    until: Optional[str] = None
    if days is not None:
        until = (datetime.now(tz=timezone.utc) + timedelta(days=days)).strftime(_ISO)

    await db.execute(
        "UPDATE users SET banned = 1, banned_until = ?, banned_at = ?, banned_by = ?,"
        " updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND project_id = ?",
        (until, now_iso(), actor_id, target_id, project_id),
    )
    await _log_event(db, project_id, user, "ban", until, actor_id, source, clean_reason(reason))
    await db.commit()
    return BanOutcome(True, "", target_id, username, until)


async def unban_user(
    db: aiosqlite.Connection,
    project_id: str,
    actor_id: str,
    ref: str,
    source: str = "command",
) -> BanOutcome:
    """Quita el bloqueo de `ref`. Si no tenia uno vigente responde NOT_BANNED (y no deja rastro)."""
    user = await _find_user(db, project_id, ref)
    if user is None:
        return BanOutcome(False, "USER_NOT_FOUND")
    target_id, username, _role, _email = user

    if await active_ban(db, project_id, target_id) is None:
        return BanOutcome(False, "NOT_BANNED", target_id, username)

    await db.execute(
        "UPDATE users SET banned = 0, banned_until = NULL,"
        " updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND project_id = ?",
        (target_id, project_id),
    )
    await _log_event(db, project_id, user, "unban", None, actor_id, source)
    await db.commit()
    return BanOutcome(True, "", target_id, username)


async def ban_history(db: aiosqlite.Connection, project_id: str, user_id: str) -> List[Dict]:
    """
    Historial de bloqueos de una persona, del mas reciente al mas antiguo. Busca por id de usuario Y por el
    correo actual de la cuenta: sigue encontrando los eventos aunque el correo se haya editado despues, o
    aunque el mismo correo se haya registrado como otra cuenta.
    """
    async with db.execute(
        "SELECT lower(email) FROM users WHERE id = ? AND project_id = ?", (user_id, project_id)
    ) as cur:
        row = await cur.fetchone()
    email = row[0] if row and row[0] else ""

    async with db.execute(
        "SELECT action, until, username, actor_username, source, created_at, reason FROM user_bans_log"
        " WHERE project_id = ? AND (user_id = ? OR (? != '' AND email = ?))"
        " ORDER BY rowid DESC LIMIT ?",
        (project_id, user_id, email, email, HISTORY_LIMIT),
    ) as cur:
        rows = await cur.fetchall()
    return [
        {
            "action": r[0],
            "until": r[1],
            "username": r[2],
            "actor_username": r[3],
            "source": r[4],
            "created_at": r[5],
            "reason": r[6],
        }
        for r in rows
    ]
