# Order intake: send paid orders to Suportum / Ingreso de órdenes pagadas

English first, Español más abajo (sección "Español"). Los ejemplos de código sirven para ambos idiomas. The public page `/guide` of the backend has the same content with tabs and a flow diagram.

---

## English

Your store, service site or game boost shop confirms a payment, and Suportum saves the order in your project and shows it live in the Orders app (agents and admins). One contract for any kind of business.

### 1. The rule that decides everything

**Nothing that travels through a browser is a secret.**

| Credential | Lives in | Used for | NEVER for |
|---|---|---|---|
| Public `api_key` (`sproj_...`) | browser, chat widget | identify the project in the widget | creating paid orders |
| **Server key `sk_live_...`** | **only your backend** (environment variable) | creating orders confirmed by a payment | being used from a browser |

The public `api_key` is visible to anyone who opens your page, and the domain check does not protect this endpoint (a script sends any `Origin`). So orders are created with a **server key**, from your **backend**, **after** your backend verified the payment with the gateway (Stripe, PayPal, MercadoPago...). Suportum does not verify the payment: it trusts whoever holds the key. Protect it like a password.

### 2. Flow

1. The customer pays on your site.
2. Your backend verifies the payment with the gateway (webhook or API call).
3. Only when the payment is confirmed, your backend calls `POST /api/v1/integrations/orders` with `Authorization: Bearer sk_live_...`.
4. Suportum answers `201` with the order. It appears live for agents and admins.
5. If the call fails (network, `5xx`), retry with the same body and the same `Idempotency-Key`.
6. Optional: ask `GET /api/v1/integrations/orders/{order_id}` to see when an agent marks it `completed` (an admin later moves it to `settled`, "completed and paid", once the money is registered).

### 3. Get a server key

An admin opens the Integrations section of the chat widget, creates a key and **copies it immediately: it is shown only once**. Suportum keeps only a hash and a 12 character prefix. Put it in your server environment, for example `SUPORTUM_SECRET_KEY`.

Production base URL: `https://chat.azanolabs.com`.

### 4. The two ids of an order

| Id | Made by | Unique | Use |
|---|---|---|---|
| `id` | Suportum (uuid) | yes, always tied to your project | the real identity. Use it for `GET /integrations/orders/{order_id}` |
| `payment_id` | you (`payment.id` in the request) | **no, and not validated** | your gateway or site payment id. Free text. Lets staff find the order from a payment |

Suportum also derives a short `reference` such as `ORD-1A2B3C4D` (the first 8 characters of `id`, uppercase). The order is never linked to a chat account, so the buyer quotes the `reference` or the payment id in a support ticket, and the staff finds the order by reference, payment id or email.

If you send two orders with the same `payment.id` both are created (Suportum cannot judge your data) and the response of the `POST` carries `"warnings": ["PAYMENT_ID_REPEATED"]`, which is where you, the merchant, see it. Staff sees a notice in the order detail in the Orders app (the app compares the payment ids of the loaded orders). To protect against network retries use `Idempotency-Key`, not `payment.id`.

### 5. Request

```
POST /api/v1/integrations/orders
Authorization: Bearer sk_live_xxxxxxxx
Content-Type: application/json
Idempotency-Key: <optional, 1 to 120 chars, for example one uuid per charge attempt>
```

`Content-Type: application/json` is recommended, not enforced: the server reads the body as JSON even if the header is missing or another type (a `text/plain` body still creates the order). Send it so your HTTP library and proxies treat the body correctly.

| Field | Required | Rules |
|---|---|---|
| `type` | yes | 1 to 100 chars. Free business category (`boosting`, `clothing`, `web-development`...) |
| `title` | yes | 1 to 200 chars |
| `customer.email` | yes | valid email, max 254. Stored in lowercase. Every order is tied to an email. The order is never linked to a chat account by that email |
| `customer.name` | no | max 120 |
| `customer.external_id` | no | max 120. The customer id in your site |
| `payment.id` | yes | 1 to 200 chars. Your payment id. Not validated, not unique |
| `payment.status` | yes | only `"paid"` creates an order |
| `payment.amount` | yes | number greater than 0 and up to 1000000000 (not a string) |
| `payment.currency` | yes | exactly 3 uppercase letters (`USD`, `EUR`, `ARS`) |
| `payment.provider` | no | max 40 (`stripe`, `paypal`...) |
| `external_order_id` | no | max 120. Your own order number. Not validated |
| `priority` | no | `low`, `normal` (default), `high`, `urgent` |
| `due_at` | no | ISO 8601 date or date and time. Accepted: `YYYY-MM-DD`, `YYYY-MM-DDTHH:MM`, `YYYY-MM-DDTHH:MM:SS`, with an optional fraction of 1 to 9 digits (`.123`) and an optional zone, `Z` or an offset like `+00:00` or `-03:00`. A final `Z` is saved as `+00:00`. Anything else is `400 VALIDATION_ERROR` (for example `20261210`, a space instead of `T`, or `+0000`) |
| `notes` | no | max 2000 |
| `estimated_at` | no | Estimated delivery, ISO 8601 (stored and answered as UTC `...Z`). Not before 1 day ago, not after 2 years (`400 VALIDATION_ERROR`). Different from `due_at` |
| `extra_details` | no | Up to 20 of `{ label (1 to 60), value (0 to 500) }`, plain text, no other keys. Additional data that your customer and the staff can read and edit. Do not use it for amounts or payment data |
| `items` | no | up to 50 of `{ sku?, name, quantity >= 1, unit_amount >= 0 }` |
| `details` | no | free JSON with your own keys (server, plan, size, repository...). Depth up to 6, up to 1000 values |

Rules: unknown fields are rejected (`400 VALIDATION_ERROR`); the whole body is at most 50 KB (`413 UPLOAD_TOO_LARGE`). In `details`, the keys `reference`, `amount`, `currency`, `priority`, `due_at`, `notes`, `payment`, `items` and any key that starts with `_` are reserved and ignored.

`estimated_at` and `extra_details` are part of the body, so they are part of the idempotency check: the same `Idempotency-Key` with a different value answers `409 IDEMPOTENCY_CONFLICT`. The internal payment state of the order is never sent to you or accepted from you (`payment_state` is an unknown field, `400`).

Every order created through this endpoint is a **guest order**: `client_id` is always null, even if the email matches a chat account, and only agents and admins see it. Why: sign-up in the chat does not verify the email, so linking by email would let someone register with a buyer's email and read their orders. Instead the buyer links it by claiming it (see below). Meanwhile the buyer can also quote the `reference` (`ORD-XXXXXXXX`) or the payment id in a support ticket.

#### Linking a purchase to a chat account: the buyer claims it

A guest order can be linked to the buyer's chat account by the buyer, who proves they hold the receipt (the `reference` and the payment id). This is a call the chat widget makes with the buyer's login, not your backend:

```
POST /api/v1/orders/claim        # JWT of a user with role client
{ "reference": "ORD-1A2B3C4D", "payment_id": "pi_3Nx..." }
```

It works only if, in the project of the token, a guest API order matches the reference AND the payment id, and its `customer.email` equals the email of the account (case insensitive). `200` answers `{ "order": { ... } }` with `client_id` set. Every failure answers the same `404 NOT_FOUND`, and nothing says which part failed. After 5 failures in an hour for a user (or 20 for an IP) the answer is `429 RATE_LIMITED` with `Retry-After`; successes do not count. A linked order cannot be claimed again or unlinked by the buyer.

**Security note.** The public `api_key` (the one in Vite) and the domain check are not secrets: anyone can copy them. The server key `sk_` is what protects payment intake. The buyer links their purchase to their account by claiming it with their receipt.

#### Listing orders in the app (staff and buyers)

`GET /api/v1/orders` filters, searches, sorts and paginates on the server. All parameters are optional: `status` (comma separated), `type` (comma separated, up to 20), `priority` (`low|normal|high|urgent`), `assignment` (`all|mine|unassigned`, staff), `source` (`chat|api`, staff), `agent_id`, `client_id`, `q` (up to 100 characters, case and accent insensitive; title, reference, type, names, email, payment id, external order id), `sort` (`activity` default, `created`, `amount`, `priority`), `dir` (`asc|desc`, default `desc`), `limit` (default 500, at most 200 together with `offset` or `sort`) and `offset`. A client only ever sees their own orders.

```json
{ "orders": [], "total": 137, "limit": 20, "offset": 0,
  "counts": { "pending": 12, "active": 3, "taken": 9, "completed": 60, "settled": 20, "cancelled": 33 },
  "types": ["consulting", "custom", "purchase"] }
```

`counts` ignores the `status` filter and `types` ignores the `type` filter, so the filter pills can show every option without loading everything.

### 6. Response

`201`, new order (this is the exact shape of the response):

```json
{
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
}
```

`200` with `"duplicate": true`: the same `Idempotency-Key` and body were already processed. Nothing was created again. If an admin deletes an order, its `Idempotency-Key` becomes free again: the same key creates a new order.

### 7. Lookups

```
GET /api/v1/integrations/orders/{order_id}        # by Suportum id, or by ORD-XXXXXXXX reference
GET /api/v1/integrations/orders?payment_id=pi_3Nx # by your payment id, up to 50, may return several
```

Both only see the orders of the project that owns the key. A missing order and an order of another project answer the same `404 NOT_FOUND`.

### 8. Errors

All errors are `{ "error": { "code": "..." } }`. Your code should branch on the code, never on text.

| HTTP | Code | Meaning | What to do |
|---|---|---|---|
| 401 | `AUTH_TOKEN_INVALID` | Key missing, malformed, unknown, revoked or project inactive | Check the key in your environment |
| 403 | `SERVER_KEY_IN_BROWSER` | The request had an `Origin` header | You are calling from a browser. Move the call to your backend |
| 403 | `IP_NOT_ALLOWED` | The key has an IP list and your server IP is not in it | Add the IP or use another key |
| 400 | `VALIDATION_ERROR` | Invalid body, header or query | Fix the request, do not retry as is |
| 413 | `UPLOAD_TOO_LARGE` | Body over 50 KB | Trim `details` |
| 422 | `PAYMENT_NOT_CONFIRMED` | `payment.status` is not `paid` | Call only after the payment is confirmed |
| 409 | `IDEMPOTENCY_CONFLICT` | Same `Idempotency-Key` with a different body | Use a new key for a new request |
| 404 | `NOT_FOUND` | No such order in your project | Check the id |
| 409 | `LIMIT_REACHED` | Key management: 5 active server keys already exist | Revoke a key you no longer use |
| 429 | `RATE_LIMITED` | Too many requests: 60 per minute per key, 20 failed attempts per minute per IP, or 240 requests per minute per IP | Wait `Retry-After` seconds |
| 5xx | `INTERNAL_ERROR` | Server problem | Retry with backoff, same body and same `Idempotency-Key` |

Limits: 60 requests per minute per key, 20 failed attempts per minute per IP, 240 requests per minute per IP (valid or not), body up to 50 KB, 5 active keys per project, 20 allowed IPs per key, 50 items per order, lookups by `payment_id` return up to 50 orders.

### 9. Best practices

- Keep the key only in server environment variables (`SUPORTUM_SECRET_KEY`). Never in frontend code, mobile apps, repositories, logs or support tickets.
- Never call this endpoint from a browser. Requests with `Origin` are rejected on purpose.
- Restrict the key to your server IPs (`allowed_ips`) when your host has fixed IPs.
- Use one key per system (web shop, billing backend) so you can revoke one without touching the others. Up to 5 active keys per project.
- Rotate: create a new key, deploy it in your server, then revoke the old one. There is no downtime.
- If a key leaks, revoke it at once in the Integrations section.
- Send an `Idempotency-Key` (a uuid per charge attempt) so a retry never creates a second order.
- Do not put full card data or secrets in `details`. Send only what the support team needs.

### 10. Examples

Replace `SUPORTUM_SECRET_KEY` with the environment variable. The body is the same in all languages.

#### curl

```bash
curl -X POST https://chat.azanolabs.com/api/v1/integrations/orders \
  -H "Authorization: Bearer $SUPORTUM_SECRET_KEY" \
  -H "Idempotency-Key: 6f1c2f0e-8a47-4d65-9a3c-2b9d1c0f7e11" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "clothing",
    "title": "Black hoodie, size M",
    "external_order_id": "ORD-10042",
    "customer": { "email": "ana@mail.com", "name": "Ana Perez" },
    "payment": { "id": "ch_3Nx", "status": "paid", "amount": 59.90, "currency": "USD", "provider": "stripe" }
  }'
```

#### Node (fetch, Node 18 or later)

```js
import { randomUUID } from "node:crypto";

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
}
```

#### Python (requests)

```python
import os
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
    return {"ok": True, "order": data["order"], "duplicate": data.get("duplicate"), "warnings": data.get("warnings", [])}
```

#### PHP (curl)

```php
<?php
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
}
```

#### Look an order up

```bash
curl https://chat.azanolabs.com/api/v1/integrations/orders/9b1f0c52-0000-4000-8000-000000000000 \
  -H "Authorization: Bearer $SUPORTUM_SECRET_KEY"

curl "https://chat.azanolabs.com/api/v1/integrations/orders?payment_id=ch_3Nx" \
  -H "Authorization: Bearer $SUPORTUM_SECRET_KEY"
```

In code, check the HTTP status before parsing the body (a `502` or `504` from a proxy answers HTML, not JSON). The Node, Python and PHP samples above do it; the same helper works for lookups.

### 11. One example per business

The same endpoint, mapped to each business. `type` is your category, `items` is what was bought, `details` holds what the support team needs.

#### Clothing store

```json
{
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
}
```

#### Programming services

```json
{
  "type": "web-development",
  "title": "Landing page with contact form",
  "external_order_id": "INV-2026-0087",
  "customer": { "email": "dev@client.com", "name": "Studio Norte" },
  "payment": { "id": "5TY12345", "status": "paid", "amount": 1200, "currency": "EUR", "provider": "paypal" },
  "priority": "high",
  "due_at": "2026-12-20T00:00:00Z",
  "notes": "Brand colors in the attached brief",
  "items": [{ "sku": "LANDING-STD", "name": "Landing page", "quantity": 1, "unit_amount": 1200 }],
  "details": { "repository": "github.com/studionorte/site", "stack": "Next.js", "revisions_included": 2 }
}
```

#### World of Warcraft boosts

```json
{
  "type": "boosting",
  "title": "WoW rating boost 1500 to 2100",
  "external_order_id": "BOOST-55120",
  "customer": { "email": "player@mail.com", "name": "Darkmage", "external_id": "user_5512" },
  "payment": { "id": "ch_9Zk", "status": "paid", "amount": 49.9, "currency": "USD", "provider": "stripe" },
  "priority": "urgent",
  "items": [{ "sku": "WOW-BOOST-15", "name": "Boost 1500 to 2100", "quantity": 1, "unit_amount": 49.9 }],
  "details": { "game": "World of Warcraft", "region": "EU", "realm": "Draenor", "character": "Darkmage", "play_hours": "evenings", "self_play": false }
}
```

---

## Español

Tu tienda, sitio de servicios o negocio de boosts confirma un pago, y Suportum guarda la orden en tu proyecto y la muestra en vivo en la app Órdenes (agents y admins). Un solo contrato para cualquier tipo de negocio.

### 1. La regla que decide todo

**Nada que viaje por un navegador es un secreto.** La `api_key` pública (`sproj_...`) la ve cualquiera que abra tu página, y el chequeo de dominio no protege este endpoint (un script manda el `Origin` que quiera). Por eso las órdenes se crean con una **clave de servidor** (`sk_live_...`), desde tu **backend**, **después** de que tu backend verificó el pago con la pasarela (Stripe, PayPal, MercadoPago...). Suportum no verifica el pago: confía en quien tiene la clave. Protégela como una contraseña.

### 2. Flujo

1. El cliente paga en tu sitio.
2. Tu backend verifica el pago con la pasarela (webhook o consulta a su API).
3. Solo con el pago confirmado, tu backend llama a `POST /api/v1/integrations/orders` con `Authorization: Bearer sk_live_...`.
4. Suportum responde `201` con la orden. Aparece en vivo para agents y admins.
5. Si la llamada falla (red, `5xx`), reintenta con el mismo cuerpo y la misma `Idempotency-Key`.
6. Opcional: consulta `GET /api/v1/integrations/orders/{order_id}` para saber cuándo un agente la marca `completed` (después un admin la pasa a `settled`, "completada y pagada", cuando registra el dinero).

### 3. Obtener una clave de servidor

Un admin abre la sección Integraciones del widget del chat, crea una clave y **la copia en el momento: se muestra una sola vez**. Suportum guarda solo un hash y un prefijo de 12 caracteres. Guárdala en el entorno de tu servidor, por ejemplo `SUPORTUM_SECRET_KEY`. URL base de producción: `https://chat.azanolabs.com`.

### 4. Los dos ids de una orden

| Id | Lo genera | Único | Uso |
|---|---|---|---|
| `id` | Suportum (uuid) | sí, siempre atado a tu proyecto | la identidad real. Se usa en `GET /integrations/orders/{order_id}` |
| `payment_id` | tú (`payment.id` de la petición) | **no, y no se valida** | el id de pago de tu pasarela o sitio. Texto libre. Permite al staff hallar la orden desde un pago |

Suportum deriva además una `reference` corta como `ORD-1A2B3C4D` (los 8 primeros caracteres del `id`, en mayúsculas). La orden nunca se vincula a una cuenta del chat, así que el comprador cita la `reference` o el id de pago en un ticket de soporte, y el staff encuentra la orden por referencia, id de pago o correo.

Si envías dos órdenes con el mismo `payment.id` se crean las dos (Suportum no puede juzgar tus datos) y la respuesta del `POST` trae `"warnings": ["PAYMENT_ID_REPEATED"]`, que es donde tú, el comercio, lo ves. El staff ve un aviso en el detalle de la orden en la app Órdenes (la app compara los ids de pago de las órdenes cargadas). Para protegerte de reintentos de red usa `Idempotency-Key`, no `payment.id`.

### 5. Petición y campos

Los campos y límites son los de la tabla "Request" de la sección en inglés. Obligatorios: `type` (1 a 100), `title` (1 a 200), `customer.email` (se guarda en minúsculas, toda orden queda atada a un correo y nunca se vincula a una cuenta del chat por ese correo), `payment.id` (1 a 200, tu id de pago, sin validar ni exigir unicidad), `payment.status` (solo `"paid"` crea orden), `payment.amount` (número mayor que 0, no texto) y `payment.currency` (exactamente 3 letras mayúsculas). Opcionales: `customer.name`, `customer.external_id`, `payment.provider`, `external_order_id` (tu número de pedido), `priority` (`low`, `normal`, `high`, `urgent`), `due_at` (fecha o fecha y hora ISO 8601: `YYYY-MM-DD`, `YYYY-MM-DDTHH:MM` o `YYYY-MM-DDTHH:MM:SS`, con fracción opcional de 1 a 9 dígitos y zona opcional `Z` o `+HH:MM` / `-HH:MM`; una `Z` final se guarda como `+00:00`; cualquier otro formato es `400 VALIDATION_ERROR`), `notes` (hasta 2000), `items` (hasta 50) y `details` (JSON libre, profundidad hasta 6). Cabecera opcional `Idempotency-Key` (1 a 120 caracteres). `Content-Type: application/json` es recomendado, no se exige: el servidor lee el cuerpo como JSON aunque falte la cabecera o sea de otro tipo (un cuerpo `text/plain` igual crea la orden), pero envíalo para que tu librería HTTP y los proxies traten bien el cuerpo.

Reglas: los campos desconocidos se rechazan (`400 VALIDATION_ERROR`); el cuerpo pesa como máximo 50 KB (`413 UPLOAD_TOO_LARGE`). En `details`, las claves `reference`, `amount`, `currency`, `priority`, `due_at`, `notes`, `payment`, `items` y cualquiera que empiece con `_` están reservadas y se ignoran.

`estimated_at` (entrega estimada, ISO 8601, en UTC, no anterior a hace 1 día ni posterior a 2 años) y `extra_details` (hasta 20 de `{ label (1 a 60), value (0 a 500) }`, texto plano, para datos adicionales que tu cliente y el staff pueden leer y editar) son opcionales y forman parte del cuerpo, así que entran en la idempotencia: la misma `Idempotency-Key` con otro valor responde `409 IDEMPOTENCY_CONFLICT`. El estado de pago interno de la orden nunca se te envía ni se acepta de ti (`payment_state` es un campo desconocido, `400`).

Toda orden creada por este endpoint es **de invitado**: `client_id` siempre es null, aunque el correo coincida con una cuenta del chat, y solo la ven agents y admins. Por qué: el registro en el chat no verifica el correo, así que vincular por correo dejaría que alguien se registre con el correo de un comprador y lea sus órdenes. En cambio, el comprador la vincula reclamándola (ver más abajo). Mientras tanto el comprador cita la `reference` (`ORD-XXXXXXXX`) o el id de pago en un ticket de soporte.

#### Vincular una compra a una cuenta del chat: el comprador la reclama

Una orden de invitado la puede vincular a su cuenta del chat el propio comprador, que prueba que tiene el comprobante (la `reference` y el id de pago). Es una llamada que hace el widget del chat con el login del comprador, no tu backend:

```
POST /api/v1/orders/claim        # JWT de un usuario con rol client
{ "reference": "ORD-1A2B3C4D", "payment_id": "pi_3Nx..." }
```

Funciona solo si, en el proyecto del token, una orden de invitado por API coincide con la referencia Y con el id de pago, y su `customer.email` es igual al correo de la cuenta (sin distinguir mayúsculas). `200` responde `{ "order": { ... } }` con `client_id` asignado. Todo fallo responde el mismo `404 NOT_FOUND`, y nada dice qué parte falló. Tras 5 fallos en una hora de un usuario (o 20 de una IP) la respuesta es `429 RATE_LIMITED` con `Retry-After`; los éxitos no cuentan. Una orden vinculada no se puede reclamar otra vez ni desvincular desde el cliente.

**Nota de seguridad.** La `api_key` pública (la de Vite) y la validación de dominio no son secretos: cualquiera puede copiarlas. La clave de servidor `sk_` es la que protege el ingreso de pagos. El comprador vincula su compra reclamándola con su comprobante.

#### Listar órdenes en la app (staff y compradores)

`GET /api/v1/orders` filtra, busca, ordena y pagina en el servidor. Todos los parámetros son opcionales: `status` (separado por comas), `type` (separado por comas, hasta 20), `priority` (`low|normal|high|urgent`), `assignment` (`all|mine|unassigned`, staff), `source` (`chat|api`, staff), `agent_id`, `client_id`, `q` (hasta 100 caracteres, sin distinguir mayúsculas ni acentos; título, referencia, tipo, nombres, correo, id de pago, id externo), `sort` (`activity` por defecto, `created`, `amount`, `priority`), `dir` (`asc|desc`, por defecto `desc`), `limit` (por defecto 500, como máximo 200 junto con `offset` o `sort`) y `offset`. Un cliente solo ve sus propias órdenes.

```json
{ "orders": [], "total": 137, "limit": 20, "offset": 0,
  "counts": { "pending": 12, "active": 3, "taken": 9, "completed": 60, "settled": 20, "cancelled": 33 },
  "types": ["consulting", "custom", "purchase"] }
```

`counts` ignora el filtro `status` y `types` ignora el filtro `type`, así las píldoras de filtro muestran todas las opciones sin cargar todo.

### 6. Respuesta y consultas

`201` con `{ order, duplicate: false, warnings }`. `200` con `duplicate: true` si esa `Idempotency-Key` con ese mismo cuerpo ya se procesó: no se creó nada de nuevo. Consultas: `GET /api/v1/integrations/orders/{order_id}` (por id de Suportum o por referencia `ORD-XXXXXXXX`) y `GET /api/v1/integrations/orders?payment_id=...` (por tu id de pago, hasta 50). Solo ven las órdenes del proyecto dueño de la clave; una orden inexistente y una de otro proyecto responden igual `404 NOT_FOUND`. Si un admin borra una orden, su `Idempotency-Key` queda libre otra vez: la misma clave crea una orden nueva. El `201` tiene exactamente la forma del ejemplo de la sección en inglés (con `client_id` null).

### 7. Errores

Todos son `{ "error": { "code": "..." } }`. Tu código debe decidir por el código, nunca por texto.

| HTTP | Código | Significado | Qué hacer |
|---|---|---|---|
| 401 | `AUTH_TOKEN_INVALID` | Clave ausente, malformada, inexistente, revocada o proyecto inactivo | Revisa la clave en tu entorno |
| 403 | `SERVER_KEY_IN_BROWSER` | La petición traía cabecera `Origin` | Estás llamando desde un navegador. Mueve la llamada a tu backend |
| 403 | `IP_NOT_ALLOWED` | La clave tiene lista de IPs y la de tu servidor no está | Agrega la IP o usa otra clave |
| 400 | `VALIDATION_ERROR` | Cuerpo, cabecera o parámetro inválido | Corrige la petición, no reintentes igual |
| 413 | `UPLOAD_TOO_LARGE` | Cuerpo de más de 50 KB | Recorta `details` |
| 422 | `PAYMENT_NOT_CONFIRMED` | `payment.status` no es `paid` | Llama solo con el pago confirmado |
| 409 | `IDEMPOTENCY_CONFLICT` | Misma `Idempotency-Key` con otro cuerpo | Usa una clave nueva para una petición nueva |
| 404 | `NOT_FOUND` | No hay esa orden en tu proyecto | Revisa el id |
| 409 | `LIMIT_REACHED` | Gestión de claves: ya existen 5 claves de servidor activas | Revoca una que ya no uses |
| 429 | `RATE_LIMITED` | Demasiadas peticiones: 60 por minuto por clave, 20 intentos fallidos por minuto por IP o 240 peticiones por minuto por IP | Espera `Retry-After` segundos |
| 5xx | `INTERNAL_ERROR` | Problema del servidor | Reintenta con espera creciente, mismo cuerpo y misma `Idempotency-Key` |

Límites: 60 peticiones por minuto por clave, 20 intentos fallidos por minuto por IP, 240 peticiones por minuto por IP (válidas o no), cuerpo de hasta 50 KB, 5 claves activas por proyecto, 20 IPs permitidas por clave, 50 items por orden y la consulta por `payment_id` devuelve hasta 50 órdenes.

### 8. Buenas prácticas

- Guarda la clave solo en variables de entorno del servidor (`SUPORTUM_SECRET_KEY`). Nunca en código de frontend, apps móviles, repositorios, logs ni tickets de soporte.
- No llames a este endpoint desde un navegador. Las peticiones con `Origin` se rechazan a propósito.
- Restringe la clave a las IPs de tu servidor (`allowed_ips`) si tu hosting tiene IPs fijas.
- Usa una clave por sistema (tienda web, backend de facturación) para revocar una sin tocar las otras. Hasta 5 claves activas por proyecto.
- Rota: crea una clave nueva, despliégala en tu servidor y recién entonces revoca la vieja. No hay corte de servicio.
- Si una clave se filtra, revócala de inmediato en la sección Integraciones.
- Envía una `Idempotency-Key` (un uuid por intento de cobro) para que un reintento nunca cree una segunda orden.
- No pongas datos completos de tarjeta ni secretos en `details`. Envía solo lo que necesita el equipo de soporte.

### 9. Ejemplos

Los ejemplos de curl, Node, Python y PHP de la sección en inglés se usan tal cual (revisan el estado HTTP antes de leer el JSON, porque un `502` o `504` de un proxy responde HTML). Hay un cuerpo completo por negocio (tienda de ropa, servicios de programación y boosts de World of Warcraft) en la sección 11 en inglés: `type` es tu categoría, `items` lo comprado y `details` lo que necesita el equipo de soporte (talla y envío en la tienda, repositorio y stack en programación, reino y personaje en boosts).
