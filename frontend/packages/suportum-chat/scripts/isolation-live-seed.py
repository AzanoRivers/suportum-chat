#!/usr/bin/env python
"""
Siembra DETERMINISTA para la verificacion de aislamiento con sesion iniciada (feature 19, spec seccion 11).

Se ejecuta SOLO contra una base de datos temporal (nunca contra backend/data). Lo lanza `isolation-run.mjs --live` con el Python
del venv del backend y variables de entorno explicitas:

  ISO_BACKEND_ROOT   carpeta backend/ (se agrega a sys.path: se puede ejecutar con cwd en una carpeta temporal sin .env)
  ISO_SEED_ROOT      carpeta temporal raiz. DATABASE_URL y UPLOAD_DIR TIENEN que resolver dentro de ella o el script aborta.
  DATABASE_URL, UPLOAD_DIR, SECRET_KEY, AWS_SES_* en blanco (el servicio de correo queda desactivado)
  ISO_PW_ADMIN, ISO_PW_AGENT, ISO_PW_CLIENT, ISO_PW_OTHER   contrasenas de prueba generadas por el runner

Pasos: aplica las migraciones reales (`app.database.run_migrations`), borra el proyecto de siembra si existe (cascada) y lo
vuelve a crear con ids y marcas de tiempo fijas (uuid5, sin aleatoriedad). Misma orden = mismos datos (idempotente). Los hashes
de contrasena usan `app.core.auth.hash_password` (bcrypt, sal aleatoria: no se ve en ninguna pantalla). Sin envio de correo.

Salida: una linea JSON con project_id, api_key, usuarios (nombre y correo, sin contrasenas), la ultima marca de tiempo de la
siembra y recuentos. Uso: python isolation-live-seed.py
"""
import asyncio
import json
import os
import sqlite3
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple

BACKEND_ROOT = os.environ.get("ISO_BACKEND_ROOT", "")
SEED_ROOT = os.environ.get("ISO_SEED_ROOT", "")


def fail(msg: str) -> int:
    sys.stderr.write("SEED ERROR: " + msg + "\n")
    return 2


def inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


NS = uuid.UUID("5a1d0f00-0000-4000-8000-0000150f19aa")
API_KEY = "sproj_" + "150f19" + "0" * 26  # 32 caracteres hex tras el prefijo
PROJECT_NAME = "Isolation Test"
SLUG = "isolation-test"
DOMAIN = "127.0.0.1"


def uid(name: str) -> str:
    return str(uuid.uuid5(NS, name))


def iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def utc(y: int, mo: int, d: int, h: int = 0, mi: int = 0, s: int = 0) -> datetime:
    return datetime(y, mo, d, h, mi, s, tzinfo=timezone.utc)


_seq = 0


def mid(ts: datetime) -> str:
    """Id estilo UUID v7 DETERMINISTA (ms + contador): ordena igual que el historial real (created_at, id)."""
    global _seq
    _seq += 1
    ms = int(ts.timestamp() * 1000)
    value = ((ms & ((1 << 48) - 1)) << 80) | (0x7 << 76) | ((_seq & 0xFFF) << 64) | (0b10 << 62) | _seq
    return str(uuid.UUID(int=value))


LONG_TEXT = (
    "Long message to check wrapping and line breaks inside the bubble: the widget must render this paragraph exactly the same "
    "on every host page, with the same font, the same line height and the same width. Lorem ipsum dolor sit amet, consectetur "
    "adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud "
    "exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat."
)

POOL: List[str] = [
    "Hi team, is anyone available?",
    "Yes, tell me more.",
    "ok",
    "Thanks a lot! 🎉🚀",
    "I just pushed the fix, can you confirm? ✅",
    LONG_TEXT,
    "Working on it right now 🔧",
    "See https://example.com/docs/getting-started for the guide",
    "Perfect 👍👍👍",
    "Can we move this to a direct chat? 💬",
    "Sure. Give me five minutes.",
    "Ciao, buenos dias a todos. Gracias por la ayuda. 😀",
    "👋",
    "The invoice is attached to the ticket, please review it when you can and tell me if anything looks wrong.",
    "Done.",
    "Esto es un mensaje mas largo para probar el ajuste de linea dentro de la burbuja con acentos: canción, año, corazón.",
]

TICKET_TITLES: List[str] = [
    "Cannot log in to my account",
    "Invoice shows the wrong amount",
    "App crashes when I upload a photo",
    "Question about my subscription plan",
    "A very long ticket title that should be truncated by the card because it does not fit in a single line of the grid",
    "Password reset email never arrives",
    "Refund request for duplicated charge",
    "Feature request: dark mode for the dashboard",
    "Shipping address change",
    "Two factor code is rejected",
    "Order stuck in processing",
    "Export to CSV is missing columns",
    "Typo on the pricing page",
    "Notification sound too loud",
    "Cannot download the receipt",
    "Account locked after three attempts",
    "How do I invite a teammate?",
    "Webhook returns 500",
    "Slow loading on mobile",
    "Wrong language in the emails",
    "Delete my data",
    "Coupon code not applied",
    "Profile picture does not update",
    "Chat widget overlaps the cookie banner",
    "Billing contact needs to change",
    "Timezone is off by one hour",
    "Thank you, great support",
]

TICKET_STATUSES: List[str] = ["pending", "open", "processing", "priority", "error", "refund", "resolved", "closed"]
SETTABLE = {"processing", "priority", "error", "refund", "resolved", "closed"}

DIRECT_CLOSED = "direct_closed"


def build(db: sqlite3.Connection, pw: Dict[str, str], upload_dir: Path) -> Dict[str, object]:
    from app.core.auth import hash_password

    cur = db.cursor()
    # Idempotente: se parte siempre de cero (cascada: usuarios, mensajes, tickets, pedidos, chats directos).
    cur.execute("DELETE FROM projects WHERE api_key = ?", (API_KEY,))

    project_id = uid("project")
    cur.execute(
        "INSERT INTO projects (id, name, api_key, slug, settings, plan, is_active, created_at, updated_at, domain) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (project_id, PROJECT_NAME, API_KEY, SLUG, json.dumps({"language": "en"}), "free", 1, "2026-11-01T08:00:00Z", "2026-11-01T08:00:00Z", DOMAIN),
    )

    hashes = {k: hash_password(v) for k, v in pw.items()}

    # ---------------------------------------------------------------- usuarios
    users: Dict[str, Dict[str, object]] = {}

    def add_user(key: str, username: str, role: str, pwkey: str, active: int = 1, created: Optional[datetime] = None,
                 banned: int = 0, banned_until: Optional[str] = None, banned_by: Optional[str] = None) -> None:
        user_id = uid("user:" + key)
        created_at = iso(created or utc(2026, 11, 1, 8, 0, 0))
        banned_at = created_at if banned else None
        cur.execute(
            "INSERT INTO users (id, project_id, email, username, password, role, is_active, created_at, updated_at, banned, banned_until, banned_at, banned_by) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (user_id, project_id, username + "@example.com", username, hashes[pwkey], role, active, created_at, created_at,
             banned, banned_until, banned_at, banned_by),
        )
        users[key] = {"id": user_id, "username": username, "role": role, "email": username + "@example.com"}

    add_user("admin", "iso-admin", "admin", "admin", created=utc(2026, 11, 1, 8, 0, 0))
    add_user("agent", "iso-agent", "agent", "agent", created=utc(2026, 11, 1, 8, 5, 0))
    add_user("agent2", "iso-agent2", "agent", "other", created=utc(2026, 11, 1, 8, 6, 0))
    add_user("client", "iso-client", "client", "client", created=utc(2026, 11, 1, 8, 10, 0))
    add_user("inactive", "iso-inactive", "client", "other", active=0, created=utc(2026, 11, 2, 9, 0, 0))
    add_user("banned", "iso-banned", "client", "other", created=utc(2026, 11, 2, 9, 5, 0), banned=1, banned_by=uid("user:admin"))
    add_user("tempbanned", "iso-tempbanned", "client", "other", created=utc(2026, 11, 2, 9, 10, 0), banned=1,
             banned_until="2030-01-01T00:00:00Z", banned_by=uid("user:admin"))
    for n in range(1, 27):
        role = "agent" if n % 9 == 0 else "client"
        add_user("m%02d" % n, "member-%02d" % n, role, "other", created=utc(2026, 11, 3, 9, n, 0))

    cur.execute(
        "INSERT INTO user_bans_log (id, project_id, user_id, email, username, action, until, actor_id, actor_username, source, created_at, reason) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (uid("banlog:1"), project_id, users["banned"]["id"], users["banned"]["email"], "iso-banned", "ban", None,
         users["admin"]["id"], "iso-admin", "users_screen", "2026-11-02T10:00:00Z", "Spam in the general chat"),
    )

    # ------------------------------------------------------ mensajes: ayudantes
    def add_msg(room: str, sender: str, content: str, ts: datetime, ctype: str = "text") -> str:
        message_id = mid(ts)
        cur.execute(
            "INSERT INTO messages (id, project_id, room_id, sender_id, content, content_type, created_at) VALUES (?,?,?,?,?,?,?)",
            (message_id, project_id, room, users[sender]["id"], content, ctype, iso(ts)),
        )
        return message_id

    # Imagen de prueba (pequena, determinista): un degradado WebP. Sin ella el visor no se podria medir.
    image_rel = "%s/chat/general/2026/11/%s.webp" % (project_id, uid("image:1"))
    image_path = upload_dir / image_rel
    image_path.parent.mkdir(parents=True, exist_ok=True)
    from PIL import Image

    w, h = 240, 160
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        for x in range(w):
            px[x, y] = ((x * 255) // (w - 1), (y * 255) // (h - 1), ((x + y) * 255) // (w + h - 2))
    img.save(str(image_path), "WEBP", quality=85)
    image_size = image_path.stat().st_size
    image_url = "/uploads/" + image_rel

    def add_image(room: str, sender: str, caption: str, ts: datetime, n: int) -> str:
        message_id = add_msg(room, sender, caption, ts, "image")
        cur.execute(
            "INSERT INTO attachments (id, project_id, message_id, room_id, filename, original_name, size_bytes, width, height, url, created_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (uid("attachment:%d" % n), project_id, message_id, room, image_rel.split("/")[-1], "test-image.webp", image_size, w, h,
             image_url, iso(ts)),
        )
        return message_id

    # ----------------------------------------------------------- chat General
    days = [(2026, 11, 16), (2026, 11, 17), (2026, 11, 18), (2026, 11, 19), (2026, 11, 20)]
    senders = ["admin", "agent", "client", "m01", "m02", "agent", "client", "admin"]
    general_count = 0
    last_ts = utc(2026, 11, 1)
    n = 0
    for di, (y, mo, d) in enumerate(days):
        per_day = 14 if di < 4 else 16
        t = utc(y, mo, d, 8, 3 + di, 11)
        for k in range(per_day):
            # Rachas: dos o tres mensajes seguidos del mismo remitente (agrupacion de burbujas).
            sender = senders[((k // 2) + di) % len(senders)]
            text = POOL[(n * 5 + di) % len(POOL)]
            t = t + timedelta(minutes=7 + (k * 3) % 11, seconds=(k * 13) % 41)
            if di == 3 and k == 6:
                add_image("general", "agent", "Screenshot of the error", t, 1)
            elif di == 4 and k == 3:
                add_image("general", "client", "", t, 2)
            else:
                add_msg("general", sender, text, t)
            general_count += 1
            n += 1
            last_ts = max(last_ts, t)
    # Cierre del dia de hoy: mensajes cortos y con emojis de los tres roles, al final.
    t = last_ts
    for sender, text in (("admin", "Welcome everyone 👋"), ("agent", "Hello! How can I help today?"), ("client", "Short question: where is my order? 📦")):
        t = t + timedelta(minutes=2)
        add_msg("general", sender, text, t)
        general_count += 1
    last_ts = t

    # ----------------------------------------------------------------- tickets
    ticket_ids: List[str] = []
    client_tickets = {1, 2, 6, 7, 8, 14, 15}
    agent_by_slot = [None, None, "agent", "agent2", "agent", "agent2", "agent", "agent"]
    for i in range(1, 46):
        status = TICKET_STATUSES[(i - 1) % 8]
        tid = uid("ticket:%d" % i)
        ticket_ids.append(tid)
        client_key = "client" if i in client_tickets else "m%02d" % (((i * 3) % 26) + 1)
        # Un agente es "member-09" (rol agent): no puede ser dueno de un ticket de cliente en la siembra.
        if client_key in ("m09", "m18"):
            client_key = "m10"
        staff_key = agent_by_slot[(i - 1) % 8]
        agent_id = users[staff_key]["id"] if staff_key else None
        created = utc(2026, 11, 1, 8, 0, 0) + timedelta(hours=7 * i)
        room = "ticket:" + tid
        first = add_msg(room, client_key, TICKET_TITLES[(i - 1) % len(TICKET_TITLES)] + ". " + POOL[(i * 3) % len(POOL)], created)
        del first
        replied: Optional[datetime] = None
        last = created
        if status != "pending":
            replied = created + timedelta(minutes=20)
            add_msg(room, staff_key or "admin", POOL[(i * 7 + 1) % len(POOL)], replied)
            last = replied
            if i % 3 == 0:
                last = last + timedelta(minutes=35)
                add_msg(room, client_key, POOL[(i * 5 + 2) % len(POOL)], last)
        if status in SETTABLE:
            last = last + timedelta(hours=1)
            add_msg(room, staff_key or "admin", status, last, "system")
        cur.execute(
            "INSERT INTO tickets (id, project_id, title, description, status, priority, client_id, agent_id, created_at, updated_at, staff_replied_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (tid, project_id, TICKET_TITLES[(i - 1) % len(TICKET_TITLES)], None, status, "normal", users[client_key]["id"], agent_id,
             iso(created), iso(last), iso(replied) if replied else None),
        )

    # ----------------------------------------------------------------- pedidos
    order_statuses = ["pending", "pending", "active", "active", "taken", "taken", "completed", "completed", "cancelled", "pending", "active", "taken"]
    order_types = ["purchase", "service", "repair", "delivery", "custom"]
    for i in range(1, 13):
        status = order_statuses[i - 1]
        client_key = "client" if i % 3 == 1 else "m%02d" % i
        if client_key in ("m09",):
            client_key = "m11"
        staff_key = None if status == "pending" else ("agent" if i % 2 == 0 else "admin")
        created = utc(2026, 11, 10, 9, 0, 0) + timedelta(hours=5 * i)
        details = json.dumps({"item": "Order item %d" % i, "quantity": (i % 4) + 1, "notes": "Deterministic seed data"})
        cur.execute(
            "INSERT INTO orders (id, project_id, type, title, details, status, client_id, agent_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (uid("order:%d" % i), project_id, order_types[(i - 1) % len(order_types)], "Seed order number %d: %s" % (i, TICKET_TITLES[(i + 3) % len(TICKET_TITLES)]),
             details, status, users[client_key]["id"], users[staff_key]["id"] if staff_key else None, iso(created), iso(created + timedelta(hours=2))),
        )

    # ---------------------------------------------------------- chats directos
    direct_count = 0

    def add_direct(a_key: str, b_key: str, opener: str, status: str, texts: List[Tuple[str, str]], base: datetime,
                   unread: Dict[str, int], hidden: Optional[str] = None, image_last: bool = False) -> None:
        nonlocal direct_count, last_ts
        a_id, b_id = users[a_key]["id"], users[b_key]["id"]
        lo_key, hi_key = (a_key, b_key) if str(a_id) < str(b_id) else (b_key, a_key)
        lo, hi = users[lo_key]["id"], users[hi_key]["id"]
        room = "direct:%s:%s" % (lo, hi)
        chat_id = uid("direct:%s:%s" % (a_key, b_key))
        t = base
        last_msg: Optional[Tuple[str, str, str, str]] = None
        for sender_key, text in texts:
            t = t + timedelta(minutes=4, seconds=17)
            add_msg(room, sender_key, text, t)
            last_msg = (iso(t), users[sender_key]["id"], text[:80], "text")
        if image_last:
            t = t + timedelta(minutes=3)
            add_image(room, opener, "", t, 10 + direct_count)
            last_msg = (iso(t), users[opener]["id"], "", "image")
        closed_at = None
        closed_by = None
        if status == "closed":
            t = t + timedelta(minutes=5)
            closed_at = iso(t)
            closed_by = users["admin"]["id"]
            add_msg(room, "admin", DIRECT_CLOSED, t, "system")
        preview = last_msg[2] if last_msg and last_msg[3] != "image" else None
        cur.execute(
            "INSERT INTO direct_chats (id, project_id, user_a, user_b, room_id, opened_by, status, closed_by, closed_at, created_at, "
            "last_message_at, last_message_sender_id, last_message_preview, last_message_type) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (chat_id, project_id, lo, hi, room, users[opener]["id"], status, closed_by, closed_at, iso(base),
             last_msg[0] if last_msg else None, last_msg[1] if last_msg else None, preview, last_msg[3] if last_msg else None),
        )
        for key in (lo_key, hi_key):
            cur.execute(
                "INSERT INTO direct_chat_members (chat_id, user_id, hidden_at, last_read_at, unread_count) VALUES (?,?,?,?,?)",
                (chat_id, users[key]["id"], iso(t) if hidden == key else None, None, unread.get(key, 0)),
            )
        direct_count += 1
        last_ts = max(last_ts, t)

    d0 = utc(2026, 11, 18, 9, 0, 0)
    add_direct("admin", "agent", "admin", "open", [("admin", "Please keep an eye on the priority queue."), ("agent", "Will do. 👍"), ("admin", LONG_TEXT)], d0, {"admin": 2})
    add_direct("admin", "client", "admin", "open", [("admin", "Hi, how is everything going?"), ("client", "All good, thanks! 🙂")], d0 + timedelta(hours=1), {"client": 1})
    add_direct("agent", "client", "agent", "open", [("agent", "Your refund was processed."), ("client", "Great, thank you."), ("agent", "Anytime.")], d0 + timedelta(hours=2), {"agent": 3, "client": 2})
    add_direct("admin", "m01", "admin", "closed", [("admin", "Closing this conversation."), ("m01", "Understood.")], d0 + timedelta(hours=3), {})
    add_direct("admin", "inactive", "admin", "open", [("admin", "Your account is under review.")], d0 + timedelta(hours=4), {"admin": 1})
    add_direct("admin", "banned", "admin", "open", [("admin", "You were blocked for spam.")], d0 + timedelta(hours=5), {})
    add_direct("admin", "m02", "admin", "open", [("admin", "Hidden conversation.")], d0 + timedelta(hours=6), {}, hidden="admin")
    add_direct("agent", "agent2", "agent", "open", [("agent", "Can you take my tickets tomorrow?"), ("agent2", "Yes.")], d0 + timedelta(hours=7), {})
    add_direct("agent2", "client", "agent2", "closed", [("agent2", "Resolved. Closing."), ("client", "Thanks.")], d0 + timedelta(hours=8), {})
    for j in range(3, 11):
        add_direct("admin", "m%02d" % j, "admin", "open", [("admin", POOL[(j * 3) % len(POOL)]), ("m%02d" % j, POOL[(j * 5) % len(POOL)])],
                   d0 + timedelta(hours=9 + j), {"admin": j % 3}, image_last=(j == 5))

    db.commit()

    def count(sql: str) -> int:
        return int(cur.execute(sql, (project_id,)).fetchone()[0])

    return {
        "project_id": project_id,
        "api_key": API_KEY,
        "users": {k: {"username": v["username"], "email": v["email"], "role": v["role"], "id": v["id"]} for k, v in users.items() if k in ("admin", "agent", "agent2", "client", "inactive", "banned", "tempbanned")},
        "last_ts": iso(last_ts),
        "counts": {
            "users": count("SELECT COUNT(*) FROM users WHERE project_id = ?"),
            "messages": count("SELECT COUNT(*) FROM messages WHERE project_id = ?"),
            "general": general_count,
            "tickets": count("SELECT COUNT(*) FROM tickets WHERE project_id = ?"),
            "orders": count("SELECT COUNT(*) FROM orders WHERE project_id = ?"),
            "direct_chats": count("SELECT COUNT(*) FROM direct_chats WHERE project_id = ?"),
        },
    }


def main() -> int:
    if not BACKEND_ROOT or not SEED_ROOT:
        return fail("faltan ISO_BACKEND_ROOT o ISO_SEED_ROOT")
    sys.path.insert(0, BACKEND_ROOT)
    from app.config import settings  # noqa: E402

    db_path = Path(settings.DATABASE_URL)
    upload_dir = Path(settings.UPLOAD_DIR)
    seed_root = Path(SEED_ROOT)
    backend_data = Path(BACKEND_ROOT) / "data"
    backend_uploads = Path(BACKEND_ROOT) / "uploads"
    if not (inside(db_path, seed_root) and inside(upload_dir, seed_root)):
        return fail("DATABASE_URL o UPLOAD_DIR no resuelven dentro de la carpeta temporal: se aborta sin tocar nada")
    if inside(db_path, backend_data) or inside(upload_dir, backend_uploads):
        return fail("la ruta apunta a los datos reales del backend: se aborta")
    if settings.AWS_SES_ACCESS_KEY_ID or settings.AWS_SES_SECRET_ACCESS_KEY or settings.AWS_SES_FROM_EMAIL:
        return fail("SES no esta desactivado: se aborta")
    pw = {}
    for key in ("admin", "agent", "client", "other"):
        value = os.environ.get("ISO_PW_" + key.upper(), "")
        if len(value) < 12:
            return fail("falta ISO_PW_" + key.upper())
        pw[key] = value

    db_path.parent.mkdir(parents=True, exist_ok=True)
    upload_dir.mkdir(parents=True, exist_ok=True)

    from app.database import run_migrations, close_db  # noqa: E402

    async def migrate() -> None:
        await run_migrations()
        await close_db()

    asyncio.run(migrate())

    db = sqlite3.connect(str(db_path))
    try:
        db.execute("PRAGMA foreign_keys=ON")
        summary = build(db, pw, upload_dir)
        db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        db.commit()
    finally:
        db.close()
    sys.stdout.write(json.dumps(summary) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
