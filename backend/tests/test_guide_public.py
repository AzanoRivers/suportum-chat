"""Paginas publicas /guide y /guide-ai: contenido de ingreso de pagos, idiomas, JSON valido y sin em dash."""
import json
import re

import pytest

from app.guide import get_guide
from app.guide_ai import get_guide_ai

NEW_CODES = ["SERVER_KEY_IN_BROWSER", "IP_NOT_ALLOWED", "PAYMENT_NOT_CONFIRMED", "IDEMPOTENCY_CONFLICT", "LIMIT_REACHED"]
EM_DASH = chr(0x2014)


@pytest.fixture(scope="module")
def page() -> str:
    resp = get_guide()
    assert resp.status_code == 200
    return resp.body.decode("utf-8")


@pytest.fixture(scope="module")
def ai() -> dict:
    resp = get_guide_ai()
    assert resp.status_code == 200
    return json.loads(resp.body)


@pytest.mark.parametrize("lang", ["en", "es"])
@pytest.mark.parametrize("section", ["quickstart", "pay-overview", "pay-flow", "pay-keys", "pay-contract", "pay-ids",
                                      "pay-response", "pay-lookup", "pay-examples", "pay-business", "pay-errors",
                                      "pay-troubleshooting", "pay-limits", "pay-best", "glossary"])
def test_html_has_payment_sections_in_each_language(page: str, lang: str, section: str):
    assert 'id="%s-%s"' % (lang, section) in page


def test_html_mentions_core_contract_and_no_leftovers(page: str):
    for needle in ["payment.id", "Idempotency-Key", "ORD-", "SERVER_KEY_IN_BROWSER", "PAYMENT_ID_REPEATED", "IDEMPOTENCY_CONFLICT"]:
        assert needle in page
    assert "__GUIDE" not in page
    assert "external_ref" not in page
    assert "transaction_id" not in page


def test_html_is_self_contained(page: str):
    assert not re.search(r'(src|href)="https?://(?!chat\.azanolabs\.com)', page)
    assert "<link " not in page


def test_no_em_dash_anywhere(page: str, ai: dict):
    assert EM_DASH not in page and "&mdash;" not in page and "&#8212;" not in page
    assert EM_DASH not in json.dumps(ai, ensure_ascii=False)


def test_ai_json_has_intake_endpoints(ai: dict):
    entries = ai["endpoints"]["integrations"]
    pairs = {(e["method"], e["path"]) for e in entries}
    base = "/api/v1/integrations/orders"
    assert ("POST", base) in pairs
    assert ("GET", base + "/{order_id}") in pairs
    assert ("GET", base + "?payment_id={payment_id}") in pairs
    assert ("POST", "/api/v1/integrations/keys") in pairs
    assert ("DELETE", "/api/v1/integrations/keys/{id}") in pairs


def test_ai_json_typed_fields(ai: dict):
    post = next(e for e in ai["endpoints"]["integrations"] if e["method"] == "POST" and e["path"].endswith("/orders"))
    fields = {f["path"]: f for f in post["body_fields"]}
    for path in ["payment.id", "payment.status", "payment.amount", "payment.currency", "customer.email", "type", "title"]:
        assert fields[path]["required"] is True
        assert fields[path]["type"] and fields[path]["constraints"]
    assert fields["external_order_id"]["required"] is False
    assert "payment.transaction_id" not in fields
    assert "external_ref" not in fields
    assert any(h["name"] == "Idempotency-Key" for h in post["headers"])


def test_ai_json_errors_and_rules(ai: dict):
    for code in NEW_CODES:
        assert code in ai["error_codes"]
        assert ai["error_codes"][code]["solution"]
    pay = ai["payments_integration"]
    assert {e["code"] for e in pay["errors"]} >= set(NEW_CODES)
    assert pay["security_rules"] and pay["flow"] and pay["glossary"]
    assert "PAYMENT_ID_REPEATED" in json.dumps(pay)


def test_register_errors_not_polluted(ai: dict):
    reg = next(e for e in ai["endpoints"]["auth"] if e["path"] == "/api/v1/auth/register")
    assert set(reg["errors"]) == {"RATE_LIMITED", "CAPTCHA_INVALID"}


# ---------------------------------------------------------------------------
# Correcciones de revision (D1 a D14, A1, B3, B4)
# ---------------------------------------------------------------------------

def _visible(markup: str) -> str:
    markup = re.sub(r"<(script|style)\b.*?</\1>", " ", markup, flags=re.S)
    markup = re.sub(r"<code>.*?</code>|<pre\b.*?</pre>", " ", markup, flags=re.S)
    return re.sub(r"<[^>]+>|&[a-zA-Z]+;|&#x?[0-9a-fA-F]+;", " ", markup)


def _lang(page: str, lang: str) -> str:
    start = page.index('id="lang-%s"' % lang)
    other = page.index('id="lang-es"') if lang == "en" else len(page)
    return page[start:other] if lang == "en" else page[start:]


def _luminance(color: str) -> float:
    channels = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def _ratio(a: str, b: str) -> float:
    hi, lo = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def _theme_vars(css: str, start: str, end: str) -> dict:
    return dict(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})", css[css.index(start):css.index(end)]))


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_theme_text_colors_meet_wcag_aa(theme: str):
    from app.guide_assets import CSS

    if theme == "light":
        colors = _theme_vars(CSS, ":root {", ':root[data-theme="dark"]')
    else:
        colors = _theme_vars(CSS, ':root[data-theme="dark"]', "*, *::before")
    backgrounds = ["bg", "surface", "surface-2", "accent-soft", "cyan-soft", "code-bg", "hero-from", "hero-via", "hero-to"]
    pairs = [(fg, bg) for fg in ("text", "muted", "heading", "accent", "accent-strong", "cyan", "code-text") for bg in backgrounds]
    pairs += [("on-accent", "accent"), ("on-accent", "accent-strong")]
    pairs += [(k + "-fg", k + "-bg") for k in ("get", "post", "patch", "delete", "req", "opt")]
    pairs += [("c-%s-fg" % k, "c-%s-bg" % k) for k in ("important", "security", "tip", "info")]
    failing = [(fg, bg, round(_ratio(colors[fg], colors[bg]), 2)) for fg, bg in pairs
               if fg in colors and bg in colors and _ratio(colors[fg], colors[bg]) < 4.5]
    assert failing == []


def _quickstart(page: str, lang: str) -> str:
    block = _lang(page, lang)
    return block[block.index('id="%s-quickstart"' % lang):block.index('id="%s-pay-overview"' % lang)]


def test_quickstart_installs_the_widget_before_asking_for_the_api_key(page: str):
    for lang in ("en", "es"):
        quick = _quickstart(page, lang)
        no_key = quick.index("apiUrl=&quot;https://chat.azanolabs.com&quot; /&gt;")
        with_key = quick.index("apiKey=&quot;sproj_...&quot;")
        assert no_key < with_key < quick.index("SUPORTUM_SECRET_KEY")


def test_quickstart_has_powershell_and_the_shell_history_warning(page: str):
    for lang in ("en", "es"):
        quick = _quickstart(page, lang)
        assert "$env:SUPORTUM_SECRET_KEY" in quick and "Invoke-RestMethod" in quick
        assert "HistorySavePath" in quick


def test_invalid_transition_is_documented_as_400(page: str, ai: dict):
    assert ai["error_codes"]["INVALID_TRANSITION"]["http"] == 400
    assert not re.search(r"INVALID_TRANSITION</code></td><td>422", page)
    assert len(re.findall(r"INVALID_TRANSITION</code></td><td>400", page)) == 2


def test_orders_list_documents_the_real_parameters_and_delete(page: str, ai: dict):
    listing = next(e for e in ai["endpoints"]["orders"] if e["method"] == "GET" and e["path"] == "/api/v1/orders")
    assert set(listing["query_params"]) == {
        "status", "type", "priority", "assignment", "source", "agent_id", "client_id", "q", "payment_state", "sort", "dir", "limit",
        "offset",
    }
    assert "500" in listing["query_params"]["limit"] and "200" in listing["query_params"]["limit"]
    assert set(listing["response"]) == {"orders", "total", "limit", "offset", "counts", "types"}
    claim = next(e for e in ai["endpoints"]["orders"] if e["method"] == "POST" and e["path"] == "/api/v1/orders/claim")
    assert set(claim["body"]) == {"reference", "payment_id"} and "NOT_FOUND" in claim["errors"][0]
    assert any(e["method"] == "DELETE" and e["path"] == "/api/v1/orders/{order_id}" for e in ai["endpoints"]["orders"])
    for lang in ("en", "es"):
        block = _lang(page, lang)
        orders = block[block.index('id="%s-orders"' % lang):]
        orders = orders[:orders.index("</section>")]
        assert "<code>offset</code>" in orders and "<code>page</code>" not in orders
        assert "DELETE</span>" in orders


def test_svg_marker_ids_and_all_ids_are_unique(page: str):
    ids = re.findall(r'\bid="([^"]+)"', page)
    duplicated = sorted({i for i in ids if ids.count(i) > 1})
    assert duplicated == []
    assert {"ar-en", "ar-es", "arh-en", "arh-es"} <= set(ids)
    assert "url(#ar)" not in page and "url(#arh)" not in page


def test_accessibility_fixes(page: str):
    assert 'aria-label="Theme / Tema"' not in page
    for tablist in re.findall(r'<div class="tablist" role="tablist">(.*?)</div>', page, re.S):
        assert "copy-btn" not in tablist
    assert "<pre>" not in page and "<pre " in page
    for pre in re.findall(r"<pre\b[^>]*>", page):
        assert 'tabindex="0"' in pre and 'role="region"' in pre and "aria-label=" in pre
    assert '<div class="table-wrap">' not in page
    for wrap in re.findall(r'<div class="table-wrap"[^>]*>', page):
        assert 'tabindex="0"' in wrap and 'role="region"' in wrap and "aria-label=" in wrap


def test_pages_are_built_once_and_ids_are_deterministic():
    first, second = get_guide(), get_guide()
    assert first.body == second.body
    from app import guide as guide_module

    assert guide_module._render_page() == first.body.decode("utf-8")  # reconstruir da lo mismo: ids estables
    assert get_guide_ai().body == get_guide_ai().body
    assert get_guide_ai().media_type == "application/json"
    ids = re.findall(r'id="(cb-[a-z]{2}-\d+)-t-', first.body.decode("utf-8"))
    assert ids and ids[0].startswith("cb-en-")


def test_spanish_text_carries_its_accents(page: str):
    text = _visible(_lang(page, "es"))
    missing = ["codigo", "peticion", "ordenes", "funcion", "sesion", "limites", "maximo", "publica", "configuracion",
               "integracion", "numero", "practicas", "produccion", "proposito", "verificacion", "contrasena", "tamano"]
    found = [w for w in missing if re.search(r"\b%s\b" % w, text, re.I)]
    assert found == []
    assert "Cómo funciona" in text and "Órdenes" in text and "Guía" in text


def test_spanish_uses_a_single_register(page: str):
    text = _visible(_lang(page, "es"))
    for voseo in ["consultá", "abrí", "enviá", "creá", "iniciá", "mirá", "copiá", "tenés", "podés"]:
        assert voseo not in text
    assert not re.search(r"sos", text)


def test_no_claim_that_orders_link_to_a_chat_account(page: str, ai: dict):
    blob = json.dumps(ai, ensure_ascii=False)
    for stale in ["links client_id by email", "matching active client", "linked to it (", "is linked to that account"]:
        assert stale not in blob and stale not in page
    assert ai["payments_integration"]["buyers"]["always_guest"]


def test_documents_due_at_formats_content_type_and_deleted_idempotency_key(page: str, ai: dict):
    pay = ai["payments_integration"]
    fields = {f["path"]: f for f in pay["request_fields"]}
    assert "YYYY-MM-DDTHH:MM:SS" in fields["due_at"]["constraints"] and "+00:00" in fields["due_at"]["constraints"]
    content_type = next(h for h in pay["request_headers"] if h["name"] == "Content-Type")
    assert content_type["required"] is False and "text/plain" in content_type["description"]
    assert "deleted_order" in pay["idempotency_and_warnings"]
    assert "YYYY-MM-DDTHH:MM:SS" in page and "queda libre" in page


def test_payment_id_repeated_is_documented_as_response_plus_staff_notice(ai: dict):
    text = ai["payments_integration"]["idempotency_and_warnings"]["repeated_payment_id"]
    assert "POST response" in text and "computed by the frontend" in text


def test_code_examples_check_the_status_before_parsing_json():
    from app import guide_payments as gp

    assert "json().catch" in gp.CREATE_NODE and gp.CREATE_NODE.index("catch {") < gp.CREATE_NODE.index("json().catch")
    assert "except ValueError" in gp.CREATE_PYTHON and "requests.RequestException" in gp.CREATE_PYTHON
    assert "$body === false" in gp.CREATE_PHP and "is_array($data)" in gp.CREATE_PHP
    assert "502" in gp.LOOKUP_NODE and "502" in gp.LOOKUP_PYTHON
    assert "$status !== 200" in gp.LOOKUP_PHP and "is_array($data)" in gp.LOOKUP_PHP
