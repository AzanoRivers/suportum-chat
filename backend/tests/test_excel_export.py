"""
b35: exportar a Excel (ordenes, movimientos de wallet y cuentas de wallet). Bases temporales via el mundo de pruebas de intake.
El archivo se lee sin dependencias extra: un .xlsx es un zip y `xl/worksheets/sheet1.xml` + `xl/sharedStrings.xml` bastan.
"""
import io
import json
import re
import zipfile
from datetime import datetime
from typing import Any, Dict, List, Optional
from xml.etree import ElementTree as ET

import pytest

from app.core import exports, rate_limit, security_events
from intake_world import bearer, world  # noqa: F401  (fixture)

ORDERS = "/api/v1/orders"
ENTRIES = "/api/v1/wallet/entries"
ACCOUNTS = "/api/v1/wallet/accounts"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

ORDER_HEADERS_EN = [
    "Id", "Title", "Type", "Status", "Priority", "Amount", "Currency", "Client", "Agent", "Source", "Payment state",
    "Customer email", "External reference", "Created", "Updated", "Estimated delivery",
]
ORDER_HEADERS_ES = [
    "Id", "Título", "Tipo", "Estado", "Prioridad", "Importe", "Moneda", "Cliente", "Agente", "Origen", "Estado de pago",
    "Correo del cliente", "Referencia externa", "Creada", "Actualizada", "Entrega estimada",
]


# ---------------------------------------------------------------------------
# Lectura del archivo
# ---------------------------------------------------------------------------

def _col_index(ref: str) -> int:
    letters = re.match(r"[A-Z]+", ref).group(0)
    index = 0
    for ch in letters:
        index = index * 26 + (ord(ch) - 64)
    return index - 1


class Sheet:
    def __init__(self, content: bytes) -> None:
        self.zip = zipfile.ZipFile(io.BytesIO(content))
        shared: List[str] = []
        if "xl/sharedStrings.xml" in self.zip.namelist():
            root = ET.fromstring(self.zip.read("xl/sharedStrings.xml"))
            for item in root.findall(_NS + "si"):
                text = "".join(t.text or "" for t in item.iter(_NS + "t"))
                # Excel guarda los caracteres de control como _xHHHH_ (por ejemplo el retorno de carro como _x000D_)
                shared.append(re.sub(r"_x([0-9A-Fa-f]{4})_", lambda m: chr(int(m.group(1), 16)), text))
        self.xml = self.zip.read("xl/worksheets/sheet1.xml").decode("utf-8")
        self.workbook_xml = self.zip.read("xl/workbook.xml").decode("utf-8")
        root = ET.fromstring(self.xml)
        self.formulas = len(list(root.iter(_NS + "f")))
        self.cell_types: Dict[str, Optional[str]] = {}
        rows: List[List[Any]] = []
        for row in root.iter(_NS + "row"):
            values: Dict[int, Any] = {}
            for cell in row.findall(_NS + "c"):
                kind = cell.get("t")
                node = cell.find(_NS + "v")
                self.cell_types[cell.get("r")] = kind
                if node is None:
                    continue
                values[_col_index(cell.get("r"))] = shared[int(node.text)] if kind == "s" else round(float(node.text), 6)
            width = (max(values) + 1) if values else 0
            rows.append([values.get(i) for i in range(width)])
        self.rows = rows

    def table(self, columns: int) -> List[List[Any]]:
        return [r + [None] * (columns - len(r)) for r in self.rows]


def _read(resp) -> Sheet:
    assert resp.status_code == 200, resp.text
    return Sheet(resp.content)


def _serial(text: str) -> float:
    parsed = datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ")
    return round((parsed - datetime(1899, 12, 30)).total_seconds() / 86400, 6)  # un segundo son 1.16e-5 dias


# ---------------------------------------------------------------------------
# Datos
# ---------------------------------------------------------------------------

def H(world, user):
    return bearer(world.users[user])


async def _mk(world, oid: str, project: str = "proj-a", title: str = "Orden", type_: str = "purchase", status: str = "pending",
              client: Optional[str] = None, agent: Optional[str] = None, source: str = "chat", details=None,
              created: str = "2026-01-01T00:00:00Z", updated: Optional[str] = None, **cols) -> None:
    raw: Optional[str] = details if isinstance(details, str) or details is None else json.dumps(details)
    fields: Dict[str, object] = dict(
        id=oid, project_id=project, type=type_, title=title, details=raw, status=status, client_id=client, agent_id=agent,
        source=source, created_at=created, updated_at=updated or created,
    )
    fields.update(cols)
    await world.exec(
        "INSERT INTO orders (%s) VALUES (%s)" % (", ".join(fields), ", ".join("?" for _ in fields)), tuple(fields.values())
    )


async def _entry(world, eid: str, user: str, kind: str, amount: int, currency: str = "USD", concept: str = "Bono",
                 source: str = "admin", order_id: Optional[str] = None, created: str = "2026-01-02T10:00:00Z",
                 operation: Optional[str] = None, counterparty: Optional[str] = None, project: str = "proj-a") -> None:
    await world.exec(
        "INSERT INTO wallet_entries (id, project_id, user_id, kind, amount, currency, concept, source, order_id, created_by,"
        " created_at, operation, counterparty_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'admin_a', ?, ?, ?)",
        (eid, project, user, kind, amount, currency, concept, source, order_id, created, operation, counterparty),
    )


@pytest.fixture
async def data(world):
    """Proyecto A con ordenes variadas y una orden en B que nunca debe aparecer. Ids de 8 caracteres: la referencia es ORD-<id>."""
    await _mk(world, "ORD00001", title="Cafe con leche", type_="purchase", status="pending", client="client_ana", agent="agent_a",
              details={"amount": 30, "currency": "USD", "priority": "low"}, created="2026-01-01T10:00:00Z",
              updated="2026-01-05T10:00:00Z")
    await _mk(world, "ORD00002", title="Consultoria", type_="consulting", status="active", client="client_ana",
              details={"amount": 1500, "currency": "CLP", "priority": "urgent"}, created="2026-01-02T10:00:00Z")
    await _mk(world, "ORD00003", title="Pedido web", type_="purchase", status="settled", client=None, agent="agent_a", source="api",
              payment_id="pi_ABC123", external_order_id="SHOP-9", customer_email="ana@correo.com", customer_name="Ana Perez",
              payment_state="paid", estimated_at="2026-03-01T12:00:00Z",
              details={"amount": 49.9, "currency": "USD", "priority": "high"}, created="2026-01-03T10:00:00Z")
    await _mk(world, "ORD00004", title="Sin detalles", type_="custom", status="completed", client="client_otro", agent=None,
              details=None, created="2026-01-04T10:00:00Z", updated="2026-01-06T10:00:00Z")
    await _mk(world, "ORD00005", title="Monto raro", type_="custom", status="cancelled", client="client_otro", agent="agent_a",
              details={"amount": "abc", "priority": "weird"}, created="2026-01-05T10:00:00Z")
    await _mk(world, "BBB00001", project="proj-b", title="Secreto de B", type_="secret_b", status="pending", client="client_b",
              details={"amount": 1, "priority": "urgent"})


async def _events(world) -> List[dict]:
    rows = await world.sql("SELECT kind, severity, project_id, ip, payload FROM security_events WHERE kind = ?",
                           (security_events.KIND_DATA_EXPORTED,))
    for row in rows:
        row["payload"] = json.loads(row["payload"])
    return rows


async def _get(world, path: str, user: str = "agent_a", **params):
    return await world.ac.get(path, params=params, headers=H(world, user))


# ---------------------------------------------------------------------------
# Unidades puras
# ---------------------------------------------------------------------------

def test_safe_text_neutralizes_anything_that_could_be_a_formula():
    for bad in ("=1+1", "+cmd", "-2", "@SUM(A1)", "\tx", "\rx"):
        assert exports.safe_text(bad) == "'" + bad
    assert exports.safe_text("hola") == "hola"
    assert exports.safe_text("a=b") == "a=b"
    assert exports.safe_text("") == ""
    assert len(exports.safe_text("x" * 40000)) == exports.MAX_CELL_CHARS - 1
    assert len(exports.safe_text("=" + "x" * 40000)) <= exports.MAX_CELL_CHARS


def test_amount_helpers_respect_the_decimals_of_each_currency():
    assert exports.minor_to_major(2500, 2).value == 25.0
    assert exports.minor_to_major(1, 2).value == 0.01
    assert exports.minor_to_major(1500, 0).value == 1500.0
    assert exports.minor_to_major(True, 2) is None and exports.minor_to_major("5", 2) is None
    assert exports.currency_decimals("CLP") == 0 and exports.currency_decimals("COP") == 0
    assert exports.currency_decimals("USD") == 2 and exports.currency_decimals("XYZ") == 2 and exports.currency_decimals(None) == 2
    assert exports.major_number(49.9, 2).value == 49.9
    for bad in (True, "abc", None, float("nan"), float("inf"), 10 ** 400):
        assert exports.major_number(bad, 2) is None


def test_parse_date_returns_naive_utc_datetimes_or_the_original_text():
    assert exports.parse_date("2026-01-02T10:00:00Z") == datetime(2026, 1, 2, 10, 0, 0)
    assert exports.parse_date("2026-01-02 10:00:00") == datetime(2026, 1, 2, 10, 0, 0)
    assert exports.parse_date("2026-01-02T10:00:00+02:00") == datetime(2026, 1, 2, 8, 0, 0)
    assert exports.parse_date("") is None and exports.parse_date(None) is None
    assert exports.parse_date("not a date") == "not a date"
    assert exports.parse_date("1800-01-01T00:00:00Z") == "1800-01-01T00:00:00Z"


def test_resolve_lang_only_accepts_the_supported_languages():
    assert exports.resolve_lang("es") == "es" and exports.resolve_lang("EN") == "en" and exports.resolve_lang(" es ") == "es"
    for other in (None, "", "fr", "es-AR", "../x"):
        assert exports.resolve_lang(other) == "en"
    assert exports.MAX_EXPORT_ROWS == 10000


# ---------------------------------------------------------------------------
# Permisos y respuesta
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("path", [ORDERS + "/export", ENTRIES + "/export"])
@pytest.mark.parametrize("user", ["admin_a", "agent_a"])
async def test_staff_can_export_orders_and_own_entries(world, data, path, user):
    resp = await _get(world, path, user)
    assert resp.status_code == 200
    assert resp.headers["content-type"] == XLSX
    assert resp.headers["cache-control"] == "no-store"
    assert re.fullmatch(
        r'attachment; filename="suportum-(orders|wallet-entries)-\d{4}-\d{2}-\d{2}\.xlsx"', resp.headers["content-disposition"]
    )
    assert resp.content[:2] == b"PK"


async def test_accounts_export_is_admin_only_and_names_the_file(world, data):
    resp = await _get(world, ACCOUNTS + "/export", "admin_a")
    assert resp.status_code == 200 and resp.headers["content-type"] == XLSX
    assert re.fullmatch(
        r'attachment; filename="suportum-wallet-accounts-\d{4}-\d{2}-\d{2}\.xlsx"', resp.headers["content-disposition"]
    )
    denied = await _get(world, ACCOUNTS + "/export", "agent_a")
    assert denied.status_code == 403 and denied.json() == {"error": {"code": "FORBIDDEN"}}


@pytest.mark.parametrize("path", [ORDERS + "/export", ENTRIES + "/export", ACCOUNTS + "/export"])
async def test_client_gets_403_and_no_session_gets_401(world, data, path):
    resp = await _get(world, path, "client_ana")
    assert resp.status_code == 403
    assert resp.json() == {"error": {"code": "FORBIDDEN"}}
    anonymous = await world.ac.get(path)
    assert anonymous.status_code == 401
    assert "message" not in anonymous.json()["error"]
    assert await _events(world) == []


async def test_the_filename_uses_the_utc_date(world, data):
    resp = await _get(world, ORDERS + "/export")
    today = datetime.utcnow().strftime("%Y-%m-%d")
    assert 'filename="suportum-orders-%s.xlsx"' % today in resp.headers["content-disposition"]


# ---------------------------------------------------------------------------
# Ordenes: mismos filtros y orden que el listado
# ---------------------------------------------------------------------------

LISTING_PARAMS = [
    {},
    {"status": "pending,active"},
    {"status": "settled"},
    {"type": "purchase"},
    {"type": "purchase,custom"},
    {"priority": "low"},
    {"priority": "normal"},
    {"assignment": "mine"},
    {"assignment": "unassigned"},
    {"assignment": "all"},
    {"source": "api"},
    {"source": "chat"},
    {"q": "cafe"},
    {"q": "ana"},
    {"q": "SHOP-9"},
    {"payment_state": "paid"},
    {"payment_state": "none"},
    {"payment_state": "paid,none"},
    {"client_id": "client_ana"},
    {"agent_id": "agent_a"},
    {"agent_id": "me"},
    {"sort": "created", "dir": "asc"},
    {"sort": "amount", "dir": "desc"},
    {"sort": "priority", "dir": "desc"},
    {"sort": "estimated", "dir": "asc"},
    {"status": "pending", "type": "purchase", "assignment": "mine", "sort": "created"},
]


@pytest.mark.parametrize("params", LISTING_PARAMS)
@pytest.mark.parametrize("user", ["agent_a", "admin_a"])
async def test_orders_export_has_the_same_rows_and_order_as_the_listing(world, data, params, user):
    listing = await _get(world, ORDERS, user, **params)
    assert listing.status_code == 200
    expected = [o["reference"] for o in listing.json()["orders"]]
    sheet = _read(await _get(world, ORDERS + "/export", user, **params))
    assert [row[0] for row in sheet.rows[1:]] == expected


async def test_assignment_mine_exports_only_the_agents_orders_in_any_status(world, data):
    sheet = _read(await _get(world, ORDERS + "/export", "agent_a", assignment="mine"))
    refs = {row[0] for row in sheet.rows[1:]}
    assert refs == {"ORD-ORD00001", "ORD-ORD00003", "ORD-ORD00005"}
    assert {row[3] for row in sheet.rows[1:]} == {"Pending", "Completed and paid", "Cancelled"}


@pytest.mark.parametrize("params", [
    {"priority": "bogus"},
    {"assignment": "bogus"},
    {"source": "bogus"},
    {"sort": "bogus"},
    {"dir": "bogus"},
    {"payment_state": "bogus"},
    {"type": ",".join("t%d" % i for i in range(21))},
    {"q": "x" * 101},
])
async def test_orders_export_validates_like_the_listing(world, data, params):
    listing = await _get(world, ORDERS, "agent_a", **params)
    resp = await _get(world, ORDERS + "/export", "agent_a", **params)
    assert resp.status_code == listing.status_code == 400
    assert resp.json() == {"error": {"code": "VALIDATION_ERROR"}}
    assert await _events(world) == []


async def test_orders_export_ignores_pagination_and_exports_everything(world, data):
    sheet = _read(await _get(world, ORDERS + "/export", "agent_a", limit="1", offset="2"))
    assert len(sheet.rows) == 1 + 5


async def test_orders_export_never_returns_rows_of_another_project(world, data):
    sheet = _read(await _get(world, ORDERS + "/export", "admin_a"))
    assert "ORD-BBB00001" not in {row[0] for row in sheet.rows}
    assert "Secreto de B" not in sheet.xml
    assert "Secreto de B" not in " ".join(str(c) for r in sheet.rows for c in r if c is not None)
    other = _read(await _get(world, ORDERS + "/export", "admin_b"))
    assert [row[0] for row in other.rows[1:]] == ["ORD-BBB00001"]


async def test_orders_export_content_and_formats(world, data):
    sheet = _read(await _get(world, ORDERS + "/export", "admin_a", sort="created", dir="asc"))
    assert sheet.rows[0] == ORDER_HEADERS_EN
    table = {r[0]: r for r in sheet.table(16)}
    assert table["ORD-ORD00001"] == [
        "ORD-ORD00001", "Cafe con leche", "purchase", "Pending", "Low", 30.0, "USD", "ana", "agent_a", "Chat", None, None, None,
        _serial("2026-01-01T10:00:00Z"), _serial("2026-01-05T10:00:00Z"), None,
    ]
    assert table["ORD-ORD00002"][5:7] == [1500.0, "CLP"] and table["ORD-ORD00002"][4] == "Urgent"
    api = table["ORD-ORD00003"]
    assert api[3] == "Completed and paid" and api[4] == "High" and api[5] == 49.9 and api[7] == "Ana Perez"
    assert api[9] == "Web" and api[10] == "Paid" and api[11] == "ana@correo.com" and api[12] == "SHOP-9"
    assert api[15] == _serial("2026-03-01T12:00:00Z")
    bare = table["ORD-ORD00004"]
    assert bare[4] == "Normal" and bare[5] is None and bare[6] is None and bare[8] is None
    weird = table["ORD-ORD00005"]
    assert weird[4] == "Normal" and weird[5] is None  # monto no numerico y prioridad desconocida: no inventan nada
    assert sheet.cell_types["F2"] is None  # el importe es un numero, no texto
    assert sheet.cell_types["B2"] == "s"


async def test_the_sheet_has_a_bold_frozen_header_autofilter_and_widths(world, data):
    sheet = _read(await _get(world, ORDERS + "/export", "agent_a"))
    assert 'state="frozen"' in sheet.xml and 'ySplit="1"' in sheet.xml
    assert '<autoFilter ref="A1:P6"' in sheet.xml
    assert "<cols>" in sheet.xml and 'max="16"' in sheet.xml  # anchos propios hasta la ultima columna
    assert 'name="Orders"' in sheet.workbook_xml
    styles = sheet.zip.read("xl/styles.xml").decode("utf-8")
    assert "<b/>" in styles
    assert "yyyy-mm-dd hh:mm:ss" in styles


async def test_orders_export_without_rows_is_only_the_header(world, data):
    resp = await _get(world, ORDERS + "/export", "agent_a", q="nada que coincida")
    sheet = _read(resp)
    assert sheet.rows == [ORDER_HEADERS_EN]
    assert '<autoFilter ref="A1:P1"' in sheet.xml
    assert (await _events(world))[0]["payload"]["rows"] == 0


# ---------------------------------------------------------------------------
# Idioma
# ---------------------------------------------------------------------------

async def test_lang_es_en_and_invalid_values(world, data):
    es = _read(await _get(world, ORDERS + "/export", "agent_a", lang="es", sort="created", dir="asc"))
    assert es.rows[0] == ORDER_HEADERS_ES
    assert 'name="Órdenes"' in es.workbook_xml
    row = {r[0]: r for r in es.table(16)}["ORD-ORD00003"]
    assert row[3] == "Completada y pagada" and row[4] == "Alta" and row[9] == "Web" and row[10] == "Pagado"
    for lang in (None, "en", "fr", "ES-ar", ""):
        params = {} if lang is None else {"lang": lang}
        sheet = _read(await _get(world, ORDERS + "/export", "agent_a", **params))
        assert sheet.rows[0] == ORDER_HEADERS_EN, lang


async def test_custom_role_names_per_language_name_the_columns_and_roles(world, data):
    await world.exec(
        "UPDATE projects SET settings = ? WHERE id = 'proj-a'",
        (json.dumps({"role_names": {"client": {"es": "Jugador"}, "agent": {"es": "Booster", "en": "Booster"}}}),),
    )
    es = _read(await _get(world, ORDERS + "/export", "agent_a", lang="es"))
    assert es.rows[0][7] == "Jugador" and es.rows[0][8] == "Booster"
    en = _read(await _get(world, ORDERS + "/export", "agent_a", lang="en"))
    assert en.rows[0][7] == "Client" and en.rows[0][8] == "Booster"  # sin nombre propio en ingles: el nombre por defecto

    accounts_es = _read(await _get(world, ACCOUNTS + "/export", "admin_a", lang="es"))
    roles_es = {r[0]: r[2] for r in accounts_es.rows[1:]}
    assert roles_es == {"admin_a": "Admin", "agent_a": "Booster", "ana": "Jugador", "otro": "Jugador"}
    accounts_en = _read(await _get(world, ACCOUNTS + "/export", "admin_a", lang="en"))
    roles_en = {r[0]: r[2] for r in accounts_en.rows[1:]}
    assert roles_en == {"admin_a": "Admin", "agent_a": "Booster", "ana": "Client", "otro": "Client"}


# ---------------------------------------------------------------------------
# Movimientos de wallet
# ---------------------------------------------------------------------------

@pytest.fixture
async def ledger(world, data):
    await _entry(world, "e1", "agent_a", "asset", 5000, "USD", "Bono de mayo", operation="topup", counterparty="agent_a",
                 created="2026-01-02T10:00:00Z")
    await _entry(world, "e2", "agent_a", "liability", 1250, "USD", "Pago a Ana", operation="send_out", counterparty="client_ana",
                 created="2026-01-03T10:00:00Z")
    await _entry(world, "e3", "agent_a", "asset", 1500, "CLP", "ORDER_PAYMENT", source="order", order_id="ORD00001",
                 created="2026-01-04T10:00:00Z")
    await _entry(world, "e4", "agent_a", "asset", 99, "EUR", "Retiro", operation="withdraw_in", counterparty="client_otro",
                 created="2026-02-01T10:00:00Z")
    await _entry(world, "e5", "agent_a", "liability", 700, "USD", "ORDER_REVERSAL", source="order", order_id="NOEXISTE-1",
                 created="2026-02-02T10:00:00Z")
    await _entry(world, "e6", "client_ana", "asset", 1250, "USD", "Pago a Ana", operation="send_in", counterparty="agent_a",
                 created="2026-01-03T10:00:00Z")
    await _entry(world, "e7", "admin_a", "liability", 300, "USD", "Retiro hecho", operation="withdraw_out", counterparty="client_ana",
                 created="2026-01-05T10:00:00Z")
    await _entry(world, "b1", "agent_b", "asset", 777, "USD", "Secreto de B", project="proj-b", created="2026-01-02T10:00:00Z")


async def test_entries_export_content_amounts_and_dates(world, ledger):
    sheet = _read(await _get(world, ENTRIES + "/export", "agent_a", sort="created", dir="asc"))
    assert sheet.rows[0] == ["Date", "Type", "Operation", "Amount", "Currency", "Concept", "Order"]
    table = sheet.table(7)
    assert table[1] == [_serial("2026-01-02T10:00:00Z"), "Asset", "Self top-up", 50.0, "USD", "Bono de mayo", None]
    assert table[2][1:] == ["Liability", "Sent to ana", 12.5, "USD", "Pago a Ana", None]
    # CLP no tiene decimales: 1500 son 1500, no 15. El concepto de una orden sale localizado y la orden con su titulo
    assert table[3][1:] == ["Asset", None, 1500.0, "CLP", "Order payment", "Cafe con leche"]
    assert table[4][1:] == ["Asset", "Withdrawn from otro", 0.99, "EUR", "Retiro", None]
    # Orden inexistente: sin titulo sale la referencia
    assert table[5][1:] == ["Liability", None, 7.0, "USD", "Order payment reversal", "ORD-NOEXISTE"]
    assert sheet.cell_types["D2"] is None and sheet.cell_types["A2"] is None
    assert len(table) == 6
    assert "Secreto de B" not in sheet.xml


async def test_entries_export_spanish_labels_and_admin_role_name(world, ledger):
    await world.exec(
        "UPDATE projects SET settings = ? WHERE id = 'proj-a'", (json.dumps({"role_names": {"admin": {"es": "Dueno"}}}),)
    )
    own = _read(await _get(world, ENTRIES + "/export", "agent_a", lang="es", sort="created", dir="asc"))
    assert own.rows[0] == ["Fecha", "Tipo", "Operación", "Importe", "Moneda", "Concepto", "Orden"]
    assert [r[1] for r in own.table(7)[1:3]] == ["Activo", "Pasivo"]
    assert own.table(7)[1][2] == "Recarga propia" and own.table(7)[2][2] == "Enviado a ana"
    assert own.table(7)[3][5] == "Pago de orden"
    admin = _read(await _get(world, ENTRIES + "/export", "admin_a", lang="es"))
    assert admin.table(7)[1][2] == "Retiro por Dueno"
    admin_en = _read(await _get(world, ENTRIES + "/export", "admin_a", lang="en"))
    assert admin_en.table(7)[1][2] == "Withdrawn by Admin"


async def test_an_admin_concept_that_looks_like_an_order_code_stays_free_text(world, ledger):
    await _entry(world, "e8", "agent_a", "asset", 100, "USD", "ORDER_PAYMENT", source="admin", created="2026-03-01T00:00:00Z")
    sheet = _read(await _get(world, ENTRIES + "/export", "agent_a", sort="created", dir="desc"))
    assert sheet.table(7)[1][5] == "ORDER_PAYMENT"


ENTRY_PARAMS = [
    {},
    {"kind": "asset"},
    {"kind": "liability"},
    {"operation": "send_out"},
    {"currency": "USD"},
    {"currency": "CLP"},
    {"q": "bono"},
    {"q": "cafe"},
    {"from": "2026-01-03"},
    {"to": "2026-01-03"},
    {"from": "2026-01-03", "to": "2026-01-04"},
    {"order_id": "ORD00001"},
    {"sort": "amount", "dir": "asc"},
    {"sort": "amount", "dir": "desc"},
    {"sort": "created", "dir": "asc"},
]


@pytest.mark.parametrize("params", ENTRY_PARAMS)
async def test_entries_export_has_the_same_rows_and_order_as_the_listing(world, ledger, params):
    listing = await _get(world, ENTRIES, "agent_a", **params)
    assert listing.status_code == 200
    expected = [e["concept"] for e in listing.json()["entries"]]
    sheet = _read(await _get(world, ENTRIES + "/export", "agent_a", **params))
    labels = {"ORDER_PAYMENT": "Order payment", "ORDER_REVERSAL": "Order payment reversal"}
    assert [r[5] for r in sheet.rows[1:]] == [labels.get(c, c) for c in expected]


@pytest.mark.parametrize("params", [{"currency": "usd"}, {"currency": "US"}, {"from": "no-fecha"}, {"to": "2026-13-45"}, {"kind": "x"}])
async def test_entries_export_validates_like_the_listing(world, ledger, params):
    listing = await _get(world, ENTRIES, "agent_a", **params)
    resp = await _get(world, ENTRIES + "/export", "agent_a", **params)
    assert resp.status_code == listing.status_code == 400
    assert resp.json() == {"error": {"code": "VALIDATION_ERROR"}}


async def test_foreign_account_entries_only_for_admin_inside_the_project(world, ledger):
    own = _read(await _get(world, ENTRIES + "/export", "admin_a"))
    assert [r[5] for r in own.rows[1:]] == ["Retiro hecho"]
    other = _read(await _get(world, ENTRIES + "/export", "admin_a", user_id="client_ana"))
    assert [r[5] for r in other.rows[1:]] == ["Pago a Ana"]
    mine = _read(await _get(world, ENTRIES + "/export", "agent_a", user_id="agent_a"))
    assert len(mine.rows) == 1 + 5
    # El agente no lee cuentas ajenas, ni el admin una de otro proyecto, ni una que no existe
    for user, target in (("agent_a", "client_ana"), ("admin_a", "agent_b"), ("admin_a", "nadie"), ("admin_b", "client_ana")):
        resp = await _get(world, ENTRIES + "/export", user, user_id=target)
        assert resp.status_code == 404 and resp.json() == {"error": {"code": "NOT_FOUND"}}, (user, target)
    assert len(await _events(world)) == 3  # solo los tres archivos que se generaron


async def test_entries_export_never_mixes_projects(world, ledger):
    sheet = _read(await _get(world, ENTRIES + "/export", "agent_b"))
    assert [r[5] for r in sheet.rows[1:]] == ["Secreto de B"]
    mine = _read(await _get(world, ENTRIES + "/export", "agent_a"))
    assert "Secreto de B" not in " ".join(str(c) for r in mine.rows for c in r if c is not None)


# ---------------------------------------------------------------------------
# Cuentas de wallet
# ---------------------------------------------------------------------------

@pytest.fixture
async def accounts_data(world, ledger):
    await world.exec(
        "INSERT INTO users (id, project_id, email, username, password, role, is_active) VALUES"
        " ('gone', 'proj-a', 'gone@a.test', 'zz_inactiva', 'x', 'client', 0)"
    )
    await _entry(world, "e9", "gone", "asset", 4200, "USD", "No debe salir", created="2026-01-09T00:00:00Z")


async def test_accounts_export_one_row_per_account_with_a_column_per_currency(world, accounts_data):
    sheet = _read(await _get(world, ACCOUNTS + "/export", "admin_a"))
    # Moneda por defecto (USD) primero, luego el resto ordenado: solo las que tienen movimientos entre las cuentas exportadas
    assert sheet.rows[0] == ["User", "Email", "Role", "Balance USD", "Balance CLP", "Balance EUR"]
    table = {r[0]: r for r in sheet.table(6)[1:]}
    assert set(table) == {"admin_a", "agent_a", "ana", "otro"}  # la inactiva no sale
    assert table["admin_a"] == ["admin_a", "admin@a.test", "Admin", -3.0, 0.0, 0.0]
    # agent_a: 5000 - 1250 - 700 USD = 3050; CLP 1500 (sin decimales); EUR 99
    assert table["agent_a"] == ["agent_a", "agent@a.test", "Agent", 30.5, 1500.0, 0.99]
    assert table["ana"] == ["ana", "Ana@Correo.com", "Client", 12.5, 0.0, 0.0]
    assert table["otro"] == ["otro", "otro@correo.com", "Client", 0.0, 0.0, 0.0]
    assert [r[0] for r in sheet.rows[1:]] == ["admin_a", "agent_a", "ana", "otro"]  # por usuario, como el listado
    assert "Secreto de B" not in sheet.xml and "agent@b.test" not in sheet.xml


async def test_accounts_export_filters_like_the_listing(world, accounts_data):
    for params in ({"role": "client"}, {"role": "agent"}, {"q": "ana"}, {"q": "A.TEST"}, {"role": "admin", "q": "admin"}):
        listing = await _get(world, ACCOUNTS, "admin_a", **params)
        expected = [a["username"] for a in listing.json()["accounts"]]
        sheet = _read(await _get(world, ACCOUNTS + "/export", "admin_a", **params))
        assert [r[0] for r in sheet.rows[1:]] == expected, params
    bad = await _get(world, ACCOUNTS + "/export", "admin_a", role="boss")
    assert bad.status_code == 400 and bad.json() == {"error": {"code": "VALIDATION_ERROR"}}


async def test_accounts_columns_only_include_currencies_of_the_exported_rows(world, accounts_data):
    sheet = _read(await _get(world, ACCOUNTS + "/export", "admin_a", role="client"))
    assert sheet.rows[0] == ["User", "Email", "Role", "Balance USD"]  # ana solo tiene USD en este filtro
    none = _read(await _get(world, ACCOUNTS + "/export", "admin_a", q="no existe nadie asi"))
    assert none.rows == [["User", "Email", "Role"]]
    es = _read(await _get(world, ACCOUNTS + "/export", "admin_a", lang="es"))
    assert es.rows[0][:4] == ["Usuario", "Correo", "Rol", "Saldo USD"]


async def test_accounts_export_balances_survive_more_accounts_than_one_chunk(world, accounts_data, monkeypatch):
    import app.api.v1.wallet as wallet_module

    monkeypatch.setattr(wallet_module, "BALANCE_CHUNK", 2)
    sheet = _read(await _get(world, ACCOUNTS + "/export", "admin_a"))
    table = {r[0]: r for r in sheet.table(6)[1:]}
    assert table["agent_a"][3:] == [30.5, 1500.0, 0.99] and table["ana"][3] == 12.5


# ---------------------------------------------------------------------------
# Tope de filas
# ---------------------------------------------------------------------------

async def test_export_too_large_returns_only_the_code_and_generates_nothing(world, ledger, monkeypatch):
    monkeypatch.setattr(exports, "MAX_EXPORT_ROWS", 4)
    for path, user in ((ORDERS + "/export", "agent_a"), (ENTRIES + "/export", "agent_a"), (ACCOUNTS + "/export", "admin_a")):
        resp = await _get(world, path, user)
        if path == ORDERS + "/export":
            assert resp.status_code == 422, path  # 5 ordenes del proyecto A
        elif path == ENTRIES + "/export":
            assert resp.status_code == 422, path  # 5 movimientos de agent_a
        else:
            assert resp.status_code == 200, path  # 4 cuentas activas: justo en el tope
            continue
        assert resp.json() == {"error": {"code": "EXPORT_TOO_LARGE"}}
        assert "content-disposition" not in resp.headers
    monkeypatch.setattr(exports, "MAX_EXPORT_ROWS", 3)
    resp = await _get(world, ACCOUNTS + "/export", "admin_a")
    assert resp.status_code == 422 and resp.json() == {"error": {"code": "EXPORT_TOO_LARGE"}}
    # Un filtro que baja de ahi al tope si exporta
    assert (await _get(world, ORDERS + "/export", "agent_a", status="pending,active")).status_code == 200
    assert len(await _events(world)) == 2  # el de las cuentas en el tope y el de las ordenes filtradas, nada de los 422


async def test_exactly_the_cap_is_allowed(world, data, monkeypatch):
    monkeypatch.setattr(exports, "MAX_EXPORT_ROWS", 5)
    sheet = _read(await _get(world, ORDERS + "/export", "agent_a"))
    assert len(sheet.rows) == 6


# ---------------------------------------------------------------------------
# Seguridad de la hoja: nada de usuario se vuelve formula
# ---------------------------------------------------------------------------

EVIL = ["=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1:A9)", "\tcmd", "\rcmd", '=HYPERLINK("http://x","y")']


async def test_formula_injection_in_orders(world):
    for i, evil in enumerate(EVIL):
        await _mk(world, "EVL0000%d" % i, title=evil, type_=evil, client="client_ana", customer_email=evil,
                  external_order_id=evil, customer_name=evil, created="2026-01-0%dT00:00:00Z" % (i + 1))
    await _mk(world, "EVL00099", title="123", type_="1e3", created="2026-02-01T00:00:00Z")
    await _mk(world, "EVL00098", title="http://example.com", type_="ok", created="2026-02-02T00:00:00Z")
    sheet = _read(await _get(world, ORDERS + "/export", "admin_a", sort="created", dir="asc"))
    assert sheet.formulas == 0 and "<f>" not in sheet.xml and "<f " not in sheet.xml
    body = sheet.rows[1:]
    for index, evil in enumerate(EVIL):
        assert body[index][1] == "'" + evil
        assert body[index][2] == "'" + evil
        assert body[index][11] == "'" + evil
        assert body[index][12] == "'" + evil
    # Texto con aspecto de numero o enlace sigue siendo texto
    assert body[len(EVIL)][1] == "123" and sheet.cell_types["B%d" % (len(EVIL) + 2)] == "s"
    assert body[len(EVIL)][2] == "1e3" and sheet.cell_types["C%d" % (len(EVIL) + 2)] == "s"
    assert body[len(EVIL) + 1][1] == "http://example.com"
    assert "hyperlink" not in sheet.xml.lower()
    assert all(sheet.cell_types[ref] == "s" for ref in sheet.cell_types if ref.startswith("B") or ref.startswith("C"))


async def test_formula_injection_in_wallet_entries_and_accounts(world, ledger):
    for i, evil in enumerate(EVIL):
        await _entry(world, "evl%d" % i, "agent_a", "asset", 100, "USD", evil, created="2026-03-0%dT00:00:00Z" % (i + 1))
        await world.exec(
            "INSERT INTO users (id, project_id, email, username, password, role) VALUES (?, 'proj-a', ?, ?, 'x', 'client')",
            ("evu%d" % i, "evil%d@a.test" % i, evil),
        )
    entries = _read(await _get(world, ENTRIES + "/export", "agent_a", sort="created", dir="desc"))
    assert entries.formulas == 0 and "<f>" not in entries.xml
    concepts = [r[5] for r in entries.rows[1:1 + len(EVIL)]]
    assert concepts == ["'" + e for e in reversed(EVIL)]
    accounts = _read(await _get(world, ACCOUNTS + "/export", "admin_a"))
    assert accounts.formulas == 0 and "<f>" not in accounts.xml
    names = {r[0] for r in accounts.rows[1:]}
    assert all("'" + e in names for e in EVIL)
    assert not any(n in names for n in EVIL)


async def test_a_custom_role_name_cannot_inject_a_formula_into_a_header_or_cell(world, data):
    await world.exec(
        "UPDATE projects SET settings = ? WHERE id = 'proj-a'", (json.dumps({"role_names": {"client": {"en": "=EVIL()"}}}),)
    )
    orders = _read(await _get(world, ORDERS + "/export", "admin_a"))
    assert orders.rows[0][7] == "'=EVIL()" and orders.formulas == 0
    accounts = _read(await _get(world, ACCOUNTS + "/export", "admin_a"))
    assert {r[2] for r in accounts.rows[1:]} == {"Admin", "Agent", "'=EVIL()"}


# ---------------------------------------------------------------------------
# Evento de seguridad, limite por usuario, generacion fuera del bucle
# ---------------------------------------------------------------------------

async def test_data_exported_event_has_who_what_how_many_and_ip_but_no_content(world, ledger):
    secret = "palabra-secreta-del-filtro"
    await _get(world, ORDERS + "/export", "agent_a", q=secret)  # sin filas, pero se genero
    await _get(world, ORDERS + "/export", "admin_a", q="cafe", status="pending")
    await _get(world, ENTRIES + "/export", "agent_a", q="bono")
    await _get(world, ACCOUNTS + "/export", "admin_a")
    events = await _events(world)
    assert len(events) == 4
    assert {e["severity"] for e in events} == {"info"} and {e["project_id"] for e in events} == {"proj-a"}
    assert all(e["ip"] for e in events)
    by_user = [(e["payload"]["user_id"], e["payload"]["resource"], e["payload"]["rows"]) for e in events]
    assert by_user == [
        ("agent_a", "orders", 0), ("admin_a", "orders", 1), ("agent_a", "wallet_entries", 1), ("admin_a", "wallet_accounts", 4),
    ]
    assert all(set(e["payload"]) == {"user_id", "resource", "rows"} for e in events)
    raw = json.dumps(await world.sql("SELECT * FROM security_events"))
    assert secret not in raw and "cafe" not in raw.lower().replace("cafe con leche", "") and "bono" not in raw.lower()
    assert "Cafe con leche" not in raw and "Bono de mayo" not in raw


async def test_no_event_when_nothing_was_generated(world, ledger, monkeypatch):
    await _get(world, ORDERS + "/export", "agent_a", priority="bogus")  # 400
    await _get(world, ORDERS + "/export", "client_ana")  # 403
    await world.ac.get(ORDERS + "/export")  # 401
    await _get(world, ENTRIES + "/export", "agent_a", user_id="client_ana")  # 404
    monkeypatch.setattr(exports, "MAX_EXPORT_ROWS", 1)
    await _get(world, ORDERS + "/export", "agent_a")  # 422
    assert await _events(world) == []


async def test_a_generator_failure_is_a_controlled_500_without_event(world, data, monkeypatch):
    def broken(*_args):
        raise RuntimeError("boom con /ruta/secreta")

    monkeypatch.setattr(exports, "build_orders_file", broken)
    resp = await _get(world, ORDERS + "/export", "agent_a")
    assert resp.status_code == 500
    assert resp.json() == {"error": {"code": "INTERNAL_ERROR"}}
    assert "boom" not in resp.text and "secreta" not in resp.text
    assert await _events(world) == []


async def test_the_file_is_built_outside_the_event_loop(world, data, monkeypatch):
    calls: List[str] = []
    real = exports.run_in_threadpool

    async def spy(func, *args):
        calls.append(getattr(func, "__name__", "?"))
        return await real(func, *args)

    monkeypatch.setattr(exports, "run_in_threadpool", spy)
    assert (await _get(world, ORDERS + "/export", "agent_a")).status_code == 200
    assert calls == ["build_orders_file"]


async def test_export_rate_limit_per_user(world, data):
    for _ in range(10):
        assert (await _get(world, ORDERS + "/export", "agent_a")).status_code == 200
    blocked = await _get(world, ORDERS + "/export", "agent_a")
    assert blocked.status_code == 429
    assert blocked.json() == {"error": {"code": "RATE_LIMITED"}}
    assert blocked.headers["retry-after"] == "60"
    # El tope es por usuario y compartido entre los tres recursos: otro usuario sigue exportando
    assert (await _get(world, ENTRIES + "/export", "agent_a")).status_code == 429
    assert (await _get(world, ORDERS + "/export", "admin_a")).status_code == 200
    assert (await _get(world, ACCOUNTS + "/export", "admin_a")).status_code == 200
    assert len(await _events(world)) == 12  # 10 + 2, ninguno de los bloqueados


async def test_rate_limit_window_releases(world, data):
    for _ in range(10):
        await _get(world, ORDERS + "/export", "agent_a")
    assert (await _get(world, ORDERS + "/export", "agent_a")).status_code == 429
    rate_limit._buckets.clear()
    assert (await _get(world, ORDERS + "/export", "agent_a")).status_code == 200
