"""
Historial de mensajes de una sala, compartido por Socket.IO (room:join, message:load_more)
y por el endpoint REST GET /messages/{room_id}.

Una sola implementacion garantiza el mismo contrato en ambos: identidad simulada de los
comandos /test y /testadmin (nunca se revela el admin real), adjuntos y paginacion por cursor.
"""
import logging
from typing import Optional, Tuple

from app.core.chat_commands import simulated_identity
from app.core.tickets import SYSTEM_CONTENT_TYPE, SYSTEM_IDENTITY

logger = logging.getLogger("suportum")

# Mensajes por pagina de historial (room:join, message:load_more y GET /messages).
HISTORY_PAGE_SIZE = 50


async def fetch_history(
    project_id: str,
    room_id: str,
    db: object,
    limit: int = HISTORY_PAGE_SIZE,
    before_id: Optional[str] = None,
) -> Tuple[list, bool]:
    """
    Retorna (mensajes, has_more): una pagina de hasta `limit` mensajes del room en
    orden cronologico ascendente. Sin `before_id` es la pagina mas reciente; con
    `before_id` son los mensajes inmediatamente anteriores a ese mensaje.

    La query trae DESC para aplicar LIMIT (+1 para saber si hay mas), luego se invierte.
    Cursor por (created_at, id): created_at tiene resolucion de segundos, el id
    desempata mensajes del mismo segundo.
    """
    try:
        params: list = [project_id, room_id]
        cursor_clause = ""
        if before_id is not None:
            async with db.execute(
                "SELECT created_at FROM messages WHERE id = ? AND project_id = ? AND room_id = ?",
                (before_id, project_id, room_id),
            ) as cur:
                ref = await cur.fetchone()
            if ref is None:
                return [], False
            cursor_clause = " AND (m.created_at < ? OR (m.created_at = ? AND m.id < ?))"
            params.extend([ref[0], ref[0], before_id])
        params.append(limit + 1)

        async with db.execute(
            "SELECT m.id, m.room_id, m.sender_id, u.username AS sender_username,"
            " u.role AS sender_role, m.content, m.content_type, m.created_at,"
            " a.url, a.width, a.height, a.size_bytes, m.simulated_as"
            " FROM messages m"
            " JOIN users u ON m.sender_id = u.id"
            " LEFT JOIN attachments a ON a.message_id = m.id"
            " WHERE m.project_id = ? AND m.room_id = ?" + cursor_clause +
            " ORDER BY m.created_at DESC, m.id DESC"
            " LIMIT ?",
            params,
        ) as cursor:
            rows = await cursor.fetchall()

        has_more = len(rows) > limit
        rows = rows[:limit]

        # Invertir para orden cronologico ascendente
        result = []
        for row in reversed(rows):
            identity = simulated_identity(row[12])
            is_system = row[6] == SYSTEM_CONTENT_TYPE
            item = {
                "id": row[0],
                "room_id": row[1],
                "user_id": SYSTEM_IDENTITY["user_id"] if is_system else identity.user_id if identity else row[2],
                "username": SYSTEM_IDENTITY["username"] if is_system else identity.username if identity else row[3],
                "role": SYSTEM_IDENTITY["role"] if is_system else identity.role if identity else row[4],
                "content": row[5],
                "content_type": row[6],
                "created_at": row[7],
            }
            if row[8] is not None:
                item["attachment"] = {
                    "url": row[8],
                    "width": row[9],
                    "height": row[10],
                    "size_bytes": row[11],
                }
            result.append(item)
        return result, has_more
    except Exception:
        logger.exception("Error fetching history for room %s", room_id)
        return [], False
