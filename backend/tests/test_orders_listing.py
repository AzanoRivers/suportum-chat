"""
Listado de ordenes con filtros, busqueda, orden y paginacion en el servidor (b22 seccion 2): GET /api/v1/orders.
"""
import json
from typing import Dict, List, Optional

import pytest

import app.api.v1.orders as orders_module
from app.database import fold_text, get_db
from intake_world import bearer, world  # noqa: F401  (fixture)

LIST = "/api/v1/orders"


async def _mk(world, oid: str, project: str = "proj-a", title: str = "Orden", type_: str = "purchase", status: str = "pending",
              client: Optional[str] = None, agent: Optional[str] = None, source: str = "chat", details=None,
              created: str = "2026-01-01T00:00:00Z", updated: Optional[str] = None, **cols) -> None:
    raw: Optional[str] = details if isinstance(details, str) or details is None else json.dumps(details)
    fields: Dict[str, object] = dict(
        id=oid, project_id=project, type=type_, title=title, details=raw, status=status, client_id=client, agent_id=agent,
        source=source, created_at=created, updated_at=updated or created,
    )
    fields.update(cols)
    names = ", ".join(fields)
    await world.exec(
        "INSERT INTO orders (%s) VALUES (%s)" % (names, ", ".join("?" for _ in fields)), tuple(fields.values())
    )


async def _get(world, user: str = "agent_a", **params):
    return await world.ac.get(LIST, params=params, headers=bearer(world.users[user]))


async def _ids(world, user: str = "agent_a", **params) -> List[str]:
    resp = await _get(world, user, **params)
    assert resp.status_code == 200, (params, resp.text)
    return [o["id"] for o in resp.json()["orders"]]


@pytest.fixture
async def data(world):
    """Proyecto A con ordenes variadas y una orden en B que nunca debe aparecer."""
    await _mk(world, "o01", title="Cafe con leche", type_="purchase", status="pending", client="client_ana", source="chat",
              details={"amount": 30, "priority": "low"}, created="2026-01-01T10:00:00Z", updated="2026-01-05T10:00:00Z")
    await _mk(world, "o02", title="CAFÉ Ñandú", type_="consulting", status="active", client="client_ana", agent="agent_a",
              details={"amount": 10.5, "priority": "urgent"}, created="2026-01-02T10:00:00Z", updated="2026-01-02T10:00:00Z")
    await _mk(world, "o03", title="Descuento 100%", type_="custom", status="taken", client="client_otro", agent="agent_a",
              details={"priority": "high"}, created="2026-01-03T10:00:00Z", updated="2026-01-04T10:00:00Z")
    await _mk(world, "o04", title="Guion_bajo", type_="purchase", status="completed", client=None, source="api",
              payment_id="pi_ABC123", external_order_id="SHOP-9", customer_email="ana@correo.com", customer_name="Ana Pérez",
              details={"amount": 99, "priority": "normal"}, created="2026-01-04T10:00:00Z", updated="2026-01-06T10:00:00Z")
    await _mk(world, "o05", title="Sin detalles", type_="custom", status="cancelled", client="client_otro",
              details=None, created="2026-01-05T10:00:00Z", updated="2026-01-05T10:00:00Z")
    await _mk(world, "o06", title="Monto texto", type_="purchase", status="pending", client=None, source="api",
              payment_id="pi_ZZZ", customer_email="otro@correo.com",
              details={"amount": "abc"}, created="2026-01-06T10:00:00Z", updated="2026-01-06T10:00:00Z")
    await _mk(world, "o07", title="Cafe", type_="Consulting", status="pending", client="client_ana",
              details="esto no es json", created="2026-01-07T10:00:00Z", updated="2026-01-07T10:00:00Z")
    await _mk(world, "b01", project="proj-b", title="Cafe de B", type_="secret_b", status="pending", client="client_b",
              customer_email="otro@correo.com", payment_id="pi_ABC123", details={"amount": 1, "priority": "urgent"})


# ---------------------------------------------------------------------------
# Forma de la respuesta y compatibilidad
# ---------------------------------------------------------------------------

async def test_response_shape_and_compatibility_without_parameters(world, data):
    resp = await _get(world)
    assert resp.status_code == 200
    body = resp.json()
    assert set(body) == {"orders", "total", "limit", "offset", "counts", "types"}
    assert body["total"] == 7 and body["limit"] == 500 and body["offset"] == 0
    assert body["counts"] == {"pending": 3, "active": 1, "taken": 1, "completed": 1, "settled": 0, "cancelled": 1}
    assert body["types"] == ["Consulting", "consulting", "custom", "purchase"]
    assert len(body["orders"]) == 7 and "b01" not in [o["id"] for o in body["orders"]]
    assert body["orders"][0]["id"] == "o07"  # defecto: activity desc


async def test_empty_project_has_zeroed_counts(world):
    body = (await _get(world)).json()
    assert body["orders"] == [] and body["total"] == 0 and body["types"] == []
    assert body["counts"] == {"pending": 0, "active": 0, "taken": 0, "completed": 0, "settled": 0, "cancelled": 0}


# ---------------------------------------------------------------------------
# Cada filtro por separado
# ---------------------------------------------------------------------------

async def test_filter_by_status_csv(world, data):
    assert set(await _ids(world, status="active")) == {"o02"}
    assert set(await _ids(world, status="pending,completed")) == {"o01", "o04", "o06", "o07"}
    # Valores invalidos se ignoran (compatibilidad de b03)
    assert len(await _ids(world, status="nope")) == 7


async def test_filter_by_type_csv_and_limit_of_values(world, data):
    assert set(await _ids(world, type="custom")) == {"o03", "o05"}
    assert set(await _ids(world, type="custom, consulting")) == {"o02", "o03", "o05"}
    assert (await _get(world, type=",".join("t%d" % i for i in range(21)))).status_code == 400
    assert len(await _ids(world, type=",".join("t%d" % i for i in range(20)))) == 0
    assert (await _get(world, type="x" * 101)).status_code == 400


async def test_filter_by_priority_absent_counts_as_normal(world, data):
    assert set(await _ids(world, priority="low")) == {"o01"}
    assert set(await _ids(world, priority="urgent")) == {"o02"}
    assert set(await _ids(world, priority="high")) == {"o03"}
    # normal explicito (o04) + sin priority (o05 sin details, o06 monto texto) + details que no es JSON (o07)
    assert set(await _ids(world, priority="normal")) == {"o04", "o05", "o06", "o07"}
    assert (await _get(world, priority="critical")).status_code == 400


async def test_filter_by_assignment_and_source_for_staff(world, data):
    assert set(await _ids(world, assignment="mine")) == {"o02", "o03"}
    assert set(await _ids(world, assignment="unassigned")) == {"o01", "o04", "o05", "o06", "o07"}
    assert len(await _ids(world, assignment="all")) == 7
    assert set(await _ids(world, source="api")) == {"o04", "o06"}
    assert set(await _ids(world, source="chat")) == {"o01", "o02", "o03", "o05", "o07"}
    assert set(await _ids(world, "admin_a", assignment="mine")) == set()  # el admin no tiene ordenes propias
    for bad in ({"assignment": "x"}, {"source": "x"}, {"sort": "x"}, {"dir": "x"}):
        assert (await _get(world, **bad)).status_code == 400


async def test_filter_by_agent_and_client_ids(world, data):
    assert set(await _ids(world, agent_id="me")) == {"o02", "o03"}
    assert set(await _ids(world, agent_id="agent_a")) == {"o02", "o03"}
    assert set(await _ids(world, client_id="client_otro")) == {"o03", "o05"}


# ---------------------------------------------------------------------------
# Combinados, total, counts y types
# ---------------------------------------------------------------------------

async def test_combined_filters_and_aggregates(world, data):
    body = (await _get(world, status="pending", type="purchase", source="api")).json()
    assert [o["id"] for o in body["orders"]] == ["o06"] and body["total"] == 1
    # counts ignora status pero respeta el resto; types ignora type pero respeta el resto
    assert body["counts"] == {"pending": 1, "active": 0, "taken": 0, "completed": 1, "settled": 0, "cancelled": 0}
    assert body["types"] == ["purchase"]

    body = (await _get(world, status="pending", type="custom")).json()
    assert body["total"] == 0
    assert body["counts"] == {"pending": 0, "active": 0, "taken": 1, "completed": 0, "settled": 0, "cancelled": 1}
    assert body["types"] == ["Consulting", "purchase"]  # tipos de las pendientes (custom no cuenta: es el filtro que se ignora)

    body = (await _get(world, q="cafe", status="active")).json()
    assert body["total"] == 1 and body["counts"]["pending"] == 2 and body["counts"]["active"] == 1


async def test_total_ignores_pagination_and_page_is_a_slice(world, data):
    body = (await _get(world, limit=2, offset=1, sort="created", dir="asc")).json()
    assert body["total"] == 7 and body["limit"] == 2 and body["offset"] == 1
    assert [o["id"] for o in body["orders"]] == ["o02", "o03"]


async def test_types_are_alphabetical_distinct_and_capped_at_50(world):
    for i in range(60):
        await _mk(world, "t%02d" % i, type_="tipo%02d" % i)
    body = (await _get(world)).json()
    assert body["types"] == ["tipo%02d" % i for i in range(50)]


# ---------------------------------------------------------------------------
# Busqueda
# ---------------------------------------------------------------------------

async def test_search_ignores_accents_and_case(world, data):
    assert set(await _ids(world, q="cafe")) == {"o01", "o02", "o07"}
    assert set(await _ids(world, q="CAFÉ")) == {"o01", "o02", "o07"}
    assert set(await _ids(world, q="nandu")) == {"o02"}
    assert set(await _ids(world, q="ÑANDÚ")) == {"o02"}
    assert set(await _ids(world, q="perez")) == {"o04"}  # customer_name con acento, cuenta de invitado
    assert set(await _ids(world, q="PÉREZ")) == {"o04"}


async def test_search_covers_every_field(world, data):
    await world.exec("UPDATE users SET username = 'Agente Ñoño' WHERE id = 'agent_a'")
    assert set(await _ids(world, q="descuento")) == {"o03"}                  # titulo
    assert set(await _ids(world, q="consulting")) == {"o02", "o07"}          # tipo
    assert set(await _ids(world, q="ana")) >= {"o01", "o02", "o04"}          # cliente (username) y correo de invitado
    assert set(await _ids(world, q="nono")) == {"o02", "o03"}                # nombre del agente
    assert set(await _ids(world, q="ana@correo")) == {"o04"}                 # customer_email
    assert set(await _ids(world, q="pi_abc")) == {"o04"}                     # payment_id (el guion bajo es literal)
    assert set(await _ids(world, q="shop-9")) == {"o04"}                     # external_order_id
    # Referencia con y sin prefijo ORD-
    ref = "ORD-" + "o04"[:8].upper()
    assert set(await _ids(world, q=ref)) == {"o04"}
    assert set(await _ids(world, q="ord-o04")) == {"o04"}
    assert set(await _ids(world, q="o04")) == {"o04"}


async def test_search_special_characters_are_literal_and_never_injected(world, data):
    assert set(await _ids(world, q="%")) == {"o03"}        # solo "Descuento 100%"
    assert set(await _ids(world, q="100%")) == {"o03"}
    # guion bajo literal: titulo Guion_bajo, pi_ABC123, pi_ZZZ y el usuario agent_a (o02 y o03)
    assert set(await _ids(world, q="_")) == {"o02", "o03", "o04", "o06"}
    assert set(await _ids(world, q="o_4")) == set()       # `_` no es comodin de un caracter
    assert set(await _ids(world, q="\\")) == set()
    for hostile in ("'; DROP TABLE orders; --", "\" OR 1=1 --", "' OR '1'='1", "%' OR 1=1 --", "‮\u0000", "\U0001F600", "ǅ", "\\%"):
        resp = await _get(world, q=hostile)
        assert resp.status_code == 200, hostile
        assert resp.json()["orders"] == [] and resp.json()["total"] == 0, hostile
    assert (await _get(world)).json()["total"] == 7  # la tabla sigue entera
    assert (await _get(world, q="x" * 101)).status_code == 400
    assert (await _get(world, q="   ")).json()["total"] == 7  # solo espacios: sin filtro


async def test_fold_text_and_the_connection_function(world):
    assert fold_text("CAFÉ Ñandú") == "cafe nandu" and fold_text(None) == "" and fold_text(12) == "12"
    db = await get_db()
    async with db.execute("SELECT suportum_fold('ÁÉÍ'), suportum_fold(NULL)") as cur:
        row = await cur.fetchone()
    assert tuple(row) == ("aei", "")
    assert await get_db() is db  # sigue siendo la conexion singleton


# ---------------------------------------------------------------------------
# Orden
# ---------------------------------------------------------------------------

async def test_sort_by_activity_and_created_both_directions(world, data):
    # o04 y o06 comparten updated_at, y o01 y o05 tambien: desempata el id en el mismo sentido
    assert await _ids(world, sort="activity", dir="desc") == ["o07", "o06", "o04", "o05", "o01", "o03", "o02"]
    asc = await _ids(world, sort="activity", dir="asc")
    assert asc == list(reversed(await _ids(world, sort="activity", dir="desc")))
    assert await _ids(world, sort="created", dir="asc") == ["o01", "o02", "o03", "o04", "o05", "o06", "o07"]
    assert await _ids(world, sort="created", dir="desc") == ["o07", "o06", "o05", "o04", "o03", "o02", "o01"]


async def test_sort_by_amount_puts_missing_last_in_both_directions(world, data):
    # Con monto numerico: o02=10.5, o01=30, o04=99. Sin monto (o03, o05), texto (o06) y details invalido (o07) al final.
    desc = await _ids(world, sort="amount", dir="desc")
    asc = await _ids(world, sort="amount", dir="asc")
    assert desc[:3] == ["o04", "o01", "o02"] and asc[:3] == ["o02", "o01", "o04"]
    assert set(desc[3:]) == set(asc[3:]) == {"o03", "o05", "o06", "o07"}
    assert desc[3:] == sorted(desc[3:], reverse=True) and asc[3:] == sorted(asc[3:])  # desempate por id en cada sentido


async def test_sort_by_priority_urgent_to_low_with_absent_as_normal(world, data):
    desc = await _ids(world, sort="priority", dir="desc")
    assert desc[0] == "o02" and desc[1] == "o03" and desc[-1] == "o01"
    assert desc[2:6] == sorted(["o04", "o05", "o06", "o07"], reverse=True)
    asc = await _ids(world, sort="priority", dir="asc")
    assert asc[0] == "o01" and asc[-2:] == ["o03", "o02"] and asc[1:5] == ["o04", "o05", "o06", "o07"]


async def test_ties_are_broken_by_id_and_pages_never_overlap_or_leave_gaps(world):
    for i in range(23):
        await _mk(world, "p%02d" % i, details={"amount": i % 3, "priority": ["low", "normal", "high"][i % 3]})
    for sort in ("activity", "created", "amount", "priority"):
        for direction in ("asc", "desc"):
            full = await _ids(world, sort=sort, dir=direction, limit=200)
            assert len(full) == 23 == len(set(full))
            paged: List[str] = []
            for offset in range(0, 23, 5):
                paged += await _ids(world, sort=sort, dir=direction, limit=5, offset=offset)
            assert paged == full, (sort, direction)
            assert await _ids(world, sort=sort, dir=direction, limit=200, offset=23) == []


async def test_no_json1_falls_back_to_a_stable_order_by_updated_at(world, data, monkeypatch):
    monkeypatch.setattr(orders_module, "_json_ok", False)
    expected = await _ids(world, sort="activity", dir="desc")
    assert await _ids(world, sort="amount", dir="desc") == expected
    assert await _ids(world, sort="priority", dir="desc") == expected
    # El filtro de prioridad sigue funcionando por texto
    assert set(await _ids(world, priority="urgent")) == {"o02"}
    normal = set(await _ids(world, priority="normal"))
    assert normal == {"o04", "o05", "o06", "o07"}


# ---------------------------------------------------------------------------
# Limites y desplazamientos
# ---------------------------------------------------------------------------

async def test_limit_and_offset_bounds(world, data):
    for params in ({"limit": 0}, {"limit": -1}, {"limit": 1001}, {"limit": "x"}, {"offset": -1}, {"offset": "y"},
                   {"offset": 10_000_001}, {"limit": 201, "offset": 0}, {"limit": 201, "sort": "created"}):
        resp = await _get(world, **params)
        assert resp.status_code == 400, params
        assert resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert (await _get(world, limit=1000)).status_code == 200        # compatibilidad sin offset ni sort
    assert (await _get(world, limit=200, offset=0)).status_code == 200
    assert (await _get(world, limit=200, sort="amount")).status_code == 200
    assert (await _get(world, offset=3)).json()["limit"] == 500       # sin limit explicito el defecto sigue siendo 500
    assert await _ids(world, offset=1000) == []


# ---------------------------------------------------------------------------
# Un client jamas ve ordenes ajenas
# ---------------------------------------------------------------------------

async def test_client_sees_only_own_orders_with_every_parameter(world, data):
    own = {"o01", "o02", "o07"}
    attempts = [
        {}, {"client_id": "client_otro"}, {"client_id": "client_b"}, {"agent_id": "agent_a"}, {"agent_id": "me"},
        {"assignment": "unassigned"}, {"assignment": "all"}, {"source": "api"}, {"source": "chat"},
        {"q": "otro@correo.com"}, {"q": "otro"}, {"q": "pi_abc"}, {"q": "descuento"}, {"q": "cafe"}, {"q": "%"},
        {"status": "completed"}, {"status": "taken,cancelled,completed"}, {"type": "custom"}, {"priority": "high"},
        {"sort": "amount", "dir": "asc"}, {"limit": 200, "offset": 0}, {"q": "' OR 1=1 --"},
    ]
    for params in attempts:
        resp = await _get(world, "client_ana", **params)
        assert resp.status_code == 200, params
        ids = {o["id"] for o in resp.json()["orders"]}
        assert ids <= own, (params, ids)
        assert all(o["client_id"] == "client_ana" for o in resp.json()["orders"])
    # total, counts y types tambien salen solo de lo suyo
    body = (await _get(world, "client_ana", client_id="client_otro")).json()
    assert body["total"] == 3 and body["counts"] == {"pending": 2, "active": 1, "taken": 0, "completed": 0, "settled": 0, "cancelled": 0}
    assert body["types"] == ["Consulting", "consulting", "purchase"]
    body = (await _get(world, "client_ana", q="otro@correo.com")).json()
    assert body["orders"] == [] and body["total"] == 0 and sum(body["counts"].values()) == 0 and body["types"] == []
    # Un client que filtra por source o assignment no pierde nada: el parametro se ignora
    assert {o["id"] for o in (await _get(world, "client_ana", source="api")).json()["orders"]} == own


async def test_client_with_no_orders_gets_an_empty_page_not_the_project(world, data):
    body = (await _get(world, "client_b")).json()  # client_b es de otro proyecto: solo ve lo suyo (b01)
    assert [o["id"] for o in body["orders"]] == ["b01"]
    await world.exec("INSERT INTO users (id, project_id, email, username, password, role)"
                     " VALUES ('c_new', 'proj-a', 'nuevo@correo.com', 'nuevo', 'x', 'client')")
    world.users["c_new"] = {"id": "c_new", "project": "proj-a", "role": "client"}
    body = (await _get(world, "c_new")).json()
    assert body["orders"] == [] and body["total"] == 0 and body["types"] == []


# ---------------------------------------------------------------------------
# Aislamiento entre proyectos
# ---------------------------------------------------------------------------

async def test_projects_are_isolated_for_every_parameter(world, data):
    attempts = [
        {}, {"q": "secret_b"}, {"q": "de B"}, {"type": "secret_b"}, {"client_id": "client_b"}, {"status": "pending"},
        {"q": "pi_abc"}, {"priority": "urgent"}, {"sort": "amount"}, {"agent_id": "agent_b"}, {"source": "chat"},
    ]
    for user in ("agent_a", "admin_a"):
        for params in attempts:
            resp = await _get(world, user, **params)
            assert resp.status_code == 200
            body = resp.json()
            assert all(o["project_id"] == "proj-a" for o in body["orders"]), params
            assert "b01" not in [o["id"] for o in body["orders"]]
            assert "secret_b" not in body["types"] and body["total"] <= 7
            assert sum(body["counts"].values()) <= 7
    assert (await _get(world, "agent_a", q="de B")).json()["total"] == 0
    assert (await _get(world, "agent_a", type="secret_b")).json()["total"] == 0
    # Y el de B ve solo la suya
    body = (await _get(world, "agent_b")).json()
    assert [o["id"] for o in body["orders"]] == ["b01"] and body["types"] == ["secret_b"] and body["counts"]["pending"] == 1
    # Un token de A con project_id de B en la URL o el cuerpo no cambia nada: el proyecto sale del JWT
    resp = await world.ac.get(LIST, params={"project_id": "proj-b"}, headers=bearer(world.users["agent_a"]))
    assert resp.status_code == 200 and "b01" not in [o["id"] for o in resp.json()["orders"]]


async def test_listing_does_not_modify_data(world, data):
    before = await world.sql("SELECT * FROM orders ORDER BY id")
    await _get(world, q="cafe", sort="amount", status="pending", type="purchase", priority="low")
    assert await world.sql("SELECT * FROM orders ORDER BY id") == before


# ---------------------------------------------------------------------------
# CORS y privacidad del query string (el id de pago viaja en ?q=)
# ---------------------------------------------------------------------------

async def test_cors_exposes_retry_after_for_cross_origin_widgets(world):
    resp = await world.ac.get(LIST, headers={**bearer(world.users["agent_a"]), "Origin": "https://sitio.example"})
    assert resp.headers["access-control-expose-headers"] == "Retry-After"
    pre = await world.ac.options(LIST, headers={"Origin": "https://sitio.example"})
    assert pre.headers["access-control-expose-headers"] == "Retry-After"


async def test_query_string_is_never_logged_or_stored(world, data, caplog):
    import logging
    from starlette.applications import Starlette
    from starlette.requests import Request
    from starlette.responses import PlainTextResponse
    from starlette.routing import Route
    from httpx import ASGITransport, AsyncClient
    from app.core import security_events
    from app.core.errors import unhandled_exception_handler
    from app.core.request_logger import RequestLoggerMiddleware

    secret = "pi_SECRETO_EN_QUERY"
    with caplog.at_level(logging.DEBUG):
        # 1) middleware de acceso real sobre una app minima
        async def ok(request: Request):
            return PlainTextResponse("ok")
        mini = Starlette(routes=[Route("/api/v1/orders", ok)])
        mini.add_middleware(RequestLoggerMiddleware)
        async with AsyncClient(transport=ASGITransport(app=mini), base_url="http://t") as ac:
            await ac.get("/api/v1/orders", params={"q": secret})
        # 2) handler de errores no controlados (loguea con traceback)
        scope = {"type": "http", "method": "GET", "path": "/api/v1/orders", "query_string": ("q=" + secret).encode(),
                 "headers": [], "server": ("t", 80), "scheme": "http"}
        try:
            raise RuntimeError("boom")
        except RuntimeError as exc:
            await unhandled_exception_handler(Request(scope), exc)
        # 3) el endpoint real
        assert (await _get(world, "agent_a", q=secret)).status_code == 200
    own_records = [r for r in caplog.records if r.name.startswith("suportum")]
    assert any(r.name == "suportum.http" and "path=/api/v1/orders" in r.getMessage() for r in own_records)
    assert any("Unhandled exception" in r.getMessage() for r in own_records)
    text = " ".join(r.getMessage() + str(r.exc_text or "") for r in own_records)
    assert secret not in text and "q=" not in text
    assert secret not in json.dumps(await security_events.list_events(await get_db()))
