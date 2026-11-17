"""
Bloqueo de usuarios (/ban y /unban, solo admin).

Un usuario bloqueado no puede enviar mensajes en ningun chat: general, directo ni Soporte
(texto, imagen, ni crear un chat nuevo). Puede seguir leyendo. El bloqueo puede ser permanente
o por una cantidad de dias, y un bloqueo vencido se trata como inexistente sin necesidad de
limpiarlo. Un admin no puede bloquear a otro admin (ni a si mismo). El motivo es obligatorio.

La unica funcion que decide si alguien esta bloqueado es `active_ban`; la usan el socket
(message:send), la subida de imagenes y la creacion de chats de Soporte. Si no puede leer el
estado falla CERRADO: ante la duda no se deja enviar (ver `active_ban`).

Un AGENTE bloqueado no puede hacer absolutamente nada: ni escribir, ni leer, ni cambiar estados de tickets o
pedidos (ver `is_banned_agent`, que usan la guarda de REST y los sockets). Un cliente bloqueado solo pierde la
escritura y sigue leyendo. Quien pasa a admin deja de estar bloqueado (`PROMOTION_REASON`).

El estado actual vive en las columnas banned* de `users`. Cada bloqueo y desbloqueo ademas deja una
fila en `user_bans_log` (historial de solo agregar, sin clave foranea a users). `ban_target` y
`unban_target` son el unico punto que escribe ambas cosas, en la misma transaccion, asi que el comando
del chat y los botones de la pantalla Usuarios quedan registrados igual. El comando resuelve a la persona
por nombre de usuario o correo (`ban_user`, `unban_user`); la pantalla Usuarios ya conoce su id y
bloquea a esa cuenta exacta (`ban_target`, `unban_target`), sin pasar por el nombre.
"""
import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple
from uuid import uuid4

import aiosqlite

from app.core.utils import now_iso

logger = logging.getLogger("suportum")

# Duracion maxima de un bloqueo temporal: 10 anos. Para algo mayor existe el bloqueo permanente.
MAX_BAN_DAYS = 3650

# Largo maximo del motivo de un bloqueo (el motivo es obligatorio).
MAX_REASON_LENGTH = 200

# Motivo con el que queda registrado el desbloqueo automatico al ascender a una persona bloqueada a admin. Es un
# codigo, no un texto: la interfaz lo traduce al mostrar el historial.
PROMOTION_REASON = "promoted_to_admin"

# Eventos maximos que devuelve el historial de una persona.
HISTORY_LIMIT = 200

_ISO = "%Y-%m-%dT%H:%M:%SZ"

# Columnas de bloqueo para SELECT sobre `users` (listas y perfiles). `is_banned` ya aplica el vencimiento:
# un bloqueo vencido cuenta como libre. Quien bloqueo se resuelve a su nombre de usuario. `ban_count` es la
# cantidad de veces que se la ha bloqueado (por id o por correo), para ofrecer el historial solo si existe.
# El detalle (motivo, quien, cuando, cuantas veces) es solo para admin: users.py lo oculta al resto.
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
    # Rol de la cuenta bloqueada: un agente se expulsa de sus salas al instante.
    role: str = ""


async def active_ban(
    db: aiosqlite.Connection, project_id: str, user_id: str, fail_closed: bool = True,
) -> Optional[BanState]:
    """
    Bloqueo vigente del usuario, o None si esta libre o el bloqueo ya vencio.

    Si la lectura falla (por ejemplo la base esta bloqueada un instante) se reintenta una vez y, si sigue
    fallando, con `fail_closed` (lo normal) se responde "bloqueado": un envio que no se puede verificar no
    pasa, en vez de dejar pasar a quien quizas esta bloqueado. Quien solo informa (el estado que se le
    muestra a la persona, el chequeo de /unban) pasa `fail_closed=False` y recibe None.
    """
    row = None
    for attempt in range(2):
        try:
            async with db.execute(
                "SELECT banned, banned_until FROM users WHERE id = ? AND project_id = ?",
                (user_id, project_id),
            ) as cur:
                row = await cur.fetchone()
            break
        except Exception:
            logger.exception("Error reading ban state for user %s (attempt %d)", user_id, attempt + 1)
            if attempt == 0:
                await asyncio.sleep(0.05)
            elif fail_closed:
                return BanState(until=None)
            else:
                return None
    if row is None or row[0] != 1:
        return None
    until: Optional[str] = row[1]
    if until is not None and until <= now_iso():
        return None
    return BanState(until=until)


async def is_banned_agent(db: aiosqlite.Connection, project_id: str, user_id: str, role: str) -> bool:
    """
    True si `role` es agente y tiene un bloqueo vigente. Un agente bloqueado no puede hacer absolutamente nada
    (ni leer ni escribir ni gestionar): sus privilegios de staff quedan suspendidos. `role` es el del token o el
    de la sesion del socket, igual que en el resto de las guardas. Falla cerrado, como `active_ban`.
    """
    return role == "agent" and await active_ban(db, project_id, user_id) is not None


async def is_active_admin(db: aiosqlite.Connection, project_id: str, user_id: str) -> bool:
    """
    True si la cuenta es admin Y esta activa segun la base AHORA. El rol de un socket se fija al conectar:
    para moderar se vuelve a leer, asi un admin degradado o desactivado pierde el poder al instante.
    """
    try:
        async with db.execute(
            "SELECT role, is_active FROM users WHERE id = ? AND project_id = ?", (user_id, project_id)
        ) as cur:
            row = await cur.fetchone()
    except Exception:
        logger.exception("Error reading role for user %s", user_id)
        return False
    return bool(row and row[0] == "admin" and row[1] == 1)


async def get_user_by_id(db: aiosqlite.Connection, project_id: str, user_id: str) -> Optional[tuple]:
    """(id, username, role, email) de la cuenta con ese id en el proyecto, o None."""
    async with db.execute(
        "SELECT id, username, role, email FROM users WHERE id = ? AND project_id = ?", (user_id, project_id)
    ) as cur:
        row = await cur.fetchone()
    return (row[0], row[1], row[2], row[3]) if row else None


async def resolve_user(db: aiosqlite.Connection, project_id: str, ref: str) -> Tuple[Optional[tuple], str]:
    """
    Resuelve `ref` (nombre de usuario o correo, sin distinguir mayusculas) a (id, username, role, email).
    Devuelve (usuario, "") o (None, codigo) con USER_NOT_FOUND o AMBIGUOUS_USER.

    La unicidad de `users` distingue mayusculas ("Ana" y "ana" pueden coexistir) y un nombre de usuario puede
    coincidir con el correo de otro. Si hay mas de una coincidencia solo se acepta la que sea IGUAL a lo escrito
    (con sus mayusculas); si no, se pide precision en vez de bloquear a una cuenta cualquiera.
    """
    typed = ref.strip()
    key = typed.lower()
    if not key:
        return None, "USER_NOT_FOUND"
    async with db.execute(
        "SELECT id, username, role, email FROM users"
        " WHERE project_id = ? AND (lower(username) = ? OR lower(email) = ?) LIMIT 3",
        (project_id, key, key),
    ) as cur:
        rows = await cur.fetchall()
    users = [(r[0], r[1], r[2], r[3]) for r in rows]
    if not users:
        return None, "USER_NOT_FOUND"
    if len(users) == 1:
        return users[0], ""
    exact = [u for u in users if u[1] == typed]
    if len(exact) == 1:
        return exact[0], ""
    return None, "AMBIGUOUS_USER"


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


async def ban_target(
    db: aiosqlite.Connection,
    project_id: str,
    actor_id: str,
    user: tuple,
    days: Optional[int],
    source: str = "command",
    reason: Optional[str] = None,
) -> BanOutcome:
    """
    Bloquea a la cuenta `user` ((id, username, role, email), ya resuelta). `days` None = permanente.
    Re-bloquear reemplaza el plazo. `reason` es OBLIGATORIO y queda en el historial; quien llama valida que no
    pase de MAX_REASON_LENGTH.
    """
    cleaned = clean_reason(reason)
    if cleaned is None:
        return BanOutcome(False, "REASON_REQUIRED")
    target_id, username, role, _email = user
    # Un admin no bloquea a otro admin. Como quien ejecuta la accion es admin, esto cubre tambien el
    # bloquearse a si mismo. Un intento rechazado no deja rastro en el historial.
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
    await _log_event(db, project_id, user, "ban", until, actor_id, source, cleaned)
    await db.commit()
    return BanOutcome(True, "", target_id, username, until, role)


async def ban_user(
    db: aiosqlite.Connection,
    project_id: str,
    actor_id: str,
    ref: str,
    days: Optional[int],
    source: str = "command",
    reason: Optional[str] = None,
) -> BanOutcome:
    """Bloquea a quien corresponda a `ref` (usuario o correo). Ver `resolve_user` y `ban_target`."""
    if clean_reason(reason) is None:
        return BanOutcome(False, "REASON_REQUIRED")
    user, code = await resolve_user(db, project_id, ref)
    if user is None:
        return BanOutcome(False, code)
    return await ban_target(db, project_id, actor_id, user, days, source, reason)


async def unban_target(
    db: aiosqlite.Connection,
    project_id: str,
    actor_id: str,
    user: tuple,
    source: str = "command",
    reason: Optional[str] = None,
) -> BanOutcome:
    """
    Quita el bloqueo de la cuenta `user`. Si no tenia uno vigente responde NOT_BANNED (y no deja rastro).
    `reason` queda en el evento de desbloqueo solo para los automaticos (PROMOTION_REASON): un /unban normal no lleva.
    """
    target_id, username, _role, _email = user
    if await active_ban(db, project_id, target_id, fail_closed=False) is None:
        return BanOutcome(False, "NOT_BANNED", target_id, username)

    await db.execute(
        "UPDATE users SET banned = 0, banned_until = NULL,"
        " updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND project_id = ?",
        (target_id, project_id),
    )
    await _log_event(db, project_id, user, "unban", None, actor_id, source, reason)
    await db.commit()
    return BanOutcome(True, "", target_id, username)


async def unban_user(
    db: aiosqlite.Connection,
    project_id: str,
    actor_id: str,
    ref: str,
    source: str = "command",
) -> BanOutcome:
    """Quita el bloqueo de quien corresponda a `ref` (usuario o correo). Ver `resolve_user` y `unban_target`."""
    user, code = await resolve_user(db, project_id, ref)
    if user is None:
        return BanOutcome(False, code)
    return await unban_target(db, project_id, actor_id, user, source)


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
