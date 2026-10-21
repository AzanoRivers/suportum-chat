"""
Tests de la paginacion del historial (_fetch_history).

Cubre:
- Sin cursor: ultima pagina en orden cronologico y has_more correcto.
- Con before_id: pagina inmediatamente anterior, sin solapar ni saltar mensajes.
- Mensajes con el mismo created_at (resolucion de segundos): el id desempata.
- Recorrer todo el historial por paginas devuelve cada mensaje exactamente una vez.
- before_id inexistente o de otra sala devuelve vacio sin error.
- Los adjuntos viajan en la pagina.
"""
import aiosqlite
import pytest
import pytest_asyncio

from app.sockets.events import _fetch_history

PROJECT = "p1"
ROOM = "general"


@pytest_asyncio.fixture
async def db():
    conn = await aiosqlite.connect(":memory:")
    await conn.executescript(
        """
        CREATE TABLE users (id TEXT PRIMARY KEY, project_id TEXT, username TEXT, role TEXT);
        CREATE TABLE messages (
            id TEXT PRIMARY KEY, project_id TEXT, room_id TEXT, sender_id TEXT,
            content TEXT, content_type TEXT, created_at TEXT, simulated_as TEXT
        );
        CREATE TABLE attachments (
            id TEXT PRIMARY KEY, message_id TEXT, url TEXT,
            width INTEGER, height INTEGER, size_bytes INTEGER
        );
        INSERT INTO users VALUES ('u1', 'p1', 'ana', 'client');
        """
    )
    yield conn
    await conn.close()


async def _seed(db, count, per_second=1, room=ROOM):
    """Inserta `count` mensajes m000.. con per_second mensajes por cada segundo."""
    for i in range(count):
        second = i // per_second
        await db.execute(
            "INSERT INTO messages VALUES (?, ?, ?, 'u1', ?, 'text', ?, NULL)",
            (f"{room}-m{i:03d}", PROJECT, room, f"msg {i}", f"2026-10-20T10:{second // 60:02d}:{second % 60:02d}Z"),
        )
    await db.commit()


def _ids(messages):
    return [m["id"] for m in messages]


async def test_latest_page_is_chronological_and_flags_more(db):
    await _seed(db, 120)
    msgs, has_more = await _fetch_history(PROJECT, ROOM, db, limit=50)
    assert has_more is True
    assert _ids(msgs) == [f"general-m{i:03d}" for i in range(70, 120)]


async def test_short_history_has_no_more(db):
    await _seed(db, 10)
    msgs, has_more = await _fetch_history(PROJECT, ROOM, db, limit=50)
    assert has_more is False
    assert len(msgs) == 10


async def test_exact_page_boundary_has_no_more(db):
    await _seed(db, 50)
    msgs, has_more = await _fetch_history(PROJECT, ROOM, db, limit=50)
    assert has_more is False
    assert len(msgs) == 50


async def test_before_id_returns_previous_page(db):
    await _seed(db, 120)
    msgs, has_more = await _fetch_history(PROJECT, ROOM, db, limit=50, before_id="general-m070")
    assert has_more is True
    assert _ids(msgs) == [f"general-m{i:03d}" for i in range(20, 70)]


async def test_walk_all_pages_no_gaps_with_same_second_ties(db):
    # 7 mensajes por segundo: los limites de pagina caen en medio de un mismo segundo.
    await _seed(db, 130, per_second=7)
    collected = []
    msgs, has_more = await _fetch_history(PROJECT, ROOM, db, limit=20)
    collected = _ids(msgs) + collected
    while has_more:
        msgs, has_more = await _fetch_history(PROJECT, ROOM, db, limit=20, before_id=collected[0])
        collected = _ids(msgs) + collected
    assert collected == [f"general-m{i:03d}" for i in range(130)]


async def test_unknown_or_foreign_room_cursor_returns_empty(db):
    await _seed(db, 5)
    await _seed(db, 5, room="other")
    assert await _fetch_history(PROJECT, ROOM, db, before_id="nope") == ([], False)
    assert await _fetch_history(PROJECT, ROOM, db, before_id="other-m002") == ([], False)


async def test_attachment_is_included(db):
    await _seed(db, 3)
    await db.execute("INSERT INTO attachments VALUES ('a1', 'general-m001', '/uploads/x.webp', 600, 400, 1234)")
    await db.commit()
    msgs, _ = await _fetch_history(PROJECT, ROOM, db, limit=50)
    with_att = [m for m in msgs if "attachment" in m]
    assert len(with_att) == 1
    assert with_att[0]["id"] == "general-m001"
    assert with_att[0]["attachment"]["url"] == "/uploads/x.webp"
