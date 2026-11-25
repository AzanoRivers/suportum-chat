"""
Ayudas de prueba para el Buzon (feature 18): crear las tablas de directos en una base en memoria y sembrar
conversaciones. Las tablas salen de la migracion real (migrations/008_direct_chats.sql), asi las pruebas usan el mismo
esquema que produccion.
"""
from pathlib import Path
from typing import Iterable, Optional

import aiosqlite

MIGRATION = Path(__file__).resolve().parent.parent / "migrations" / "008_direct_chats.sql"


async def create_direct_tables(conn: aiosqlite.Connection) -> None:
    """Aplica la migracion 008 (la base de prueba ya debe tener `projects`, `users` y `messages`)."""
    await conn.executescript(MIGRATION.read_text(encoding="utf-8"))
    await conn.commit()


async def seed_direct(
    conn: aiosqlite.Connection,
    user_x: str,
    user_y: str,
    project: str = "p1",
    status: str = "open",
    opened_by: Optional[str] = None,
    hidden: Iterable[str] = (),
    unread: Optional[dict] = None,
    closed_at: Optional[str] = None,
    chat_id: Optional[str] = None,
) -> str:
    """Inserta una conversacion directa con sus dos miembros y devuelve su room_id."""
    user_a, user_b = sorted((user_x, user_y))
    room_id = "direct:" + user_a + ":" + user_b
    chat = chat_id or "chat-" + user_a + "-" + user_b
    await conn.execute(
        "INSERT INTO direct_chats (id, project_id, user_a, user_b, room_id, opened_by, status, closed_by, closed_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (chat, project, user_a, user_b, room_id, opened_by or user_a, status,
         user_a if status == "closed" else None, closed_at),
    )
    for member in (user_a, user_b):
        await conn.execute(
            "INSERT INTO direct_chat_members (chat_id, user_id, hidden_at, unread_count) VALUES (?, ?, ?, ?)",
            (chat, member, "2026-01-01T00:00:00Z" if member in tuple(hidden) else None, (unread or {}).get(member, 0)),
        )
    await conn.commit()
    return room_id
