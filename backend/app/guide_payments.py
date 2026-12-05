"""
Capitulos de /guide para quien integra Suportum: "Empezar en 5 minutos" y "Recibir pagos" (ingreso de ordenes), en ingles y
espanol. Cada seccion responde primero "para que sirve" y luego da el detalle. Los ejemplos de codigo son los mismos para
ambos idiomas; el texto va en pares (en, es) con el helper `t`.
"""
import html
from typing import Dict, List, Optional, Tuple

BASE_URL = "https://chat.azanolabs.com"
Section = Tuple[str, str, str]  # (id, titulo del indice, html)

_counters: Dict[str, int] = {}


def _reset_ids(lang: str) -> None:
    """Cada capitulo reinicia su contador: los ids de las pestanas salen siempre iguales (y distintos entre idiomas)."""
    _counters[lang] = 0


def _next_id(lang: str) -> str:
    _counters[lang] = _counters.get(lang, 0) + 1
    return "cb-%s-%d" % (lang, _counters[lang])


# ---------------------------------------------------------------------------
# Ejemplos de codigo (compartidos por ambos idiomas)
# ---------------------------------------------------------------------------

CREATE_CURL = """curl -X POST https://chat.azanolabs.com/api/v1/integrations/orders \\
  -H "Authorization: Bearer $SUPORTUM_SECRET_KEY" \\
  -H "Idempotency-Key: 6f1c2f0e-8a47-4d65-9a3c-2b9d1c0f7e11" \\
  -H "Content-Type: application/json" \\
  -d '{
    "type": "clothing",
    "title": "Black hoodie, size M",
    "external_order_id": "ORD-10042",
    "customer": { "email": "ana@mail.com", "name": "Ana Perez" },
    "payment": { "id": "ch_3Nx", "status": "paid", "amount": 59.90, "currency": "USD", "provider": "stripe" }
  }'"""

CREATE_NODE = """import { randomUUID } from "node:crypto";

// Run this on your BACKEND, only after the payment is confirmed
export async function sendOrderToSuportum(order) {
  let res;
  try {
    res = await fetch("https://chat.azanolabs.com/api/v1/integrations/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.SUPORTUM_SECRET_KEY}`,
        "Idempotency-Key": order.suportumKey ?? randomUUID(), // store it with the order so a retry reuses it
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "clothing",
        title: order.title,
        external_order_id: order.number,
        customer: { email: order.email, name: order.customerName },
        payment: { id: order.chargeId, status: "paid", amount: order.total, currency: "USD", provider: "stripe" },
      }),
    });
  } catch {
    return { ok: false, retry: true, code: "NETWORK_ERROR" }; // no answer: retry with the same Idempotency-Key
  }
  // Check the status BEFORE parsing: a 502 or 504 from a proxy answers HTML, not JSON
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // data.error.code tells you why. Retry only on 429 and 5xx
    return { ok: false, status: res.status, code: data?.error?.code ?? "UNKNOWN", retry: res.status === 429 || res.status >= 500 };
  }
  if (!data?.order) return { ok: false, status: res.status, code: "BAD_RESPONSE", retry: true };
  return { ok: true, order: data.order, duplicate: data.duplicate, warnings: data.warnings };
}"""

CREATE_PYTHON = """import os
import uuid
import requests


def send_order_to_suportum(order: dict) -> dict:
    # Run this on your BACKEND, only after the payment is confirmed
    try:
        response = requests.post(
            "https://chat.azanolabs.com/api/v1/integrations/orders",
            headers={
                "Authorization": "Bearer " + os.environ["SUPORTUM_SECRET_KEY"],
                "Idempotency-Key": order.get("suportum_key") or str(uuid.uuid4()),
            },
            json={
                "type": "web-development",
                "title": order["title"],
                "external_order_id": order["number"],
                "customer": {"email": order["email"], "name": order["name"]},
                "payment": {"id": order["charge_id"], "status": "paid", "amount": order["total"], "currency": "USD"},
            },
            timeout=10,
        )
    except requests.RequestException:
        return {"ok": False, "retry": True, "code": "NETWORK_ERROR"}  # no answer: retry with the same Idempotency-Key

    # Check the status BEFORE parsing: a 502 or 504 from a proxy answers HTML, not JSON
    try:
        data = response.json()
    except ValueError:
        data = {}
    if response.status_code >= 400:
        code = (data.get("error") or {}).get("code") if isinstance(data, dict) else None
        return {"ok": False, "status": response.status_code, "code": code or "UNKNOWN",
                "retry": response.status_code == 429 or response.status_code >= 500}
    if not isinstance(data, dict) or "order" not in data:
        return {"ok": False, "status": response.status_code, "code": "BAD_RESPONSE", "retry": True}
    return {"ok": True, "order": data["order"], "duplicate": data.get("duplicate"), "warnings": data.get("warnings", [])}"""

CREATE_PHP = """<?php
// Run this on your BACKEND, only after the payment is confirmed
function sendOrderToSuportum(array $order): array {
    $payload = json_encode([
        "type" => "boosting",
        "title" => $order["title"],
        "customer" => ["email" => $order["email"]],
        "payment" => ["id" => $order["chargeId"], "status" => "paid", "amount" => $order["total"], "currency" => "USD"],
    ]);
    $ch = curl_init("https://chat.azanolabs.com/api/v1/integrations/orders");
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $payload,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 10,
        CURLOPT_HTTPHEADER => [
            "Authorization: Bearer " . getenv("SUPORTUM_SECRET_KEY"),
            "Idempotency-Key: " . ($order["suportumKey"] ?? bin2hex(random_bytes(16))),
            "Content-Type: application/json",
        ],
    ]);
    $body = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($body === false || $status === 0) {
        return ["ok" => false, "retry" => true, "code" => "NETWORK_ERROR"]; // no answer: retry with the same Idempotency-Key
    }
    // Check the status BEFORE using the body: a 502 or 504 from a proxy answers HTML, not JSON
    $data = json_decode($body, true); // null when it is not JSON
    if ($status >= 400 || !is_array($data)) {
        $code = is_array($data) ? ($data["error"]["code"] ?? "UNKNOWN") : "BAD_RESPONSE";
        return ["ok" => false, "status" => $status, "code" => $code, "retry" => $status === 429 || $status >= 500];
    }
    return ["ok" => true, "order" => $data["order"], "duplicate" => $data["duplicate"], "warnings" => $data["warnings"]];
}"""

LOOKUP_CURL = """# By Suportum id (uuid) or by the short reference ORD-XXXXXXXX
curl https://chat.azanolabs.com/api/v1/integrations/orders/9b1f0c52-3d1e-4c8a-9f10-5a7e2d6b8c41 \\
  -H "Authorization: Bearer $SUPORTUM_SECRET_KEY"

# By YOUR payment id (may return several orders, up to 50)
curl "https://chat.azanolabs.com/api/v1/integrations/orders?payment_id=ch_3Nx" \\
  -H "Authorization: Bearer $SUPORTUM_SECRET_KEY\""""

LOOKUP_NODE = """const base = "https://chat.azanolabs.com/api/v1/integrations/orders";
const headers = { Authorization: `Bearer ${process.env.SUPORTUM_SECRET_KEY}` };

async function suportumGet(url) {
  const res = await fetch(url, { headers });
  const data = await res.json().catch(() => null); // a 502 or 504 from a proxy answers HTML
  return res.ok && data ? data : null; // null: not found, an error or no JSON. Retry only on 429 and 5xx
}

// By Suportum id (uuid) or by the short reference ORD-XXXXXXXX
const one = await suportumGet(`${base}/${orderId}`);
console.log(one?.order?.status); // pending, active, taken, completed, settled or cancelled

// By YOUR payment id (may return several orders, up to 50)
const many = await suportumGet(`${base}?payment_id=${encodeURIComponent(chargeId)}`);
console.log(many?.orders?.length);"""

LOOKUP_PYTHON = """import os
import requests

BASE = "https://chat.azanolabs.com/api/v1/integrations/orders"
HEADERS = {"Authorization": "Bearer " + os.environ["SUPORTUM_SECRET_KEY"]}


def suportum_get(url: str, params: dict = None):
    response = requests.get(url, params=params, headers=HEADERS, timeout=10)
    if response.status_code != 200:  # check the status BEFORE parsing: a 502 or 504 from a proxy answers HTML
        return None  # not found or an error. Retry only on 429 and 5xx
    try:
        return response.json()
    except ValueError:
        return None


# By Suportum id (uuid) or by the short reference ORD-XXXXXXXX
one = suportum_get(BASE + "/" + order_id)
print(one["order"]["status"] if one else None)  # pending, active, taken, completed, settled or cancelled

# By YOUR payment id (may return several orders, up to 50)
many = suportum_get(BASE, {"payment_id": charge_id})
print(len(many["orders"]) if many else 0)"""

LOOKUP_PHP = """<?php
function suportumGet(string $url): ?array {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 10,
        CURLOPT_HTTPHEADER => ["Authorization: Bearer " . getenv("SUPORTUM_SECRET_KEY")],
    ]);
    $body = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($body === false || $status !== 200) {
        return null; // not found, an error or no answer. Retry only on 429 and 5xx
    }
    $data = json_decode($body, true); // null when it is not JSON
    return is_array($data) ? $data : null;
}

$base = "https://chat.azanolabs.com/api/v1/integrations/orders";
$one = suportumGet($base . "/" . $orderId);                              // by Suportum id or ORD-XXXXXXXX
$many = suportumGet($base . "?payment_id=" . urlencode($chargeId));      // by YOUR payment id"""

KEYS_CURL = """# Needs the admin access token of the widget session (not a server key)
curl -X POST https://chat.azanolabs.com/api/v1/integrations/keys \\
  -H "Authorization: Bearer $ADMIN_ACCESS_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{ "label": "Web shop", "allowed_ips": ["203.0.113.10"] }'"""

WIDGET_FIRST_TSX = """import { SuportumChat } from "suportum-chat";

export default function App() {
  return (
    <>
      {/* ...your app... */}
      {/* No apiKey yet: the first time it opens the setup wizard */}
      <SuportumChat apiUrl="https://chat.azanolabs.com" />
    </>
  );
}"""

WIDGET_TSX = """import { SuportumChat } from "suportum-chat";

export default function App() {
  return (
    <>
      {/* ...your app... */}
      <SuportumChat apiUrl="https://chat.azanolabs.com" apiKey="sproj_..." />
    </>
  );
}"""

FIRST_ORDER_BASH = """export SUPORTUM_SECRET_KEY="sk_live_paste_your_key_here"

curl -X POST https://chat.azanolabs.com/api/v1/integrations/orders \\
  -H "Authorization: Bearer $SUPORTUM_SECRET_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "type": "test",
    "title": "My first paid order",
    "customer": { "email": "me@mail.com", "name": "Me" },
    "payment": { "id": "test-0001", "status": "paid", "amount": 10, "currency": "USD" }
  }'"""

FIRST_ORDER_POWERSHELL = """$env:SUPORTUM_SECRET_KEY = "sk_live_paste_your_key_here"

$body = @{
  type = "test"
  title = "My first paid order"
  customer = @{ email = "me@mail.com"; name = "Me" }
  payment = @{ id = "test-0001"; status = "paid"; amount = 10; currency = "USD" }
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Method Post -Uri "https://chat.azanolabs.com/api/v1/integrations/orders" `
  -Headers @{ Authorization = "Bearer $env:SUPORTUM_SECRET_KEY" } `
  -ContentType "application/json" -Body $body"""

RESP_CREATED = """{
  "order": {
    "id": "9b1f0c52-3d1e-4c8a-9f10-5a7e2d6b8c41",
    "project_id": "2c7d9a64-5e0b-4f3a-8d21-7b6a9c4e1f05",
    "type": "clothing",
    "title": "Black hoodie, size M",
    "details": {
      "reference": "ORD-9B1F0C52",
      "amount": 59.9,
      "currency": "USD",
      "priority": "normal",
      "payment": { "id": "ch_3Nx", "provider": "stripe", "status": "paid" }
    },
    "status": "pending",
    "client_id": null,
    "client_name": "Ana Perez",
    "agent_id": null,
    "agent_name": null,
    "created_at": "2026-12-02T15:04:05Z",
    "updated_at": "2026-12-02T15:04:05Z",
    "source": "api",
    "reference": "ORD-9B1F0C52",
    "payment_id": "ch_3Nx",
    "external_order_id": "ORD-10042",
    "customer_email": "ana@mail.com"
  },
  "duplicate": false,
  "warnings": []
}"""

RESP_REPEATED = """{ "order": { "id": "..." }, "duplicate": false, "warnings": ["PAYMENT_ID_REPEATED"] }"""
RESP_DUPLICATE = """{ "order": { "id": "..." }, "duplicate": true, "warnings": [] }"""
RESP_ERROR = """{ "error": { "code": "PAYMENT_NOT_CONFIRMED" } }"""

BIZ_CLOTHING = """{
  "type": "clothing",
  "title": "Order ORD-10042: 2 items",
  "external_order_id": "ORD-10042",
  "customer": { "email": "ana@mail.com", "name": "Ana Perez", "external_id": "cust_881" },
  "payment": { "id": "ch_3Nx", "status": "paid", "amount": 89.80, "currency": "USD", "provider": "stripe" },
  "priority": "normal",
  "items": [
    { "sku": "HOOD-BLK-M", "name": "Black hoodie, size M", "quantity": 1, "unit_amount": 59.90 },
    { "sku": "CAP-RED", "name": "Red cap", "quantity": 1, "unit_amount": 29.90 }
  ],
  "details": { "shipping_method": "express", "address_city": "Buenos Aires", "gift": true }
}"""

BIZ_PROGRAMMING = """{
  "type": "web-development",
  "title": "Landing page with contact form",
  "external_order_id": "INV-2026-0087",
  "customer": { "email": "dev@client.com", "name": "Studio Norte" },
  "payment": { "id": "5TY12345", "status": "paid", "amount": 1200, "currency": "EUR", "provider": "paypal" },
  "priority": "high",
  "due_at": "2026-12-20T00:00:00Z",
  "notes": "Brand colors are in the attached brief",
  "items": [{ "sku": "LANDING-STD", "name": "Landing page", "quantity": 1, "unit_amount": 1200 }],
  "details": { "repository": "github.com/studionorte/site", "stack": "Next.js", "revisions_included": 2 }
}"""

BIZ_WOW = """{
  "type": "boosting",
  "title": "WoW rating boost 1500 to 2100",
  "external_order_id": "BOOST-55120",
  "customer": { "email": "player@mail.com", "name": "Darkmage", "external_id": "user_5512" },
  "payment": { "id": "ch_9Zk", "status": "paid", "amount": 49.9, "currency": "USD", "provider": "stripe" },
  "priority": "urgent",
  "items": [{ "sku": "WOW-BOOST-15", "name": "Boost 1500 to 2100", "quantity": 1, "unit_amount": 49.9 }],
  "details": { "game": "World of Warcraft", "region": "EU", "realm": "Draenor", "character": "Darkmage",
               "play_hours": "evenings", "self_play": false }
}"""

# ---------------------------------------------------------------------------
# Piezas de HTML
# ---------------------------------------------------------------------------


def _code(text: str) -> str:
    return "<code>%s</code>" % html.escape(text)


def _callout(kind: str, title: str, body: str) -> str:
    return '<div class="callout %s" role="note"><strong>%s</strong>%s</div>' % (kind, title, body)


def _single_block(code: str, lang: str, title: str) -> str:
    return (
        '<div class="codeblock single"><div class="codeblock-bar"><span class="title">%s</span>%s</div><pre><code>%s</code></pre></div>'
        % (html.escape(title), _copy_button(lang), html.escape(code))
    )


def _copy_button(lang: str) -> str:
    label, done, failed = ("Copiar", "Copiado", "No se pudo") if lang == "es" else ("Copy", "Copied", "Could not copy")
    return '<button type="button" class="copy-btn" data-label="%s" data-copied="%s" data-failed="%s">%s</button>' % (
        label, done, failed, label,
    )


def _tabs_block(lang: str, samples: List[Tuple[str, str, str]], solo: bool = False) -> str:
    """Bloque con pestanas curl / Node / Python / PHP y boton Copiar. `samples` = [(clave, etiqueta, codigo)]."""
    block_id = _next_id(lang)
    tabs = "".join(
        '<button type="button" role="tab" class="tab" id="%s-t-%s" aria-controls="%s-p-%s" data-code="%s" aria-selected="%s" tabindex="%s">%s</button>'
        % (block_id, key, block_id, key, key, "true" if i == 0 else "false", "0" if i == 0 else "-1", html.escape(label))
        for i, (key, label, _code_text) in enumerate(samples)
    )
    panels = "".join(
        '<div role="tabpanel" id="%s-p-%s" aria-labelledby="%s-t-%s" data-code="%s"%s><pre><code>%s</code></pre></div>'
        % (block_id, key, block_id, key, key, "" if i == 0 else " hidden", html.escape(code_text))
        for i, (key, _label, code_text) in enumerate(samples)
    )
    return '<div class="codeblock"%s><div class="codeblock-bar"><div class="tablist" role="tablist">%s</div>%s</div>%s</div>' % (
        " data-solo" if solo else "", tabs, _copy_button(lang), panels,
    )


def _badge(lang: str, required: bool) -> str:
    if required:
        return '<span class="badge req">%s</span>' % ("Obligatorio" if lang == "es" else "Required")
    return '<span class="badge opt">%s</span>' % ("Opcional" if lang == "es" else "Optional")


def _table(head: List[str], rows: List[List[str]]) -> str:
    thead = "".join("<th>%s</th>" % h for h in head)
    tbody = "".join("<tr>%s</tr>" % "".join("<td>%s</td>" % cell for cell in row) for row in rows)
    return '<div class="table-wrap"><table><thead><tr>%s</tr></thead><tbody>%s</tbody></table></div>' % (thead, tbody)


def _section(lang: str, sid: str, title: str, purpose: str, body: str) -> str:
    return '<section id="%s-%s"><h2>%s</h2><p class="purpose">%s</p>%s</section>' % (lang, sid, title, purpose, body)


def _diagram(lang: str) -> str:
    es = lang == "es"

    def lab(en: str, esp: str) -> str:
        return esp if es else en

    title = lab("How a payment becomes an order", "Cómo un pago se convierte en una orden")
    return (
        '<div class="diagram"><svg viewBox="0 0 900 330" role="img" aria-label="%s" xmlns="http://www.w3.org/2000/svg">'
        "<defs>"
        '<marker id="ar-{L}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path class="d-arrow" d="M0,0 L10,5 L0,10 z"/></marker>'
        '<marker id="arh-{L}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path class="d-arrow hl" d="M0,0 L10,5 L0,10 z"/></marker>'
        "</defs>"
        # cajas
        '<rect class="d-box" x="15" y="50" width="170" height="86" rx="14"/>'
        '<text class="d-title" x="100" y="86" text-anchor="middle">%s</text><text class="d-text" x="100" y="108" text-anchor="middle">%s</text>'
        '<rect class="d-box" x="245" y="50" width="170" height="86" rx="14"/>'
        '<text class="d-title" x="330" y="86" text-anchor="middle">%s</text><text class="d-text" x="330" y="108" text-anchor="middle">%s</text>'
        '<rect class="d-box hl" x="475" y="50" width="170" height="86" rx="14"/>'
        '<text class="d-title" x="560" y="86" text-anchor="middle">%s</text><text class="d-text" x="560" y="108" text-anchor="middle">%s</text>'
        '<rect class="d-box hl" x="705" y="50" width="180" height="86" rx="14"/>'
        '<text class="d-title" x="795" y="86" text-anchor="middle">Suportum</text><text class="d-text" x="795" y="108" text-anchor="middle">%s</text>'
        '<rect class="d-box" x="705" y="220" width="180" height="76" rx="14"/>'
        '<text class="d-title" x="795" y="252" text-anchor="middle">%s</text><text class="d-text" x="795" y="274" text-anchor="middle">%s</text>'
        # flechas
        '<path class="d-line" d="M185,93 L243,93" marker-end="url(#ar-{L})"/>'
        '<path class="d-line" d="M415,93 L473,93" marker-end="url(#ar-{L})"/>'
        '<path class="d-line hl" d="M645,93 L703,93" marker-end="url(#arh-{L})"/>'
        '<path class="d-line hl" d="M795,136 L795,218" marker-end="url(#arh-{L})"/>'
        # numeros
        '<circle class="d-circle" cx="214" cy="70" r="13"/><text class="d-circle-text" x="214" y="75" text-anchor="middle">1</text>'
        '<circle class="d-circle" cx="444" cy="70" r="13"/><text class="d-circle-text" x="444" y="75" text-anchor="middle">2</text>'
        '<circle class="d-circle" cx="674" cy="70" r="13"/><text class="d-circle-text" x="674" y="75" text-anchor="middle">3</text>'
        '<circle class="d-circle" cx="830" cy="178" r="13"/><text class="d-circle-text" x="830" y="183" text-anchor="middle">4</text>'
        # leyendas
        '<text class="d-text" x="214" y="40" text-anchor="middle">%s</text>'
        '<text class="d-text" x="444" y="40" text-anchor="middle">%s</text>'
        '<text class="d-text" x="674" y="40" text-anchor="middle">%s</text>'
        '<text class="d-text" x="740" y="184" text-anchor="end">%s</text>'
        # el navegador nunca habla con Suportum con la clave
        '<path class="d-line" d="M100,136 L100,230" stroke-dasharray="6 5"/>'
        '<text class="d-no" x="100" y="252" text-anchor="middle">&#x2716; %s</text>'
        '<text class="d-text" x="100" y="274" text-anchor="middle">%s</text>'
        '<text class="d-text" x="560" y="170" text-anchor="middle">sk_live_... (%s)</text>'
        "</svg></div>"
    ).replace("{L}", lang) % (
        title,
        lab("Customer", "Cliente"), lab("pays on your site", "paga en tu sitio"),
        lab("Payment gateway", "Pasarela de pago"), lab("Stripe, PayPal...", "Stripe, PayPal..."),
        lab("Your backend", "Tu backend"), lab("verifies the payment", "verifica el pago"),
        lab("saves the order", "guarda la orden"),
        lab("Orders app", "App Órdenes"), lab("live for agents", "en vivo para agents"),
        lab("pays", "paga"), lab("confirms", "confirma"), lab("POST order", "POST orden"), lab("live", "en vivo"),
        lab("never from here", "nunca desde aquí"), lab("The browser never sends it", "El navegador no la envía"),
        lab("server only", "solo servidor"),
    )


# ---------------------------------------------------------------------------
# Capitulos
# ---------------------------------------------------------------------------


def start_sections(lang: str) -> List[Section]:
    es = lang == "es"

    def t(en: str, esp: str) -> str:
        return esp if es else en

    _reset_ids(lang)
    steps = (
        '<ol class="steps">'
        "<li><h3>%s</h3><p>%s</p>%s</li>"
        "<li><h3>%s</h3><p>%s</p>%s</li>"
        "<li><h3>%s</h3><p>%s</p>%s</li>"
        "<li><h3>%s</h3><p>%s</p>%s</li>"
        "<li><h3>%s</h3><p>%s</p></li>"
        "</ol>"
    ) % (
        t("Install the chat and create your project", "Instala el chat y crea tu proyecto"),
        t("Install the package (<code>pnpm add suportum-chat</code>) and show the widget with only your <code>apiUrl</code>. The first time you open it, it starts the <strong>setup wizard</strong>: it creates your project and your admin account and shows you your <strong>public <code>api_key</code></strong>, which starts with <code>sproj_</code>. Already have one? Skip the wizard and go to step 2.",
          "Instala el paquete (<code>pnpm add suportum-chat</code>) y muestra el widget solo con tu <code>apiUrl</code>. La primera vez que lo abras se inicia el <strong>asistente de configuración</strong>: crea tu proyecto y tu cuenta admin, y te muestra tu <strong><code>api_key</code> pública</strong>, que empieza con <code>sproj_</code>. ¿Ya tienes una? Salta el asistente y ve al paso 2."),
        _single_block(WIDGET_FIRST_TSX, lang, "React"),
        t("Set your public api_key", "Configura tu api_key pública"),
        t("Copy the <code>api_key</code> from the wizard and add it to the widget. This key is safe in the browser: it only identifies your project.",
          "Copia la <code>api_key</code> del asistente y agrégala al widget. Esa clave puede ir en el navegador: solo identifica tu proyecto."),
        _single_block(WIDGET_TSX, lang, "React"),
        t("Create a server key", "Crea una clave de servidor"),
        t("Log in to the widget as admin, open <strong>Integrations</strong> and create a key. <strong>Copy it right away: it is shown only once.</strong> Save it as the environment variable <code>SUPORTUM_SECRET_KEY</code> on your server. Never in the browser.",
          "Inicia sesión en el widget como admin, abre <strong>Integraciones</strong> y crea una clave. <strong>Cópiala de inmediato: se muestra una sola vez.</strong> Guárdala como la variable de entorno <code>SUPORTUM_SECRET_KEY</code> en tu servidor. Nunca en el navegador."),
        _callout("security", t("Security", "Seguridad"),
                 t("<p>The server key creates paid orders. Treat it like a password.</p>", "<p>La clave de servidor crea órdenes pagadas. Trátala como una contraseña.</p>")),
        t("Send your first order", "Envía tu primera orden"),
        t("From a terminal on your server (or your computer) send a test order. A <code>201</code> answer means it worked. Pick your shell.",
          "Desde una terminal de tu servidor (o tu computadora) envía una orden de prueba. Una respuesta <code>201</code> significa que funciónó. Elige tu terminal."),
        _tabs_block(lang, [("bash", "bash", FIRST_ORDER_BASH), ("powershell", "PowerShell", FIRST_ORDER_POWERSHELL)], solo=True)
        + _callout("security", t("Shell history", "Historial de la terminal"),
                   t("<p>Typing the key in a terminal can leave it in the shell history. Use a test key you can revoke, and clear that history entry afterwards (bash: <code>history -d</code>; PowerShell: delete the line in the file shown by <code>(Get-PSReadLineOption).HistorySavePath</code>). In your real code the key comes from the server environment, never from a typed command.</p>",
                     "<p>Escribir la clave en una terminal puede dejarla en el historial. Usa una clave de prueba que puedas revocar y borra después esa entrada del historial (bash: <code>history -d</code>; PowerShell: borra la línea del archivo que muestra <code>(Get-PSReadLineOption).HistorySavePath</code>). En tu código real la clave sale del entorno del servidor, nunca de un comando escrito.</p>")),
        t("See it live", "Míralo en vivo"),
        t("Open the chat as an agent or admin and go to the <strong>Orders</strong> app. Your order appears without reloading, marked as coming from the API. The buyer can quote its short reference (for example <code>ORD-9B1F0C52</code>) in a support ticket.",
          "Abre el chat como agent o admin y entra a la app <strong>Órdenes</strong>. Tu orden aparece sin recargar, marcada como proveniente de la API. El comprador puede citar su referencia corta (por ejemplo <code>ORD-9B1F0C52</code>) en un ticket de soporte."),
    )
    body = steps + _callout(
        "tip", t("Next", "Siguiente"),
        t('<p>Now wire it to your real payment flow: read <a href="#en-pay-flow">How it works</a>, then copy the code for your language in <a href="#en-pay-examples">Code examples</a>.</p>',
          '<p>Ahora conéctalo a tu flujo de pago real: lee <a href="#es-pay-flow">Cómo funciona</a> y copia el código de tu lenguaje en <a href="#es-pay-examples">Ejemplos de código</a>.</p>'),
    )
    return [(
        "quickstart", t("Get started in 5 minutes", "Empezar en 5 minutos"),
        _section(lang, "quickstart", t("Get started in 5 minutes", "Empezar en 5 minutos"),
                 t("Go from nothing to your first order showing live in the app. Five short steps.",
                   "Pasa de cero a tu primera orden viéndose en vivo en la app. Cinco pasos cortos."), body),
    )]


def payment_sections(lang: str) -> List[Section]:
    es = lang == "es"
    p = "%s-" % lang
    _reset_ids(lang)

    def t(en: str, esp: str) -> str:
        return esp if es else en

    out: List[Section] = []

    # 1. Por qué dos claves
    cards = (
        '<div class="cards">'
        '<div class="card pub"><h3>%s <code>sproj_...</code></h3><p>%s</p><p><span class="badge ok">%s</span> %s</p><p><span class="badge no">%s</span> %s</p></div>'
        '<div class="card srv"><h3>%s <code>sk_live_...</code></h3><p>%s</p><p><span class="badge ok">%s</span> %s</p><p><span class="badge no">%s</span> %s</p></div>'
        "</div>"
    ) % (
        t("Public api_key", "api_key pública"),
        t("Lives in the browser, inside the chat widget. Anyone who opens your page can copy it.",
          "Vive en el navegador, dentro del widget del chat. Cualquiera que abra tu página puede copiarla."),
        t("Used for", "Sirve para"), t("identifying your project in the chat", "identificar tu proyecto en el chat"),
        t("Never for", "Nunca para"), t("creating paid orders", "crear órdenes pagadas"),
        t("Server key", "Clave de servidor"),
        t("Lives ONLY in your backend, as an environment variable. Nobody else sees it.",
          "Vive SOLO en tu backend, como variable de entorno. Nadie más la ve."),
        t("Used for", "Sirve para"), t("creating orders confirmed by a payment", "crear órdenes confirmadas por un pago"),
        t("Never for", "Nunca para"), t("being used from a browser", "usarse desde un navegador"),
    )
    body = (
        "<p>" + t("A merchant site has two very different needs, so Suportum gives it two keys.",
                  "Un sitio comercial tiene dos necesidades muy distintas, por eso Suportum le da dos claves.") + "</p>"
        + cards
        + _callout("important", t("Important", "Importante"),
                   t("<p><strong>The public key is not a secret.</strong> The domain check only stops a browser on ANOTHER site: a script or <code>curl</code> sends any <code>Origin</code> it wants. So the domain check does not protect the order intake endpoint. That is why it needs a server key.</p>",
                     "<p><strong>La clave pública no es un secreto.</strong> El chequeo de dominio solo frena a un navegador en OTRO sitio: un script o <code>curl</code> manda el <code>Origin</code> que quiera. Por eso el chequeo de dominio no protege el endpoint de ingreso de órdenes. Para eso existe la clave de servidor.</p>"))
        + _callout("security", t("Security", "Seguridad"),
                   t("<p><strong>A payment is never confirmed by the browser.</strong> Your backend verifies the payment with the gateway (Stripe, PayPal, MercadoPago...) and only then calls Suportum. Suportum does not verify the payment: it trusts whoever holds the server key, so protect it. A request that carries an <code>Origin</code> header is rejected on purpose.</p>",
                     "<p><strong>Un pago nunca lo confirma el navegador.</strong> Tu backend verifica el pago con la pasarela (Stripe, PayPal, MercadoPago...) y recién entonces llama a Suportum. Suportum no verifica el pago: confía en quien tiene la clave de servidor, así que protégela. Una petición con cabecera <code>Origin</code> se rechaza a propósito.</p>"))
    )
    out.append(("pay-overview", t("Why two keys", "Por qué dos claves"),
                _section(lang, "pay-overview", t("Receive payments: why two keys", "Recibir pagos: por qué dos claves"),
                         t("Understand which key goes where before you write any code. It is the one rule that keeps your payments safe.",
                           "Entiende qué clave va dónde antes de escribir código. Es la regla que mantiene seguros tus pagos."), body)))

    # 2. Flujo
    flow_steps = (
        "<ol>"
        "<li>%s</li><li>%s</li><li>%s</li><li>%s</li>"
        "</ol>"
    ) % (
        t("<strong>The customer pays</strong> on your website. The browser talks to the payment gateway, never to Suportum.",
          "<strong>El cliente paga</strong> en tu sitio web. El navegador habla con la pasarela de pago, nunca con Suportum."),
        t("<strong>The gateway confirms</strong> the payment to YOUR backend (a webhook or an API call). Verify it there.",
          "<strong>La pasarela confirma</strong> el pago a TU backend (un webhook o una consulta a su API). Verifícalo ahí."),
        t("<strong>Your backend calls Suportum</strong>: <code>POST /api/v1/integrations/orders</code> with the server key.",
          "<strong>Tu backend llama a Suportum</strong>: <code>POST /api/v1/integrations/orders</code> con la clave de servidor."),
        t("<strong>The order shows up live</strong> in the Orders app for agents and admins. Suportum answers <code>201</code> with the order.",
          "<strong>La orden aparece en vivo</strong> en la app Órdenes para agents y admins. Suportum responde <code>201</code> con la orden."),
    )
    body = (_diagram(lang) + flow_steps
            + _callout("tip", t("Tip", "Consejo"),
                       t("<p>If step 3 fails because of the network or a <code>5xx</code>, retry with the same body and the same <code>Idempotency-Key</code>. Suportum will not create a second order.</p>",
                         "<p>Si el paso 3 falla por la red o un <code>5xx</code>, reintenta con el mismo cuerpo y la misma <code>Idempotency-Key</code>. Suportum no creará una segunda orden.</p>")))
    out.append(("pay-flow", t("How it works", "Cómo funciona"),
                _section(lang, "pay-flow", t("How it works", "Cómo funciona"),
                         t("See the whole trip of a payment, from the customer's click to the order on your agents' screen.",
                           "Mira el recorrido completo de un pago, desde el clic del cliente hasta la orden en la pantalla de tus agentes."), body)))

    # 3. Claves
    key_rows = [
        ["<code>POST /api/v1/integrations/keys</code>", "admin",
         t("Create a key. Body <code>{ label, allowed_ips? }</code>. Returns the full <code>key</code> ONCE.",
           "Crea una clave. Cuerpo <code>{ label, allowed_ips? }</code>. Devuelve la <code>key</code> completa UNA vez.")],
        ["<code>GET /api/v1/integrations/keys</code>", "admin",
         t("List keys with prefix, last use and status. Never the key.", "Lista las claves con prefijo, último uso y estado. Nunca la clave.")],
        ["<code>DELETE /api/v1/integrations/keys/{id}</code>", "admin",
         t("Revoke a key (the row stays as an audit trail).", "Revoca una clave (la fila queda como auditoría).")],
    ]
    body = (
        "<p>" + t("In the widget: log in as admin, open <strong>Integrations</strong>, press <strong>Create key</strong>, give it a name and, if your server has fixed IPs, list them. The full key appears once: copy it into your server environment.",
                  "En el widget: inicia sesión como admin, abre <strong>Integraciones</strong>, pulsa <strong>Crear clave</strong>, ponle un nombre y, si tu servidor tiene IPs fijas, indícalas. La clave completa aparece una vez: cópiala al entorno de tu servidor.") + "</p>"
        + _table([t("Endpoint", "Endpoint"), t("Who", "Quién"), t("What it does", "Qué hace")], key_rows)
        + _single_block(KEYS_CURL, lang, "curl")
        + "<ul>"
        + "<li>" + t("Up to <strong>5 active keys</strong> per project. Use one per system (web shop, billing backend) so you can revoke one without touching the others.",
                    "Hasta <strong>5 claves activas</strong> por proyecto. Usa una por sistema (tienda web, backend de facturación) para revocar una sin tocar las otras.") + "</li>"
        + "<li>" + t("<code>allowed_ips</code>: up to 20 IPv4 or IPv6 addresses, no ranges. From any other IP the key answers <code>403 IP_NOT_ALLOWED</code>.",
                    "<code>allowed_ips</code>: hasta 20 direcciones IPv4 o IPv6, sin rangos. Desde cualquier otra IP la clave responde <code>403 IP_NOT_ALLOWED</code>.") + "</li>"
        + "<li>" + t("<strong>Rotate without downtime:</strong> create a new key, deploy it on your server, then revoke the old one.",
                    "<strong>Rotar sin corte:</strong> crea una clave nueva, despliégala en tu servidor y recién entonces revoca la vieja.") + "</li>"
        + "<li>" + t("The server only stores a hash and the first 12 characters. If you lose a key you cannot recover it: create another.",
                    "El servidor solo guarda un hash y los primeros 12 caracteres. Si pierdes una clave no se recupera: crea otra.") + "</li>"
        + "</ul>"
        + _callout("security", t("Security", "Seguridad"),
                   t("<p>If a key leaks, revoke it at once. Revoked keys stop working immediately.</p>",
                     "<p>Si una clave se filtra, revócala de inmediato. Las claves revocadas dejan de funcionar al instante.</p>"))
    )
    out.append(("pay-keys", t("Server keys", "Claves de servidor"),
                _section(lang, "pay-keys", t("Server keys", "Claves de servidor"),
                         t("Create the key your backend uses to send orders. Only admins can manage keys.",
                           "Crea la clave que usa tu backend para enviar órdenes. Solo los admins gestionan claves."), body)))

    # 4. Contrato
    R, O = _badge(lang, True), _badge(lang, False)
    headers_rows = [
        ["<code>Authorization</code>", R, "<code>Bearer sk_live_...</code>"],
        ["<code>Content-Type</code>", O, t("Recommended: <code>application/json</code>. The server reads the body as JSON even if you omit it or send another type (a <code>text/plain</code> body still creates the order), but send it so your HTTP library and proxies treat the body correctly.",
                                           "Recomendado: <code>application/json</code>. El servidor lee el cuerpo como JSON aunque lo omitas o envíes otro tipo (un cuerpo <code>text/plain</code> igual crea la orden), pero envíalo para que tu librería HTTP y los proxies traten bien el cuerpo.")],
        ["<code>Idempotency-Key</code>", O, t("1 to 120 characters, chosen by you (for example one uuid per charge attempt). Makes retries safe.",
                                              "1 a 120 caracteres, la eliges tu (por ejemplo un uuid por intento de cobro). Hace seguros los reintentos.")],
    ]
    fields = [
        ["<code>type</code>", R, "string", t("1 to 100 characters. Free category of your business (<code>boosting</code>, <code>clothing</code>, <code>web-development</code>...).",
                                             "1 a 100 caracteres. Categoría libre de tu negocio (<code>boosting</code>, <code>clothing</code>, <code>web-development</code>...).")],
        ["<code>title</code>", R, "string", t("1 to 200 characters. What agents see as the order name.", "1 a 200 caracteres. Lo que los agents ven como nombre de la orden.")],
        ["<code>customer.email</code>", R, "string", t("Valid email, max 254. Saved in lowercase. Every order is tied to an email. The order is never linked to a chat account by that email: it is always a guest order.",
                                                      "Correo válido, máx 254. Se guarda en minúsculas. Toda orden queda atada a un correo. La orden nunca se vincula a una cuenta del chat por ese correo: siempre es de invitado.")],
        ["<code>customer.name</code>", O, "string", t("Max 120.", "Max 120.")],
        ["<code>customer.external_id</code>", O, "string", t("Max 120. The customer's id in your site.", "Max 120. El id del cliente en tu sitio.")],
        ["<code>payment.id</code>", R, "string", t("1 to 200 characters. YOUR payment id (the gateway or your site). Saved as is: not validated, not unique.",
                                                   "1 a 200 caracteres. TU id de pago (de la pasarela o de tu sitio). Se guarda tal cual: no se valida ni es único.")],
        ["<code>payment.status</code>", R, "string", t("Only <code>\"paid\"</code> creates an order. Any other value answers <code>422 PAYMENT_NOT_CONFIRMED</code>.",
                                                       "Solo <code>\"paid\"</code> crea una orden. Cualquier otro valor responde <code>422 PAYMENT_NOT_CONFIRMED</code>.")],
        ["<code>payment.amount</code>", R, "number", t("Greater than 0 and up to 1000000000. A number, not a string.", "Mayor que 0 y hasta 1000000000. Un número, no un texto.")],
        ["<code>payment.currency</code>", R, "string", t("Exactly 3 uppercase letters (<code>USD</code>, <code>EUR</code>, <code>ARS</code>).", "Exactamente 3 letras mayúsculas (<code>USD</code>, <code>EUR</code>, <code>ARS</code>).")],
        ["<code>payment.provider</code>", O, "string", t("Max 40 (<code>stripe</code>, <code>paypal</code>...).", "Max 40 (<code>stripe</code>, <code>paypal</code>...).")],
        ["<code>external_order_id</code>", O, "string", t("Max 120. Your own order number. Not validated.", "Max 120. Tu propio número de pedido. No se valida.")],
        ["<code>priority</code>", O, "string", t("<code>low</code>, <code>normal</code> (default), <code>high</code> or <code>urgent</code>.", "<code>low</code>, <code>normal</code> (por defecto), <code>high</code> o <code>urgent</code>.")],
        ["<code>due_at</code>", O, "string", t("ISO 8601 date or date and time. Accepted: <code>YYYY-MM-DD</code>, <code>YYYY-MM-DDTHH:MM</code> and <code>YYYY-MM-DDTHH:MM:SS</code>, with an optional fraction of 1 to 9 digits (<code>.123</code>) and an optional zone, <code>Z</code> or an offset such as <code>+00:00</code> or <code>-03:00</code>. A final <code>Z</code> is saved as <code>+00:00</code>. Anything else answers <code>400 VALIDATION_ERROR</code> (for example <code>20261210</code>, a space instead of <code>T</code>, or <code>+0000</code>).",
                                                "Fecha o fecha y hora ISO 8601. Se aceptan: <code>YYYY-MM-DD</code>, <code>YYYY-MM-DDTHH:MM</code> y <code>YYYY-MM-DDTHH:MM:SS</code>, con una fracción opcional de 1 a 9 dígitos (<code>.123</code>) y una zona opcional, <code>Z</code> o un desfase como <code>+00:00</code> o <code>-03:00</code>. Una <code>Z</code> final se guarda como <code>+00:00</code>. Cualquier otra cosa responde <code>400 VALIDATION_ERROR</code> (por ejemplo <code>20261210</code>, un espacio en lugar de <code>T</code> o <code>+0000</code>).")],
        ["<code>notes</code>", O, "string", t("Max 2000.", "Max 2000.")],
        ["<code>estimated_at</code>", O, "string", t("Estimated delivery, ISO 8601 (stored as UTC). Not before 1 day ago nor after 2 years. Part of the body for idempotency.",
                                                      "Entrega estimada, ISO 8601 (se guarda en UTC). No anterior a hace 1 día ni posterior a 2 años. Forma parte del cuerpo para la idempotencia.")],
        ["<code>extra_details</code>", O, "array", t("Up to 20 of <code>{ label (1 to 60), value (0 to 500) }</code>, plain text. Additional data your customer and the staff can read and edit. Part of the body for idempotency.",
                                                      "Hasta 20 de <code>{ label (1 a 60), value (0 a 500) }</code>, texto plano. Datos adicionales que tu cliente y el staff pueden leer y editar. Forma parte del cuerpo para la idempotencia.")],
        ["<code>items</code>", O, "array", t("Up to 50 of <code>{ sku?, name, quantity (&ge; 1), unit_amount (&ge; 0) }</code>. What was bought.",
                                             "Hasta 50 de <code>{ sku?, name, quantity (&ge; 1), unit_amount (&ge; 0) }</code>. Lo que se compró.")],
        ["<code>details</code>", O, "object", t("Free JSON with your own keys (server, plan, size, repository...). Depth up to 6 and up to 1000 values.",
                                                "JSON libre con tus propias claves (servidor, plan, talla, repositorio...). Profundidad hasta 6 y hasta 1000 valores.")],
    ]
    fh = [t("Field", "Campo"), "", t("Type", "Tipo"), t("Rules", "Reglas")]
    body = (
        "<h3>" + t("Headers", "Cabeceras") + "</h3>"
        + _table([t("Header", "Cabecera"), "", t("Value", "Valor")], headers_rows)
        + "<h3>" + t("Body", "Cuerpo") + "</h3>"
        + _table(fh, [[r[0], r[1], r[2], r[3]] for r in fields])
        + _callout("info", t("Good to know", "Bueno saber"),
                   t("<p>Unknown fields are rejected (<code>400 VALIDATION_ERROR</code>). The whole body is at most 50 KB (<code>413 UPLOAD_TOO_LARGE</code>). In <code>details</code> the keys <code>reference</code>, <code>amount</code>, <code>currency</code>, <code>priority</code>, <code>due_at</code>, <code>notes</code>, <code>payment</code>, <code>items</code> and any key that starts with <code>_</code> are reserved: if you send them they are ignored.</p>",
                     "<p>Los campos desconocidos se rechazan (<code>400 VALIDATION_ERROR</code>). El cuerpo completo pesa como máximo 50 KB (<code>413 UPLOAD_TOO_LARGE</code>). En <code>details</code> las claves <code>reference</code>, <code>amount</code>, <code>currency</code>, <code>priority</code>, <code>due_at</code>, <code>notes</code>, <code>payment</code>, <code>items</code> y cualquiera que empiece con <code>_</code> están reservadas: si las envías se ignoran.</p>"))
    )
    out.append(("pay-contract", t("Request contract", "Contrato de la petición"),
                _section(lang, "pay-contract", t("Request: create an order", "Petición: crear una orden"),
                         t("The exact shape of <code>POST /api/v1/integrations/orders</code>. The same contract works for any kind of business.",
                           "La forma exacta de <code>POST /api/v1/integrations/orders</code>. El mismo contrato sirve para cualquier tipo de negocio."), body)))

    # 5. Dos ids
    id_rows = [
        ["<code>id</code>", t("Suportum (uuid)", "Suportum (uuid)"), '<span class="badge ok">%s</span>' % t("yes", "sí"),
         t("The real identity of the order, always tied to your project. Use it for lookups.", "La identidad real de la orden, siempre atada a tu proyecto. Úsalo para consultar.")],
        ["<code>payment_id</code>", t("You (<code>payment.id</code>)", "Tu (<code>payment.id</code>)"), '<span class="badge no">%s</span>' % t("no, not validated", "no, sin validar"),
         t("Your gateway or site payment id. Free text. Lets staff find an order from a payment.", "El id de pago de tu pasarela o sitio. Texto libre. Permite al staff hallar una orden desde un pago.")],
        ["<code>reference</code>", t("Derived from <code>id</code>", "Derivada de <code>id</code>"), '<span class="badge ok">%s</span>' % t("practically", "en la práctica"),
         t("Short and readable: <code>ORD-</code> plus the first 8 characters of <code>id</code>, uppercase. Example <code>ORD-9B1F0C52</code>.", "Corta y legible: <code>ORD-</code> más los 8 primeros caracteres de <code>id</code>, en mayúsculas. Ejemplo <code>ORD-9B1F0C52</code>.")],
    ]
    body = (
        "<p>" + t("Every order has <strong>two different ids</strong> and they are never mixed up.",
                  "Toda orden tiene <strong>dos ids distintos</strong> y nunca se mezclan.") + "</p>"
        + _table([t("Id", "Id"), t("Made by", "Lo genera"), t("Unique", "Único"), t("Use", "Uso")], id_rows)
        + _callout("important", t("Important", "Importante"),
                   t("<p><code>payment.id</code> is never used as a key and is never rejected for being repeated: Suportum cannot judge your data. If you send two orders with the same <code>payment.id</code>, <strong>both are created</strong> and the answer carries <code>\"warnings\": [\"PAYMENT_ID_REPEATED\"]</code>, so you can see it in the response. Staff sees a notice in the order detail in the Orders app (the app compares the payment ids of the loaded orders), so a person reviews it. To protect against network retries use <code>Idempotency-Key</code>, not <code>payment.id</code>.</p>",
                     "<p><code>payment.id</code> nunca se usa como llave ni se rechaza por repetido: Suportum no puede juzgar tus datos. Si envías dos órdenes con el mismo <code>payment.id</code>, <strong>se crean las dos</strong> y la respuesta trae <code>\"warnings\": [\"PAYMENT_ID_REPEATED\"]</code>, para que lo veas en la respuesta. El staff ve un aviso en el detalle de la orden en la app Órdenes (la app compara los ids de pago de las órdenes cargadas), así una persona lo revisa. Para protegerte de reintentos de red usa <code>Idempotency-Key</code>, no <code>payment.id</code>.</p>"))
        + "<h3>" + t("How a buyer finds their order in a ticket", "Cómo el comprador encuentra su orden en un ticket") + "</h3>"
        + "<p>" + t("The order is never linked to a chat account, so the buyer opens a support ticket with whatever account they have and writes the short reference (<code>ORD-9B1F0C52</code>) and/or the payment id. Staff searches by reference, payment id or email and finds the order.",
                   "La orden nunca se vincula a una cuenta del chat, así que el comprador abre un ticket de soporte con la cuenta que tenga y escribe la referencia corta (<code>ORD-9B1F0C52</code>) y/o el id de pago. El staff busca por referencia, id de pago o correo y encuentra la orden.") + "</p>"
        + "<p>" + t("Tip: show the <code>reference</code> in your payment confirmation page and email.",
                    "Consejo: muestra la <code>reference</code> en la página y el correo de confirmación de pago.") + "</p>"
    )
    out.append(("pay-ids", t("The two ids", "Los dos ids"),
                _section(lang, "pay-ids", t("The two ids of an order", "Los dos ids de una orden"),
                         t("Know which id is yours and which one Suportum makes, and what to do when a buyer asks about an order.",
                           "Aprende cuál id es tuyo y cuál genera Suportum, y qué hacer cuando un comprador pregunta por una orden."), body)))

    # 6. Respuesta
    body = (
        "<h3>201: " + t("new order", "orden nueva") + "</h3>"
        + _single_block(RESP_CREATED, lang, "JSON")
        + "<h3>" + t("Other answers you can get", "Otras respuestas posibles") + "</h3>"
        + _table([t("Case", "Caso"), t("Status", "Estado"), t("Body", "Cuerpo")], [
            [t("Repeated <code>payment.id</code> in your project", "<code>payment.id</code> repetido en tu proyecto"), "201", "<code>%s</code>" % html.escape(RESP_REPEATED)],
            [t("Retry with the same <code>Idempotency-Key</code> and body", "Reintento con la misma <code>Idempotency-Key</code> y cuerpo"), "200", "<code>%s</code>" % html.escape(RESP_DUPLICATE)],
            [t("Payment not confirmed", "Pago no confirmado"), "422", "<code>%s</code>" % html.escape(RESP_ERROR)],
        ])
        + "<h3>" + t("Retries and idempotency", "Reintentos e idempotencia") + "</h3>"
        + "<p>" + t("Networks fail. If you do not get an answer, send the SAME request again with the SAME <code>Idempotency-Key</code>. Suportum answers <code>200</code> with <code>\"duplicate\": true</code> and the order it already made, with no second order and no second notification. The same key with a different body answers <code>409 IDEMPOTENCY_CONFLICT</code>. Without the header every request creates an order. If an admin deletes an order, its <code>Idempotency-Key</code> becomes free again: the same key creates a new order.",
                    "Las redes fallan. Si no recibes respuesta, envía la MISMA petición otra vez con la MISMA <code>Idempotency-Key</code>. Suportum responde <code>200</code> con <code>\"duplicate\": true</code> y la orden que ya hizo, sin segunda orden ni segunda notificación. La misma clave con otro cuerpo responde <code>409 IDEMPOTENCY_CONFLICT</code>. Sin la cabecera cada petición crea una orden. Si un admin borra una orden, su <code>Idempotency-Key</code> queda libre otra vez: la misma clave crea una orden nueva.") + "</p>"
        + "<h3>" + t("Buyers and chat accounts", "Compradores y cuentas del chat") + "</h3>"
        + "<ul><li>" + t("Every order created through this endpoint is a <strong>guest order</strong>: <code>client_id</code> is always null, even if the email matches a chat account. Only agents and admins see it until the buyer claims it.",
                        "Toda orden creada por este endpoint es una <strong>orden de invitado</strong>: <code>client_id</code> siempre es null, aunque el correo coincida con una cuenta del chat. Solo la ven agents y admins hasta que el comprador la reclama.") + "</li>"
        + "<li>" + t("Why: sign-up in the chat does not verify the email, so linking by email would let someone register with a buyer's email and read their orders. Instead, the buyer links the order by claiming it with the receipt.",
                     "Por qué: el registro en el chat no verifica el correo, así que vincular por correo dejaría que alguien se registre con el correo de un comprador y lea sus órdenes. En cambio, el comprador vincula la orden reclamándola con su comprobante.") + "</li>"
        + "<li>" + t("To link it, the buyer claims it from the app with <code>POST /api/v1/orders/claim</code>, sending the <code>reference</code> and the payment id from the receipt. It works only if the email of the buyer's account equals <code>customer.email</code>. Every failure answers the same <code>404 NOT_FOUND</code> and failures are limited (5 per hour per user, 20 per IP).",
                     "Para vincularla, el comprador la reclama desde la app con <code>POST /api/v1/orders/claim</code>, enviando la <code>reference</code> y el id de pago del comprobante. Solo funciona si el correo de la cuenta del comprador es igual a <code>customer.email</code>. Todo fallo responde el mismo <code>404 NOT_FOUND</code> y los fallos están limitados (5 por hora por usuario, 20 por IP).") + "</li>"
        + "<li>" + t("The buyer can also quote the short <code>reference</code> (<code>ORD-XXXXXXXX</code>) or the payment id in a support ticket, and staff finds the order.",
                     "El comprador también puede citar la <code>reference</code> corta (<code>ORD-XXXXXXXX</code>) o el id de pago en un ticket de soporte, y el staff encuentra la orden.") + "</li>"
        + "<li>" + t("The public <code>api_key</code> (the one in Vite) and the domain check are not secrets: anyone can copy them. The server key <code>sk_</code> is what protects payment intake. The buyer links their purchase to their account by claiming it with their receipt.",
                     "La <code>api_key</code> pública (la de Vite) y la validación de dominio no son secretos: cualquiera puede copiarlas. La clave de servidor <code>sk_</code> es la que protege el ingreso de pagos. El comprador vincula su compra reclamándola con su comprobante.") + "</li></ul>"
    )
    out.append(("pay-response", t("Responses", "Respuestas"),
                _section(lang, "pay-response", t("Responses, retries and buyers", "Respuestas, reintentos y compradores"),
                         t("Know what Suportum answers and how to retry safely.", "Conoce qué responde Suportum y cómo reintentar con seguridad."), body)))

    # 7. Consulta
    body = (
        _table([t("Endpoint", "Endpoint"), t("Returns", "Devuelve")], [
            ["<code>GET /api/v1/integrations/orders/{order_id}</code>", t("<code>{ order }</code>. The id is the Suportum uuid or the reference <code>ORD-XXXXXXXX</code> (with or without <code>ORD-</code>).",
                                                                           "<code>{ order }</code>. El id es el uuid de Suportum o la referencia <code>ORD-XXXXXXXX</code> (con o sin <code>ORD-</code>).")],
            ["<code>GET /api/v1/integrations/orders?payment_id=...</code>", t("<code>{ orders: [...] }</code> with your payment id. May return several. Up to 50. <code>payment_id</code> is required.",
                                                                              "<code>{ orders: [...] }</code> con tu id de pago. Puede devolver varias. Hasta 50. <code>payment_id</code> es obligatorio.")],
        ])
        + _tabs_block(lang, [("curl", "curl", LOOKUP_CURL), ("node", "Node", LOOKUP_NODE), ("python", "Python", LOOKUP_PYTHON), ("php", "PHP", LOOKUP_PHP)])
        + _callout("info", t("Good to know", "Bueno saber"),
                   t("<p>You only see orders of the project that owns the key. A missing order and an order of another project answer the same <code>404 NOT_FOUND</code>.</p>",
                     "<p>Solo ves las órdenes del proyecto dueño de la clave. Una orden inexistente y una de otro proyecto responden igual <code>404 NOT_FOUND</code>.</p>"))
    )
    out.append(("pay-lookup", t("Look orders up", "Consultar órdenes"),
                _section(lang, "pay-lookup", t("Look orders up", "Consultar órdenes"),
                         t("Check from your backend whether an agent already completed an order.", "Consulta desde tu backend si un agente ya completo una orden."), body)))

    # 8. Ejemplos de codigo
    body = (
        "<p>" + t("Copy the one for your language. Set <code>SUPORTUM_SECRET_KEY</code> in your server environment first.",
                  "Copia el de tu lenguaje. Antes define <code>SUPORTUM_SECRET_KEY</code> en el entorno de tu servidor.") + "</p>"
        + _tabs_block(lang, [("curl", "curl", CREATE_CURL), ("node", "Node", CREATE_NODE), ("python", "Python", CREATE_PYTHON), ("php", "PHP", CREATE_PHP)])
        + _callout("tip", t("Tip", "Consejo"),
                   t("<p>Keep the <code>Idempotency-Key</code> with your own order record so that a retry of the same charge reuses it.</p>",
                     "<p>Guarda la <code>Idempotency-Key</code> junto a tu propio registro del pedido para que un reintento del mismo cobro la reutilice.</p>"))
    )
    out.append(("pay-examples", t("Code examples", "Ejemplos de código"),
                _section(lang, "pay-examples", t("Code examples", "Ejemplos de código"),
                         t("Ready to copy, in curl, Node, Python and PHP.", "Listos para copiar, en curl, Node, Python y PHP."), body)))

    # 9. Ejemplos por negocio
    map_rows = [
        [t("Clothing store", "Tienda de ropa"), "<code>clothing</code>", t("each product, size and quantity", "cada producto, talla y cantidad"), t("shipping method, city, gift", "envío, ciudad, regalo")],
        [t("Programming services", "Servicios de programación"), "<code>web-development</code>", t("the service or package sold", "el servicio o paquete vendido"), t("repository, stack, revisions", "repositorio, stack, revisiones")],
        [t("World of Warcraft boosts", "Boosts de World of Warcraft"), "<code>boosting</code>", t("the boost purchased", "el boost comprado"), t("realm, character, play hours", "reino, personaje, horario")],
    ]
    body = (
        _table([t("Business", "Negocio"), "<code>type</code>", "<code>items</code>", "<code>details</code>"], map_rows)
        + "<h3>" + t("Clothing store", "Tienda de ropa") + "</h3>" + _single_block(BIZ_CLOTHING, lang, "JSON")
        + "<h3>" + t("Programming services", "Servicios de programación") + "</h3>" + _single_block(BIZ_PROGRAMMING, lang, "JSON")
        + "<h3>" + t("World of Warcraft boosts", "Boosts de World of Warcraft") + "</h3>" + _single_block(BIZ_WOW, lang, "JSON")
        + _callout("tip", t("Tip", "Consejo"),
                   t("<p>Put in <code>details</code> whatever your support team needs to answer a buyer without asking again. Do not put card numbers or secrets there.</p>",
                     "<p>Pon en <code>details</code> lo que tu equipo de soporte necesita para responder a un comprador sin volver a preguntar. No pongas números de tarjeta ni secretos.</p>"))
    )
    out.append(("pay-business", t("Examples by business", "Ejemplos por negocio"),
                _section(lang, "pay-business", t("Examples by business", "Ejemplos por negocio"),
                         t("See how the same contract fits a shop, a service and a game boost: what goes in <code>type</code>, <code>items</code> and <code>details</code>.",
                           "Mira cómo el mismo contrato sirve a una tienda, un servicio y un boost de juego: qué va en <code>type</code>, <code>items</code> y <code>details</code>."), body)))

    # 10. Errores
    err_rows = [
        ["401", "<code>AUTH_TOKEN_INVALID</code>", t("Key missing, malformed, unknown, revoked, or its project is inactive. The answer is the same on purpose.", "Clave ausente, malformada, inexistente, revocada o de un proyecto inactivo. La respuesta es la misma a propósito."), t("Check the key in your server environment. Create a new one if needed.", "Revisa la clave en el entorno de tu servidor. Crea otra si hace falta.")],
        ["403", "<code>SERVER_KEY_IN_BROWSER</code>", t("The request carried an <code>Origin</code> header, so it came from a browser.", "La petición traía cabecera <code>Origin</code>: venía de un navegador."), t("Move the call to your backend.", "Mueve la llamada a tu backend.")],
        ["403", "<code>IP_NOT_ALLOWED</code>", t("The key has an IP list and your server IP is not in it.", "La clave tiene lista de IPs y la IP de tu servidor no está."), t("Add the IP in Integrations or use another key.", "Agrega la IP en Integraciones o usa otra clave.")],
        ["400", "<code>VALIDATION_ERROR</code>", t("Invalid body, header or query (missing field, wrong type, unknown field, bad email).", "Cuerpo, cabecera o parámetro inválido (campo faltante, tipo incorrecto, campo desconocido, correo malo)."), t("Fix the request against the contract. Do not retry as is.", "Corrige la petición según el contrato. No reintentes igual.")],
        ["413", "<code>UPLOAD_TOO_LARGE</code>", t("The body is over 50 KB.", "El cuerpo pesa más de 50 KB."), t("Trim <code>details</code> and <code>notes</code>.", "Recorta <code>details</code> y <code>notes</code>.")],
        ["422", "<code>PAYMENT_NOT_CONFIRMED</code>", t("<code>payment.status</code> is not <code>paid</code>.", "<code>payment.status</code> no es <code>paid</code>."), t("Call Suportum only after the gateway confirms the payment.", "Llama a Suportum solo cuando la pasarela confirme el pago.")],
        ["409", "<code>IDEMPOTENCY_CONFLICT</code>", t("The same <code>Idempotency-Key</code> was used with a different body.", "Se uso la misma <code>Idempotency-Key</code> con otro cuerpo."), t("Use a new key for a new request. Reuse a key only to retry the identical one.", "Usa una clave nueva para una petición nueva. Reutiliza una clave solo para reintentar la idéntica.")],
        ["404", "<code>NOT_FOUND</code>", t("No order with that id in your project.", "No hay una orden con ese id en tu proyecto."), t("Check the id. Orders of other projects are never visible.", "Revisa el id. Las órdenes de otros proyectos nunca son visibles.")],
        ["409", "<code>LIMIT_REACHED</code>", t("5 active server keys already exist (key management).", "Ya existen 5 claves de servidor activas (gestión de claves)."), t("Revoke one you no longer use.", "Revoca una que ya no uses.")],
        ["429", "<code>RATE_LIMITED</code>", t("Too many requests: 60 per minute per key, or too many failed attempts from your IP.", "Demasiadas peticiones: 60 por minuto por clave, o demasiados intentos fallidos desde tu IP."), t("Wait the seconds in the <code>Retry-After</code> header and retry.", "Espera los segundos de la cabecera <code>Retry-After</code> y reintenta.")],
        ["5xx", "<code>INTERNAL_ERROR</code>", t("Problem on the server.", "Problema en el servidor."), t("Retry with growing waits, same body and same <code>Idempotency-Key</code>.", "Reintenta con esperas crecientes, mismo cuerpo y misma <code>Idempotency-Key</code>.")],
    ]
    body = (
        "<p>" + t("Every error is <code>{ \"error\": { \"code\": \"...\" } }</code>. Make your code decide by the <code>code</code>, never by text.",
                  "Todo error es <code>{ \"error\": { \"code\": \"...\" } }</code>. Haz que tu código decida por el <code>code</code>, nunca por texto.") + "</p>"
        + _table(["HTTP", t("Code", "Código"), t("Cause", "Causa"), t("Solution", "Solución")], err_rows)
    )
    out.append(("pay-errors", t("Errors", "Errores"),
                _section(lang, "pay-errors", t("Errors and how to fix them", "Errores y cómo resolverlos"),
                         t("Every error code of the payments integration with its cause and its fix.", "Cada código de error de la integración de pagos con su causa y su solución."), body)))

    # 11. Solucion de problemas
    def fix(title: str, text: str) -> str:
        return '<details class="endpoint"><summary><span class="path">%s</span></summary><div class="endpoint-body">%s</div></details>' % (title, text)

    body = (
        fix("401 AUTH_TOKEN_INVALID", "<p>" + t("The server could not accept your key. Check, in this order: (1) the variable is really set where the code runs (print its length, never the value); (2) it starts with <code>sk_live_</code> and has no spaces or quotes; (3) the header is <code>Authorization: Bearer &lt;key&gt;</code>; (4) the key was not revoked in Integrations; (5) you are not using the public <code>sproj_</code> key. If in doubt, create a new key.",
                                                "El servidor no pudo aceptar tu clave. Revisa, en este orden: (1) la variable está definida donde corre el código (imprime su largo, nunca el valor); (2) empieza con <code>sk_live_</code> y no tiene espacios ni comillas; (3) la cabecera es <code>Authorization: Bearer &lt;clave&gt;</code>; (4) la clave no fue revocada en Integraciones; (5) no estás usando la clave pública <code>sproj_</code>. Ante la duda, crea una clave nueva.") + "</p>")
        + fix("403 SERVER_KEY_IN_BROWSER", "<p>" + t("Your request has an <code>Origin</code> header, which only browsers add. The call is being made from frontend code, which would expose the key. Move it to your backend and have your site call YOUR server instead.",
                                                     "Tu petición tiene cabecera <code>Origin</code>, que solo agregan los navegadores. La llamada se hace desde código de frontend, lo que expondría la clave. Muévela a tu backend y haz que tu sitio llame a TU servidor.") + "</p>")
        + fix("403 IP_NOT_ALLOWED", "<p>" + t("The key is restricted to some IPs and your server calls from another one (a new host, a serverless function, a proxy). Add the outgoing IP of your server in Integrations, or create a key without a list.",
                                              "La clave está restringida a algunas IPs y tu servidor llama desde otra (un host nuevo, una función serverless, un proxy). Agrega la IP de salida de tu servidor en Integraciones o crea una clave sin lista.") + "</p>")
        + fix("409 IDEMPOTENCY_CONFLICT", "<p>" + t("You sent the same <code>Idempotency-Key</code> with a different body. Generate one new key per new charge and reuse it only for retries of that exact request.",
                                                    "Enviaste la misma <code>Idempotency-Key</code> con otro cuerpo. Genera una clave nueva por cada cobro nuevo y reutilízala solo para reintentos de esa petición exacta.") + "</p>")
        + fix("422 PAYMENT_NOT_CONFIRMED", "<p>" + t("<code>payment.status</code> must be exactly <code>\"paid\"</code>. Send the order only after the gateway confirms it (webhook such as <code>payment_intent.succeeded</code>), not when the customer clicks Pay.",
                                                     "<code>payment.status</code> debe ser exactamente <code>\"paid\"</code>. Envía la orden solo cuando la pasarela la confirme (webhook como <code>payment_intent.succeeded</code>), no cuando el cliente pulsa Pagar.") + "</p>")
        + fix("429 RATE_LIMITED", "<p>" + t("You hit 60 requests per minute for the key, or too many failed attempts from your IP. Read the <code>Retry-After</code> header, wait, and retry with the same <code>Idempotency-Key</code>. Do not loop without waiting.",
                                            "Llegaste a 60 peticiones por minuto de la clave, o a demasiados intentos fallidos desde tu IP. Lee la cabecera <code>Retry-After</code>, espera y reintenta con la misma <code>Idempotency-Key</code>. No hagas un bucle sin esperar.") + "</p>")
        + fix(t("400 VALIDATION_ERROR", "400 VALIDATION_ERROR"), "<p>" + t("The body does not match the contract. Common causes: <code>amount</code> sent as text, lowercase <code>currency</code>, missing <code>payment.id</code> or <code>customer.email</code>, an unknown field, or <code>NaN</code>. Compare with the field table.",
                                                                           "El cuerpo no cumple el contrato. Causas comunes: <code>amount</code> enviado como texto, <code>currency</code> en minúsculas, falta <code>payment.id</code> o <code>customer.email</code>, un campo desconocido o <code>NaN</code>. Compáralo con la tabla de campos.") + "</p>")
        + fix(t("The order does not appear in the app", "La orden no aparece en la app"), "<p>" + t("You need the answer <code>201</code> (or <code>200</code> with <code>duplicate: true</code>). Open the Orders app as an agent or admin of the SAME project that owns the key. Orders created by the API are guest orders: only agents and admins see them, never a client.",
                                                                                                       "Necesitas la respuesta <code>201</code> (o <code>200</code> con <code>duplicate: true</code>). Abre la app Órdenes como agent o admin del MISMO proyecto dueño de la clave. Las órdenes creadas por la API son de invitado: solo las ven agents y admins, nunca un cliente.") + "</p>")
    )
    out.append(("pay-troubleshooting", t("Troubleshooting", "Solución de problemas"),
                _section(lang, "pay-troubleshooting", t("Troubleshooting", "Solución de problemas"),
                         t("Something does not work? Find your symptom and fix it. Open each one.", "Algo no funciona? Busca tu síntoma y resuélvelo. Abre cada uno."), body)))

    # 12. Limites
    lim_rows = [
        [t("Requests per key", "Peticiones por clave"), t("60 per minute", "60 por minuto")],
        [t("Failed attempts per IP", "Intentos fallidos por IP"), t("20 per minute (brute force brake)", "20 por minuto (freno a la fuerza bruta)")],
        [t("Requests per IP (any)", "Peticiones por IP (cualquiera)"), t("240 per minute", "240 por minuto")],
        [t("Body size", "Tamaño del cuerpo"), "50 KB"],
        [t("Active server keys per project", "Claves de servidor activas por proyecto"), "5"],
        [t("Allowed IPs per key", "IPs permitidas por clave"), t("20, no ranges", "20, sin rangos")],
        [t("Items per order", "Items por orden"), "50"],
        ["<code>details</code>", t("depth 6, 1000 values", "profundidad 6, 1000 valores")],
        ["<code>Idempotency-Key</code>", t("1 to 120 characters", "1 a 120 caracteres")],
        ["<code>payment.id</code>", t("1 to 200 characters", "1 a 200 caracteres")],
        [t("Lookup by <code>payment_id</code>", "Consulta por <code>payment_id</code>"), t("up to 50 orders", "hasta 50 órdenes")],
    ]
    body = _table([t("What", "Qué"), t("Limit", "Límite")], lim_rows)
    out.append(("pay-limits", t("Limits", "Límites"),
                _section(lang, "pay-limits", t("Limits", "Límites"),
                         t("The numbers to design around.", "Los números para diseñar tu integración."), body)))

    # 13. Buenas practicas
    body = (
        '<ul class="checks">'
        + "".join("<li>%s</li>" % x for x in [
            t("Keep the server key only in <strong>server environment variables</strong>. Never in frontend code, mobile apps, repositories, logs or tickets.",
              "Guarda la clave de servidor solo en <strong>variables de entorno del servidor</strong>. Nunca en código de frontend, apps móviles, repositorios, logs ni tickets."),
            t("Never call the endpoint from a browser. Requests with <code>Origin</code> are rejected on purpose.", "Nunca llames al endpoint desde un navegador. Las peticiones con <code>Origin</code> se rechazan a propósito."),
            t("Restrict the key to your server IPs (<code>allowed_ips</code>) when your host has fixed IPs.", "Restringe la clave a las IPs de tu servidor (<code>allowed_ips</code>) si tu hosting tiene IPs fijas."),
            t("Use one key per system and rotate keys from time to time: create, deploy, revoke the old one.", "Usa una clave por sistema y rota las claves de vez en cuando: crear, desplegar, revocar la vieja."),
            t("If a key leaks, revoke it immediately in Integrations.", "Si una clave se filtra, revócala de inmediato en Integraciones."),
            t("Verify the payment with your gateway BEFORE calling Suportum.", "Verifica el pago con tu pasarela ANTES de llamar a Suportum."),
            t("Send an <code>Idempotency-Key</code> (a uuid per charge attempt) so a retry never creates a second order.", "Envía una <code>Idempotency-Key</code> (un uuid por intento de cobro) para que un reintento nunca cree una segunda orden."),
            t("Show the order <code>reference</code> to your customer so they can quote it in a ticket.", "Muestra la <code>reference</code> de la orden a tu cliente para que la cite en un ticket."),
            t("Do not put full card data or secrets in <code>details</code>. Send only what support needs.", "No pongas datos completos de tarjeta ni secretos en <code>details</code>. Envía solo lo que necesita soporte."),
            t("Decide by the error <code>code</code>. Retry only on <code>429</code> and <code>5xx</code>.", "Decide por el <code>code</code> del error. Reintenta solo con <code>429</code> y <code>5xx</code>."),
        ])
        + "</ul>"
    )
    out.append(("pay-best", t("Best practices", "Buenas prácticas"),
                _section(lang, "pay-best", t("Best practices", "Buenas prácticas"),
                         t("A short checklist before you go live.", "Una lista corta antes de salir a producción."), body)))

    # 14. Glosario
    terms = [
        (t("Project", "Proyecto"), t("Your own space in Suportum: its users, chats, tickets and orders are isolated from every other project.", "Tu espacio propio en Suportum: sus usuarios, chats, tickets y órdenes están aislados de los de cualquier otro proyecto.")),
        (t("Public api_key", "api_key pública"), t("The <code>sproj_...</code> identifier of your project. It lives in the browser and is not a secret.", "El identificador <code>sproj_...</code> de tu proyecto. Vive en el navegador y no es un secreto.")),
        (t("Server key", "Clave de servidor"), t("The <code>sk_live_...</code> secret of your backend. It creates paid orders. Shown once, stored as a hash.", "El secreto <code>sk_live_...</code> de tu backend. Crea órdenes pagadas. Se muestra una vez y se guarda como hash.")),
        (t("Payment gateway", "Pasarela de pago"), t("The service that charges the customer (Stripe, PayPal, MercadoPago...).", "El servicio que cobra al cliente (Stripe, PayPal, MercadoPago...).")),
        (t("Webhook", "Webhook"), t("A call the gateway makes to your backend to tell it a payment changed.", "Una llamada que la pasarela hace a tu backend para avisarle que un pago cambio.")),
        (t("Order id (<code>id</code>)", "Id de orden (<code>id</code>)"), t("The uuid Suportum gives every order. The real identity.", "El uuid que Suportum da a cada orden. La identidad real.")),
        (t("Payment id (<code>payment_id</code>)", "Id de pago (<code>payment_id</code>)"), t("The id YOU send in <code>payment.id</code>. Free text, not unique, not validated.", "El id que TU envías en <code>payment.id</code>. Texto libre, no único, sin validar.")),
        (t("Reference", "Referencia"), t("The short <code>ORD-XXXXXXXX</code> code derived from the order id. What a buyer quotes in a ticket.", "El código corto <code>ORD-XXXXXXXX</code> derivado del id de la orden. Lo que el comprador cita en un ticket.")),
        (t("Idempotency key", "Clave de idempotencia"), t("A value you choose per request so that repeating it does not create a second order.", "Un valor que eliges por petición para que repetirla no cree una segunda orden.")),
        (t("Guest order", "Orden de invitado"), t("An order created through the endpoint. It is never linked to a chat account: <code>client_id</code> is null and only staff sees it.", "Una orden creada por el endpoint. Nunca se vincula a una cuenta del chat: <code>client_id</code> es null y solo la ve el staff.")),
        (t("Orders app", "App Órdenes"), t("The screen inside the chat where agents and admins work the orders.", "La pantalla dentro del chat donde agents y admins trabajan las órdenes.")),
    ]
    body = "<dl class=\"glossary\">" + "".join("<dt>%s</dt><dd>%s</dd>" % (a, b) for a, b in terms) + "</dl>"
    out.append(("glossary", t("Glossary", "Glosario"),
                _section(lang, "glossary", t("Glossary", "Glosario"), t("Short definitions of the words used in this guide.", "Definiciones cortas de las palabras de esta guía."), body)))
    return out
