"""
Periodic cleanup job for Suportum.

Deletes old messages (and their attachment files on disk) once they pass MESSAGE_RETENTION_DAYS. Runs at startup and
every 24 hours.

What is purged:
- General and any other room: messages older than the retention period.
- `ticket:*` rooms (Support chats): never purged, they keep their whole history.
- `direct:*` rooms (the Inbox, feature 18): ONLY closed direct chats whose closure (`closed_at`, or `last_message_at`
  / `created_at` when missing) is older than the retention period. The messages, the attachment files and the
  `direct_chats` row go (`direct_chat_members` cascade). Open direct chats are never purged. Messages of a `direct:*`
  room that has no `direct_chats` row (orphans: non canonical ids, or a pair that never existed) follow the general
  rule so they do not stay forever.

attachments rows are removed automatically via ON DELETE CASCADE in SQLite.
Physical files on disk must be deleted explicitly before the DB rows are gone. They live under
UPLOAD_DIR/<project>/chat/<room>/<year>/<month>/<uuid>.webp and `attachments.url` is "/uploads/" + that relative path,
so the url is the reliable way to find the file.
"""
import asyncio
import logging
from pathlib import Path
from typing import List, Optional, Tuple

import aiosqlite

from app.config import settings
from app.database import get_db

logger = logging.getLogger("suportum.cleanup")

_24_HOURS = 86400

_UPLOADS_URL_PREFIX = "/uploads/"

# (filename, url) de un adjunto a borrar de disco
Attachment = Tuple[str, str]


async def purge_old_messages() -> None:
    """
    Delete messages and attachment files older than MESSAGE_RETENTION_DAYS (see the module docstring for what is
    exempt). Never raises: a failure in the direct chats step is logged and the rest still runs.
    """
    db: aiosqlite.Connection = await get_db()
    retention = settings.MESSAGE_RETENTION_DAYS
    cutoff_modifier = f"-{retention} days"

    # General rooms and orphan direct messages. Support chats and live direct chats are exempt.
    old_attachments: List[Attachment] = []
    async with db.execute(
        "SELECT a.filename, a.url FROM attachments a"
        " WHERE a.created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)"
        " AND a.room_id NOT LIKE 'ticket:%'"
        " AND (a.room_id NOT LIKE 'direct:%'"
        "      OR NOT EXISTS (SELECT 1 FROM direct_chats c WHERE c.project_id = a.project_id AND c.room_id = a.room_id))",
        (cutoff_modifier,),
    ) as cursor:
        old_attachments = [(r[0], r[1]) for r in await cursor.fetchall()]

    # Delete old messages; attachments rows cascade automatically
    async with db.execute(
        "DELETE FROM messages"
        " WHERE created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)"
        " AND room_id NOT LIKE 'ticket:%'"
        " AND (room_id NOT LIKE 'direct:%'"
        "      OR NOT EXISTS (SELECT 1 FROM direct_chats c WHERE c.project_id = messages.project_id"
        "                     AND c.room_id = messages.room_id))",
        (cutoff_modifier,),
    ) as cursor:
        deleted_rows = cursor.rowcount

    await db.commit()

    direct_rows = 0
    try:
        direct_rows, direct_attachments = await _purge_closed_direct_chats(db, cutoff_modifier)
        old_attachments.extend(direct_attachments)
    except Exception:
        logger.exception("cleanup: error purging closed direct chats")
    deleted_rows += direct_rows

    # Remove physical files from disk en un thread para no bloquear el event loop
    if old_attachments:
        deleted_files = await asyncio.to_thread(_delete_attachment_files, old_attachments, settings.UPLOAD_DIR)
    else:
        deleted_files = 0

    await purge_signup_records()

    if deleted_rows:
        logger.info(
            "cleanup: deleted %d messages and %d attachment files (retention=%d days)",
            deleted_rows,
            deleted_files,
            retention,
        )


async def purge_signup_records() -> None:
    """
    Purga account_creations (ACCOUNT_CREATIONS_RETENTION_DAYS) y security_events (SECURITY_EVENTS_RETENTION_DAYS).
    Un evento de circuito aun abierto (resolved_at NULL) nunca se borra. Nunca lanza.
    """
    try:
        db: aiosqlite.Connection = await get_db()
        await db.execute(
            "DELETE FROM account_creations WHERE created_at < datetime('now', ?)",
            (f"-{settings.ACCOUNT_CREATIONS_RETENTION_DAYS} days",),
        )
        await db.execute(
            "DELETE FROM security_events WHERE created_at < datetime('now', ?)"
            " AND NOT (kind = 'REGISTRATION_CIRCUIT_OPEN' AND resolved_at IS NULL)",
            (f"-{settings.SECURITY_EVENTS_RETENTION_DAYS} days",),
        )
        await db.commit()
    except Exception:
        logger.exception("cleanup: error purging signup records")


async def _purge_closed_direct_chats(db: aiosqlite.Connection, cutoff_modifier: str) -> Tuple[int, List[Attachment]]:
    """
    Borra los chats directos CERRADOS cuyo cierre es mas viejo que la retencion: sus mensajes, su fila y sus
    miembros. Devuelve (mensajes borrados, adjuntos cuyos archivos hay que borrar de disco). Los abiertos no se tocan.
    """
    async with db.execute(
        "SELECT id, project_id, room_id FROM direct_chats"
        " WHERE status = 'closed'"
        " AND COALESCE(closed_at, last_message_at, created_at) < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)",
        (cutoff_modifier,),
    ) as cursor:
        chats = [(r[0], r[1], r[2]) for r in await cursor.fetchall()]

    deleted_messages = 0
    attachments: List[Attachment] = []
    for chat_id, project_id, room_id in chats:
        async with db.execute(
            "SELECT filename, url FROM attachments WHERE project_id = ? AND room_id = ?", (project_id, room_id),
        ) as cursor:
            attachments.extend((r[0], r[1]) for r in await cursor.fetchall())
        async with db.execute(
            "DELETE FROM messages WHERE project_id = ? AND room_id = ?", (project_id, room_id),
        ) as cursor:
            deleted_messages += cursor.rowcount
        # Los miembros caen por cascada; se borran tambien a mano por si las claves foraneas estan apagadas
        await db.execute("DELETE FROM direct_chat_members WHERE chat_id = ?", (chat_id,))
        await db.execute("DELETE FROM direct_chats WHERE id = ? AND project_id = ?", (chat_id, project_id))
    await db.commit()
    return deleted_messages, attachments


def _delete_attachment_files(attachments: List[Attachment], upload_dir: str) -> int:
    """Elimina los archivos fisicos de disco a partir de su url. Sincrono; llamar con asyncio.to_thread."""
    deleted = 0
    base = Path(upload_dir).resolve()
    for _filename, url in attachments:
        file_path = _path_from_url(base, url)
        if file_path is None or not file_path.is_file():
            continue
        try:
            file_path.unlink()
            deleted += 1
        except OSError:
            logger.warning("Could not delete attachment file: %s", file_path)
    return deleted


def _path_from_url(base: Path, url: str) -> Optional[Path]:
    """
    Ruta en disco de "/uploads/<relativa>", solo si queda dentro de `base` (proteccion contra path traversal).
    None si la url no tiene esa forma o intenta salirse.
    """
    if not url.startswith(_UPLOADS_URL_PREFIX):
        return None
    candidate = (base / url[len(_UPLOADS_URL_PREFIX):]).resolve()
    try:
        candidate.relative_to(base)
    except ValueError:
        return None
    return candidate
