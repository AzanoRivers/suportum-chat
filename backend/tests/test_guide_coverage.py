"""Guardian de cobertura de las guias: cada ruta, evento de socket y tipo de evento de seguridad del codigo
tiene que estar documentado en /guide-ai (JSON) y en /guide (HTML, en ingles y en espanol).

Si este archivo falla, alguien agrego, renombro o borro una ruta o un evento sin tocar las guias.
Se arregla en `app/guide_ai.py` (JSON), `app/guide_reference.py` y `app/guide_payments.py` (HTML),
nunca ajustando las listas de excepciones de abajo para esconder un hueco real.
"""
import json
import re
from pathlib import Path
from typing import Any, Dict, Set, Tuple

import pytest

from app.core import security_events
from app.guide import get_guide
from app.guide_ai import get_guide_ai
from app.main import app

APP_DIR = Path(__file__).resolve().parent.parent / "app"

# Eventos que el cliente nunca ve como tales: el ciclo de vida de la conexion se documenta en "connection".
SOCKET_LIFECYCLE = {"connect", "disconnect"}


def _norm(path: str) -> str:
    """Quita query y reemplaza cada {param} por {} para comparar sin importar el nombre del parametro."""
    path = path.replace("&lt;", "{").replace("&gt;", "}")
    return re.sub(r"\{[^}]*\}", "{}", path.split("?")[0])


def _registered_routes() -> Set[Tuple[str, str]]:
    found: Set[Tuple[str, str]] = set()
    for route in app.routes:
        path = getattr(route, "path", None)
        methods = getattr(route, "methods", None)
        if not path or not methods or not path.startswith("/api/v1"):
            continue
        for method in methods:
            if method not in ("HEAD", "OPTIONS"):
                found.add((method, _norm(path)))
    return found


def _walk_endpoints(node: Any, out: Set[Tuple[str, str]]) -> None:
    if isinstance(node, dict):
        method = node.get("method")
        path = node.get("path")
        if isinstance(method, str) and isinstance(path, str) and path.startswith("/api/v1"):
            out.add((method, _norm(path)))
        for value in node.values():
            _walk_endpoints(value, out)
    elif isinstance(node, list):
        for item in node:
            _walk_endpoints(item, out)


def _html_routes(page: str, lang: str) -> Set[Tuple[str, str]]:
    """Rutas dibujadas como tarjeta de endpoint dentro de las secciones de un idioma."""
    start = page.index('id="%s-quickstart"' % lang)
    other = "es" if lang == "en" else "en"
    end = page.find('id="%s-quickstart"' % other, start)
    chunk = page[start:end] if end != -1 else page[start:]
    found: Set[Tuple[str, str]] = set()
    pattern = r'<span class="method \w+">(\w+)</span>\s*<span class="path">([^<]*)</span>'
    for m in re.finditer(pattern, chunk):
        found.add((m.group(1), _norm(m.group(2))))
    # Las secciones de integracion de pagos listan las rutas como `<code>METODO /api/v1/...</code>` en tablas.
    inline = r"<code>(GET|POST|PUT|PATCH|DELETE) (/api/v1/[^<\s]+)</code>"
    for m in re.finditer(inline, chunk):
        found.add((m.group(1), _norm(m.group(2))))
    return found


def _source_events() -> Tuple[Set[str], Set[str]]:
    """Eventos que el servidor escucha (`@sio.on`) y eventos que emite (`emit("...")`), leidos del codigo."""
    listened: Set[str] = set()
    emitted: Set[str] = set()
    for path in APP_DIR.rglob("*.py"):
        if path.name.startswith("guide"):
            continue
        text = path.read_text(encoding="utf-8")
        listened.update(re.findall(r'@sio\.on\(\s*"([^"]+)"', text))
        emitted.update(re.findall(r'emit\(\s*"([^"]+)"', text))
    return listened, emitted


@pytest.fixture(scope="module")
def guide_ai() -> Dict[str, Any]:
    resp = get_guide_ai()
    assert resp.status_code == 200
    return json.loads(resp.body)


@pytest.fixture(scope="module")
def guide_page() -> str:
    return get_guide().body.decode("utf-8")


def test_sanity_routes_were_found():
    # Si la app cambia de forma y deja de exponer rutas, el resto de los tests pasaria en vacio.
    assert len(_registered_routes()) > 50


def test_every_registered_route_is_in_guide_ai_json(guide_ai: Dict[str, Any]):
    documented: Set[Tuple[str, str]] = set()
    _walk_endpoints(guide_ai, documented)
    missing = sorted(_registered_routes() - documented, key=lambda t: (t[1], t[0]))
    assert not missing, "rutas sin documentar en /guide-ai: %s" % missing


def test_guide_ai_json_has_no_stale_routes(guide_ai: Dict[str, Any]):
    documented: Set[Tuple[str, str]] = set()
    _walk_endpoints(guide_ai, documented)
    stale = sorted(documented - _registered_routes(), key=lambda t: (t[1], t[0]))
    assert not stale, "rutas documentadas en /guide-ai que ya no existen: %s" % stale


@pytest.mark.parametrize("lang", ["en", "es"])
def test_every_registered_route_is_in_guide_html(guide_page: str, lang: str):
    missing = sorted(_registered_routes() - _html_routes(guide_page, lang), key=lambda t: (t[1], t[0]))
    assert not missing, "rutas sin documentar en /guide (%s): %s" % (lang, missing)


@pytest.mark.parametrize("lang", ["en", "es"])
def test_guide_html_has_no_stale_routes(guide_page: str, lang: str):
    stale = sorted(_html_routes(guide_page, lang) - _registered_routes(), key=lambda t: (t[1], t[0]))
    assert not stale, "rutas documentadas en /guide (%s) que ya no existen: %s" % (lang, stale)


def test_socket_events_are_in_guide_ai_json(guide_ai: Dict[str, Any]):
    listened, emitted = _source_events()
    assert listened and emitted, "no se encontraron eventos de socket en el codigo"
    sockets = guide_ai["socketio"]
    client_events = {e["event"] for e in sockets["client_to_server"]}
    server_events = {e["event"] for e in sockets["server_to_client"]}
    assert not ((listened - SOCKET_LIFECYCLE) - client_events), "eventos que el servidor escucha y no estan en client_to_server"
    assert not (emitted - server_events), "eventos que el servidor emite y no estan en server_to_client"
    assert not (client_events - listened), "eventos documentados que el servidor ya no escucha"
    assert not (server_events - emitted), "eventos documentados que el servidor ya no emite"


@pytest.mark.parametrize("lang", ["en", "es"])
def test_socket_events_are_in_guide_html(guide_page: str, lang: str):
    listened, emitted = _source_events()
    start = guide_page.index('id="%s-socketio"' % lang)
    end = guide_page.find('id="%s-' % lang, start + 10)
    chunk = guide_page[start:end]
    rows = set(re.findall(r"<tr><td><code>([a-z_:]+)</code></td>", chunk))
    missing = sorted(((listened - SOCKET_LIFECYCLE) | emitted) - rows)
    assert not missing, "eventos sin fila en /guide (%s): %s" % (lang, missing)


def test_security_event_kinds_are_documented(guide_ai: Dict[str, Any], guide_page: str):
    kinds = {value for name, value in vars(security_events).items() if name.startswith("KIND_") and isinstance(value, str)}
    assert len(kinds) >= 15
    documented = {k["kind"] for k in guide_ai["security_events"]["kinds"]}
    assert not (kinds - documented), "tipos de evento de seguridad sin documentar en /guide-ai"
    assert not (documented - kinds), "tipos documentados que el codigo ya no define"
    for kind in kinds:
        assert kind in guide_page, "el tipo %s no aparece en /guide" % kind


def test_rate_limit_catalog_has_one_entry_per_key(guide_ai: Dict[str, Any]):
    entries = guide_ai["rate_limits"]["limits"]
    keys = [e["key"] for e in entries]
    assert len(keys) == len(set(keys)), "claves repetidas en el catalogo de limites"
    for entry in entries:
        for field in ("key", "applies_to", "cap", "window_seconds", "scope", "retry_after"):
            assert field in entry, "falta %s en el limite %s" % (field, entry.get("key"))


def test_project_settings_catalog_is_complete(guide_ai: Dict[str, Any]):
    block = guide_ai["project_settings"]
    keys = {k["key"] for k in block["keys"]}
    assert {"theme", "button_label", "position", "button_style", "home_title", "role_names", "wallet_currency", "logo_url", "language"} <= keys
    for entry in block["keys"]:
        for field in ("type", "format", "validation", "error", "visibility", "changed_by"):
            assert field in entry, "falta %s en el ajuste %s" % (field, entry["key"])


@pytest.mark.parametrize("lang", ["en", "es"])
@pytest.mark.parametrize("section", ["settings", "rate-limits", "security-events", "operations"])
def test_new_catalog_sections_have_a_menu_entry(guide_page: str, lang: str, section: str):
    assert 'id="%s-%s"' % (lang, section) in guide_page
    assert 'href="#%s-%s"' % (lang, section) in guide_page
