"""
Tests del script de datos de prueba (f20): scripts/seed_orders.py.

Siempre sobre una base temporal (migraciones aplicadas a un archivo en tmp_path). Nunca la base real: se apunta
`settings.DATABASE_URL` al archivo temporal antes de invocar `main`.
"""
import importlib.util
import json
from datetime import datetime, timezone
import sqlite3
from pathlib import Path
from typing import List, Optional

import aiosqlite
import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

import app.api.v1.orders as orders_module
from app.config import settings
from app.core.guards import get_scoped_project
from app.database import get_db

_BACKEND = Path(__file__).resolve().parent.parent
_MIGRATIONS = _BACKEND / "migrations"

_spec = importlib.util.spec_from_file_location("seed_orders", _BACKEND / "scripts" / "seed_orders.py")
seed_orders = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(seed_orders)

PROJECT = "p1"
SLUG = "demo"
API_KEY = "key-demo"


def _apply_migrations(path: Path) -> None:
    conn = sqlite3.connect(str(path))
    for sql_path in sorted(_MIGRATIONS.glob("*.sql")):
        sql = sql_path.read_text(encoding="utf-8")
        first = sql.lstrip("﻿").splitlines()[0].strip() if sql.strip() else ""
        if first.startswith("-- skip-if:") and conn.execute(first[len("-- skip-if:"):].strip()).fetchone():
            continue
        conn.executescript(sql)
    conn.commit()
    conn.close()


def _add_user(path: Path, user_id: str, username: str, role: str, project: str = PROJECT) -> None:
    conn = sqlite3.connect(str(path))
    conn.execute(
        "INSERT INTO users (id, project_id, email, username, password, role) VALUES (?, ?, ?, ?, 'x', ?)",
        (user_id, project, username + "@real.test", username, role),
    )
    conn.commit()
    conn.close()


def _rows(path: Path, sql: str, params: tuple = ()) -> List[sqlite3.Row]:
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    rows = conn.execute(sql, params).fetchall()
    conn.close()
    return rows


@pytest.fixture
def db_path(tmp_path, monkeypatch) -> Path:
    path = tmp_path / "seed_test.db"
    _apply_migrations(path)
    conn = sqlite3.connect(str(path))
    conn.execute("INSERT INTO projects (id, name, api_key, slug) VALUES (?, 'Demo', ?, ?)", (PROJECT, API_KEY, SLUG))
    conn.execute("INSERT INTO projects (id, name, api_key, slug) VALUES ('p2', 'Otro', 'key-otro', 'otro')")
    conn.commit()
    conn.close()
    monkeypatch.setattr(settings, "DATABASE_URL", str(path))
    return path


def _run(*args: str, yes: bool = True) -> int:
    # Las bases de prueba no son la de desarrollo por defecto: sembrar o limpiar exige --yes (salvo --list-projects)
    extra = ["--yes"] if yes and "--list-projects" not in args else []
    return seed_orders.main(list(args) + extra)


def _seeded(path: Path, project: str = PROJECT) -> List[sqlite3.Row]:
    return _rows(path, "SELECT * FROM orders WHERE project_id = ? ORDER BY title, id", (project,))


def test_seed_creates_60_orders_with_requested_distribution(db_path):
    assert _run("--project", SLUG) == 0
    rows = _seeded(db_path)
    assert len(rows) == 60
    counts = {}
    for row in rows:
        counts[row["status"]] = counts.get(row["status"], 0) + 1
        assert json.loads(row["details"])["_seed"] == "orders-v1"
    assert counts == {"pending": 12, "active": 10, "taken": 14, "completed": 10, "settled": 6, "cancelled": 8}
    assert {r["type"] for r in rows} <= set(seed_orders.TYPES)
    # Sin usuarios reales: completa con seed_*
    users = _rows(db_path, "SELECT username, role, is_active, email FROM users")
    assert {u["role"] for u in users} == {"client", "agent"}
    assert all(u["username"].startswith("seed_") and u["email"].endswith("@seed.invalid") for u in users)
    assert sum(1 for u in users if u["role"] == "client") == 4
    assert sum(1 for u in users if u["role"] == "agent") == 3


def test_coherence_with_state_machine_and_dates(db_path):
    _run("--project", API_KEY)  # tambien acepta api_key
    agents = {r["id"] for r in _rows(db_path, "SELECT id FROM users WHERE role = 'agent' AND project_id = ?", (PROJECT,))}
    for row in _seeded(db_path):
        if row["status"] == "pending":
            assert row["agent_id"] is None
        if row["status"] in ("taken", "completed", "settled"):
            assert row["agent_id"] in agents
        if row["agent_id"] is not None:
            assert row["agent_id"] in agents
        assert row["updated_at"] >= row["created_at"]
        assert row["client_id"] not in agents


def test_details_follow_frontend_convention(db_path):
    _run("--project", SLUG)
    details = [json.loads(r["details"]) for r in _seeded(db_path)]
    # La referencia ORD-XXXXXXXX la deriva el backend del id: el seed ya no la siembra
    assert not any("reference" in d for d in details)
    for d in details:
        if "items" in d:
            assert isinstance(d["items"], list) and d["items"]
            for item in d["items"]:
                assert set(item) == {"sku", "name", "quantity", "unit_amount"}
                assert isinstance(item["quantity"], int) and item["quantity"] >= 1 and item["unit_amount"] > 0
    assert any(set(d) == {"_seed"} for d in details)
    assert {d["currency"] for d in details if "currency" in d} == {"USD", "EUR"}
    assert all(9.90 <= d["amount"] <= 4890.00 for d in details if "amount" in d)
    assert {d["priority"] for d in details if "priority" in d} == {"low", "normal", "high", "urgent"}
    assert any(isinstance(d.get("express"), bool) for d in details)
    titles = [r["title"] for r in _seeded(db_path)]
    assert max(len(t) for t in titles) >= 75


def test_reset_is_reproducible(db_path):
    def snapshot():
        return sorted(
            (r["title"], r["payment_id"] or "", r["status"], r["type"]) for r in _seeded(db_path)
        )

    assert _run("--project", SLUG) == 0
    first = snapshot()
    assert _run("--project", SLUG, "--reset") == 0
    assert len(_seeded(db_path)) == 60
    assert snapshot() == first


def test_seed_twice_without_reset_aborts_and_changes_nothing(db_path):
    assert _run("--project", SLUG) == 0
    before = [tuple(r) for r in _rows(db_path, "SELECT * FROM orders ORDER BY id")]
    users_before = [tuple(r) for r in _rows(db_path, "SELECT id FROM users ORDER BY id")]
    assert _run("--project", SLUG) != 0
    assert [tuple(r) for r in _rows(db_path, "SELECT * FROM orders ORDER BY id")] == before
    assert [tuple(r) for r in _rows(db_path, "SELECT id FROM users ORDER BY id")] == users_before


def test_clean_removes_only_seeded_rows(db_path):
    _add_user(db_path, "rc1", "ana", "client")
    _add_user(db_path, "ra1", "luis", "agent")
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id) VALUES"
        " ('real1', ?, 'purchase', 'Orden real', '{\"reference\": \"X-1\"}', 'pending', 'rc1')",
        (PROJECT,),
    )
    conn.execute(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id) VALUES"
        " ('real2', ?, 'purchase', 'Sin detalles', NULL, 'pending', 'rc1')",
        (PROJECT,),
    )
    conn.commit()
    conn.close()

    assert _run("--project", SLUG) == 0
    assert len(_seeded(db_path)) == 62
    assert _run("--project", SLUG, "--clean") == 0

    remaining = _seeded(db_path)
    assert sorted(r["id"] for r in remaining) == ["real1", "real2"]
    users = {r["username"] for r in _rows(db_path, "SELECT username FROM users")}
    assert users == {"ana", "luis"}


def test_clean_does_not_touch_other_projects(db_path):
    _add_user(db_path, "o1", "otra_ana", "client", project="p2")
    assert _run("--project", SLUG) == 0
    assert _run("--project", "otro") == 0
    assert len(_seeded(db_path, "p2")) == 60
    assert _run("--project", SLUG, "--clean") == 0
    assert len(_seeded(db_path, PROJECT)) == 0
    assert len(_seeded(db_path, "p2")) == 60
    # Los ids de usuarios de p2 no se usan en p1 ni al revez
    p2_users = {r["id"] for r in _rows(db_path, "SELECT id FROM users WHERE project_id = 'p2'")}
    assert {r["client_id"] for r in _seeded(db_path, "p2")} - {None} <= p2_users


def test_reuses_real_users_and_completes_with_seed_users(db_path):
    for i in range(5):
        _add_user(db_path, "rc" + str(i), "cliente" + str(i), "client")
    _add_user(db_path, "ra1", "agente1", "agent")
    _add_user(db_path, "ra2", "agente2", "agent")
    assert _run("--project", SLUG) == 0

    users = _rows(db_path, "SELECT username, role FROM users")
    seed_users = [u for u in users if u["username"].startswith("seed_")]
    # 5 clientes reales alcanzan; faltaba 1 agente de 3
    assert [u["role"] for u in seed_users] == ["agent"]
    clients = {r["client_id"] for r in _seeded(db_path)} - {None}  # los invitados de la API no tienen cuenta
    assert clients <= {"rc" + str(i) for i in range(5)}
    agents = {r["agent_id"] for r in _seeded(db_path) if r["agent_id"]}
    assert {"ra1", "ra2"} <= agents or len(agents) >= 1


def test_banned_or_inactive_users_are_not_used(db_path):
    for i in range(4):
        _add_user(db_path, "rc" + str(i), "cliente" + str(i), "client")
    for i in range(3):
        _add_user(db_path, "ra" + str(i), "agente" + str(i), "agent")
    conn = sqlite3.connect(str(db_path))
    conn.execute("UPDATE users SET banned = 1 WHERE id = 'ra0'")
    conn.execute("UPDATE users SET is_active = 0 WHERE id = 'ra1'")
    conn.commit()
    conn.close()
    assert _run("--project", SLUG) == 0
    used = {r["agent_id"] for r in _seeded(db_path) if r["agent_id"]}
    assert "ra0" not in used and "ra1" not in used


def test_unknown_project_and_no_args_touch_nothing(db_path, capsys):
    assert _run("--project", "no-existe") != 0
    assert "no existe" in capsys.readouterr().out
    assert _run() == 0
    assert _rows(db_path, "SELECT COUNT(*) AS n FROM orders")[0]["n"] == 0
    assert _rows(db_path, "SELECT COUNT(*) AS n FROM users")[0]["n"] == 0


def test_list_projects_and_prints_db_path(db_path, capsys):
    assert _run("--list-projects") == 0
    out = capsys.readouterr().out
    assert str(db_path) in out
    assert SLUG in out and "otro" in out


def test_missing_database_does_not_create_a_file(tmp_path, monkeypatch, capsys):
    ghost = tmp_path / "nada.db"
    monkeypatch.setattr(settings, "DATABASE_URL", str(ghost))
    assert _run("--project", SLUG) != 0
    assert not ghost.exists()


def test_failure_rolls_back_everything(db_path, monkeypatch):
    def boom(*_args, **_kwargs):
        raise RuntimeError("fallo simulado")

    monkeypatch.setattr(seed_orders, "generate_orders", boom)
    assert _run("--project", SLUG) != 0
    assert _rows(db_path, "SELECT COUNT(*) AS n FROM orders")[0]["n"] == 0
    assert _rows(db_path, "SELECT COUNT(*) AS n FROM users")[0]["n"] == 0


@pytest.mark.asyncio
async def test_seeded_orders_are_readable_through_the_orders_endpoint(db_path):
    assert _run("--project", SLUG) == 0

    conn = await aiosqlite.connect(str(db_path))
    conn.row_factory = aiosqlite.Row

    async def override_scoped():
        return {"project": {"id": PROJECT, "name": "Demo"}, "user_id": "nadie", "role": "admin"}

    async def override_db():
        return conn

    api = FastAPI()
    api.include_router(orders_module.router, prefix="/orders")
    api.dependency_overrides[get_scoped_project] = override_scoped
    api.dependency_overrides[get_db] = override_db

    async with AsyncClient(transport=ASGITransport(app=api), base_url="http://test") as client:
        response = await client.get("/orders")
    await conn.close()

    assert response.status_code == 200
    orders = response.json()["orders"]
    assert len(orders) == 60
    stored = {r["id"]: r for r in _seeded(db_path)}
    for order in orders:
        assert order["details"] == json.loads(stored[order["id"]]["details"])
        assert order["details"]["_seed"] == "orders-v1"
        assert order["client_name"]
        if order["status"] in ("taken", "completed", "settled"):
            assert order["agent_name"]


# ---------------------------------------------------------------------------
# Contrato de b21 (ordenes de ingreso por API) y correcciones de revision S1 a S4
# ---------------------------------------------------------------------------

def test_a_subset_of_orders_follows_the_api_intake_contract(db_path):
    assert _run("--project", SLUG) == 0
    rows = _seeded(db_path)
    api = [r for r in rows if r["source"] == "api"]
    assert len(api) == 12 and len(rows) == 60
    assert len({r["payment_id"] for r in api}) == 12
    for row in api:
        details = json.loads(row["details"])
        assert row["client_id"] is None  # invitado
        assert row["payment_id"] and row["external_order_id"].startswith("SHOP-")
        assert row["customer_email"].endswith("@example.com") and row["customer_name"]
        assert details["_seed"] == "orders-v1" and "reference" not in details
        assert details["payment"] == {"id": row["payment_id"], "provider": details["payment"]["provider"], "status": "paid"}
        assert details["payment"]["provider"] in ("stripe", "paypal", "mercadopago")
        assert details["currency"] in ("USD", "EUR") and details["amount"] > 0
        total = sum(i["quantity"] * i["unit_amount"] for i in details["items"])
        assert abs(total - details["amount"]) < 0.05
    chat = [r for r in rows if r["source"] == "chat"]
    assert len(chat) == 48 and all(r["client_id"] and r["payment_id"] is None for r in chat)
    assert all(r["idempotency_key"].startswith("seed:orders-v1:") for r in rows)
    assert len({r["idempotency_key"] for r in rows}) == 60


def test_clean_keeps_a_real_chat_order_that_copies_the_seed_mark(db_path):
    _add_user(db_path, "rc1", "ana", "client")
    conn = sqlite3.connect(str(db_path))
    # Un cliente puede enviar este details por POST /orders: no lleva la marca de la columna idempotency_key
    conn.execute(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id) VALUES"
        " ('forged', ?, 'purchase', 'Orden real', '{\"_seed\": \"orders-v1\"}', 'pending', 'rc1')",
        (PROJECT,),
    )
    conn.commit()
    conn.close()
    # La orden ajena no bloquea la siembra
    assert _run("--project", SLUG) == 0
    assert len(_seeded(db_path)) == 61
    assert _run("--project", SLUG, "--clean") == 0
    assert [r["id"] for r in _seeded(db_path)] == ["forged"]
    assert _run("--project", SLUG, "--reset") == 0
    assert len(_seeded(db_path)) == 61 and "forged" in {r["id"] for r in _seeded(db_path)}


def test_legacy_seeded_orders_are_recognized_only_through_seed_users(db_path):
    assert _run("--project", SLUG) == 0
    conn = sqlite3.connect(str(db_path))
    conn.execute("UPDATE orders SET idempotency_key = NULL, source = 'chat', payment_id = NULL,"
        " client_id = (SELECT id FROM users WHERE role = 'client' LIMIT 1)")
    conn.commit()
    conn.close()
    assert _run("--project", SLUG, "--clean") == 0
    assert _seeded(db_path) == []


def test_clean_never_deletes_real_admins_even_with_a_seed_lookalike_name(db_path):
    assert _run("--project", SLUG) == 0
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "INSERT INTO users (id, project_id, email, username, password, role)"
        " VALUES ('boss', ?, 'seed_boss@seed.invalid', 'seed_boss', 'x', 'admin')",
        (PROJECT,),
    )
    conn.commit()
    conn.close()
    assert _run("--project", SLUG, "--clean") == 0
    assert [r["id"] for r in _rows(db_path, "SELECT id FROM users")] == ["boss"]


def test_non_default_database_requires_yes(db_path, capsys):
    assert _run("--project", SLUG, yes=False) == 2
    out = capsys.readouterr().out
    assert "NO es la de desarrollo" in out and "--yes" in out
    assert _rows(db_path, "SELECT COUNT(*) AS n FROM orders")[0]["n"] == 0
    assert _rows(db_path, "SELECT COUNT(*) AS n FROM users")[0]["n"] == 0
    assert _run("--project", SLUG) == 0
    assert _run("--project", SLUG, "--clean", yes=False) == 2
    assert len(_seeded(db_path)) == 60
    assert _run("--project", SLUG, "--reset", yes=False) == 2
    assert _run("--list-projects", yes=False) == 0


def test_default_database_does_not_need_yes(monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_URL", str(seed_orders.DEFAULT_DB_PATH))
    assert seed_orders._is_default_db(str(seed_orders.DEFAULT_DB_PATH)) is True
    assert seed_orders._is_default_db(str(seed_orders.DEFAULT_DB_PATH) + ".bak") is False


def _legacy_insert(path, order_id, project, client, details, source="chat", key=None):
    conn = sqlite3.connect(str(path))
    conn.execute(
        "INSERT INTO orders (id, project_id, type, title, details, status, client_id, source, idempotency_key)"
        " VALUES (?, ?, 'purchase', 'T', ?, 'pending', ?, ?, ?)",
        (order_id, project, json.dumps(details), client, source, key),
    )
    conn.commit()
    conn.close()


def test_clean_legacy_removes_old_style_seeded_orders_only(db_path, capsys):
    _add_user(db_path, "rc1", "ana", "client")
    _add_user(db_path, "rc2", "otra", "client", project="p2")
    mark = {"_seed": "orders-v1"}
    _legacy_insert(db_path, "old1", PROJECT, "rc1", dict(mark, reference="ORD-1007", amount=5))
    _legacy_insert(db_path, "old2", PROJECT, "rc1", dict(mark))  # orden minima del script viejo
    _legacy_insert(db_path, "other", "p2", "rc2", dict(mark, reference="ORD-1008"))  # otro proyecto
    _legacy_insert(db_path, "real", PROJECT, "rc1", {"reference": "ORD-1009"})  # sin marca
    _legacy_insert(db_path, "forged", PROJECT, "rc1", dict(mark, reference="MI-REF", note="x"))  # marca, otra referencia
    _legacy_insert(db_path, "newer", PROJECT, "rc1", dict(mark, reference="ORD-1010"), key="seed:orders-v1:001")
    _legacy_insert(db_path, "api", PROJECT, None, dict(mark, reference="ORD-1011"), source="api")

    # Sembrar con ordenes viejas presentes se rechaza y no cambia nada
    assert _run("--project", SLUG) == 1
    assert len(_seeded(db_path)) == 6
    capsys.readouterr()

    assert _run("--project", SLUG, "--clean-legacy") == 0
    assert "a borrar: 2" in capsys.readouterr().out
    assert sorted(r["id"] for r in _seeded(db_path)) == ["api", "forged", "newer", "real"]
    assert [r["id"] for r in _seeded(db_path, "p2")] == ["other"]
    assert _run("--project", SLUG, "--clean-legacy", yes=False) == 2  # base no de desarrollo: exige --yes


def test_reset_with_clean_legacy_leaves_the_database_ready(db_path):
    _add_user(db_path, "rc1", "ana", "client")
    _legacy_insert(db_path, "old1", PROJECT, "rc1", {"_seed": "orders-v1", "reference": "ORD-1001"})
    assert _run("--project", SLUG, "--reset", "--clean-legacy") == 0
    ids = {r["id"] for r in _seeded(db_path)}
    assert "old1" not in ids and len(ids) == 60


def test_seed_fills_execution_fields_with_variety_and_is_reproducible(db_path):
    assert _run("--project", SLUG) == 0
    rows = _seeded(db_path)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    estimated = [r["estimated_at"] for r in rows if r["estimated_at"]]
    assert len(estimated) >= 10
    assert any(e < now for e in estimated) and any(e > now for e in estimated)  # vencidas y futuras
    states = {r["payment_state"] for r in rows}
    assert {"paid", "held", "voided"} <= states and None in states and len(states - {None}) >= 5
    assert states - {None} <= {"paid", "partial", "voided", "underpaid", "overpaid", "held"}
    extras = [json.loads(r["extra_details"]) for r in rows if r["extra_details"]]
    assert len(extras) >= 10
    for items in extras:
        assert 1 <= len(items) <= 4 and all(set(i) == {"label", "value"} and 1 <= len(i["label"]) <= 60 for i in items)
    first = sorted((r["title"], str(r["payment_state"]), str(r["extra_details"])) for r in rows)
    assert _run("--project", SLUG, "--reset") == 0
    second = sorted((r["title"], str(r["payment_state"]), str(r["extra_details"])) for r in _seeded(db_path))
    assert first == second  # idempotente: el reset vuelve al mismo estado
    assert len(_seeded(db_path)) == 60


def test_seed_creates_consistent_payments_and_wallet_entries_and_clean_removes_them(db_path):
    assert _run("--project", SLUG) == 0
    orders = {r["id"]: r for r in _seeded(db_path)}
    statuses = {r["status"] for r in orders.values()}
    assert "settled" in statuses
    payments = _rows(db_path, "SELECT * FROM order_payments WHERE project_id = ? ORDER BY rowid", (PROJECT,))
    entries = _rows(db_path, "SELECT * FROM wallet_entries WHERE project_id = ? ORDER BY rowid", (PROJECT,))
    assert payments and entries
    assert {p["order_id"] for p in payments} <= set(orders)
    assert {e["order_id"] for e in entries} <= set(orders)
    # settled siempre paid y con agente; las completed no quedan en paid
    for row in orders.values():
        if row["status"] == "settled":
            assert row["payment_state"] == "paid" and row["agent_id"]
        if row["status"] == "completed":
            assert row["payment_state"] != "paid"
        if row["payment_state"] in ("paid", "partial", "underpaid", "overpaid"):
            assert row["agent_id"] and row["status"] != "cancelled"
    # el saldo de cada orden con pagos vigentes = activos del agente y pasivos del cliente por el mismo monto
    by_order = {}
    for e in entries:
        by_order.setdefault(e["order_id"], []).append(e)
    for order_id, rows in by_order.items():
        assets = sum(e["amount"] for e in rows if e["kind"] == "asset")
        liabilities = sum(e["amount"] for e in rows if e["kind"] == "liability")
        order = orders[order_id]
        agent_rows = [e for e in rows if e["user_id"] == order["agent_id"]]
        assert agent_rows
        if order["client_id"] is None:
            assert all(e["user_id"] == order["agent_id"] for e in rows)  # invitado: solo el agente
        if order["payment_state"] == "voided":
            assert assets == liabilities  # todo revertido: neto cero
        for e in rows:
            assert e["amount"] > 0 and e["currency"] and e["source"] == "order"
            assert e["concept"] in ("ORDER_PAYMENT", "ORDER_REVERSAL")
    # cada contra-movimiento apunta a uno real, opuesto y una sola vez
    reversals = [e for e in entries if e["reversal_of"]]
    ids = {e["id"]: e for e in entries}
    assert len({e["reversal_of"] for e in reversals}) == len(reversals)
    for rev in reversals:
        original = ids[rev["reversal_of"]]
        assert original["kind"] != rev["kind"] and original["amount"] == rev["amount"] and original["user_id"] == rev["user_id"]
    assert _run("--project", SLUG, "--clean") == 0
    assert _rows(db_path, "SELECT * FROM order_payments") == []
    assert _rows(db_path, "SELECT * FROM wallet_entries") == []


def test_clean_keeps_wallet_rows_that_are_not_from_the_seed(db_path):
    _add_user(db_path, "real_agent", "real_agent", "agent")
    assert _run("--project", SLUG) == 0
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "INSERT INTO wallet_entries (id, project_id, user_id, kind, amount, currency, concept, source, created_by, created_at)"
        " VALUES ('manual1', ?, 'real_agent', 'asset', 500, 'USD', 'Bono', 'admin', 'real_admin', '2026-01-01T00:00:00Z')",
        (PROJECT,),
    )
    conn.commit()
    conn.close()
    assert _run("--project", SLUG, "--clean") == 0
    left = _rows(db_path, "SELECT id FROM wallet_entries")
    assert [r["id"] for r in left] == ["manual1"]


def test_reset_reproduces_the_same_payments(db_path):
    assert _run("--project", SLUG) == 0

    def shape():
        return sorted(
            (r["state"], r["amount"], r["currency"]) for r in _rows(db_path, "SELECT state, amount, currency FROM order_payments")
        )

    first = shape()
    assert _run("--project", SLUG, "--reset") == 0
    assert shape() == first
