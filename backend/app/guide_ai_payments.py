"""
Parte de /guide-ai sobre el ingreso de ordenes por pago, en JSON estructurado y sin ambiguedad para que otra IA lo consuma:
endpoints, metodos, autenticacion, campos con tipo y restricciones, errores con causa y solucion, flujos, reglas de seguridad,
ejemplos de peticion y respuesta, y glosario. Todo en ingles (guia maquina a maquina).
"""
from typing import Any, Dict, List

BASE_URL = "https://chat.azanolabs.com"
ORDERS_PATH = "/api/v1/integrations/orders"


def _field(path: str, type_: str, required: bool, constraints: str, description: str) -> Dict[str, Any]:
    return {"path": path, "type": type_, "required": required, "constraints": constraints, "description": description}


REQUEST_FIELDS: List[Dict[str, Any]] = [
    _field("type", "string", True, "1 to 100 chars", "Free business category (boosting, clothing, web-development)."),
    _field("title", "string", True, "1 to 200 chars", "Order name shown to agents."),
    _field("external_order_id", "string", False, "max 120 chars, not validated", "The merchant's own order number."),
    _field("customer", "object", True, "no unknown keys", "The buyer."),
    _field("customer.email", "string", True, "valid email, max 254 chars, stored lowercase",
           "Every order is tied to an email. The order is NEVER linked to a chat account by that email: it is always a guest order (client_id null)."),
    _field("customer.name", "string", False, "max 120 chars", "Buyer display name."),
    _field("customer.external_id", "string", False, "max 120 chars", "The buyer's id in the merchant site."),
    _field("payment", "object", True, "no unknown keys", "Payment data. Suportum does not verify it with the gateway."),
    _field("payment.id", "string", True, "1 to 200 chars, free text, NOT unique, NOT validated",
           "The merchant's payment id (gateway or site). Stored as orders.payment_id. Never used as a key."),
    _field("payment.status", "string", True, "must equal 'paid'", "Any other value returns 422 PAYMENT_NOT_CONFIRMED."),
    _field("payment.amount", "number", True, "finite, > 0, <= 1000000000, JSON number (not a string, not boolean)", "Amount paid."),
    _field("payment.currency", "string", True, "exactly 3 uppercase letters (ISO 4217), for example USD", "Currency."),
    _field("payment.provider", "string", False, "max 40 chars", "Gateway name, for example stripe."),
    _field("priority", "string", False, "one of low, normal, high, urgent; default normal", "Order priority."),
    _field("due_at", "string", False,
           "accepted: YYYY-MM-DD, YYYY-MM-DDTHH:MM, YYYY-MM-DDTHH:MM:SS, optional fraction of 1 to 9 digits, optional zone Z or +HH:MM or -HH:MM. A final Z is stored as +00:00. Anything else (20261210, space instead of T, +0000) returns 400 VALIDATION_ERROR",
           "Due date."),
    _field("notes", "string", False, "max 2000 chars", "Free notes for staff."),
    _field("estimated_at", "string", False, "ISO 8601 date or date and time, stored as UTC. Not before 1 day ago nor after 2 years (400 VALIDATION_ERROR). Part of the body hash for idempotency", "Estimated delivery."),
    _field("extra_details", "array", False, "max 20 elements of { label: 1 to 60 chars, value: 0 to 500 chars }, plain text, no other keys. Part of the body hash for idempotency", "Additional data the customer and the staff can read and edit."),
    _field("items", "array", False, "max 50 elements", "What was bought."),
    _field("items[].sku", "string", False, "max 80 chars", "Item code."),
    _field("items[].name", "string", True, "1 to 200 chars (required when items is present)", "Item name."),
    _field("items[].quantity", "integer", True, ">= 1 and <= 1000000 (required when items is present)", "Units."),
    _field("items[].unit_amount", "number", True, "finite, >= 0, <= 1000000000 (required when items is present)", "Price per unit."),
    _field("details", "object", False, "free JSON, depth <= 6, <= 1000 values. Keys reference, amount, currency, priority, due_at, notes, payment, items and any key starting with _ are reserved and ignored",
           "Merchant specific data (server, plan, size, repository)."),
]

REQUEST_HEADERS: List[Dict[str, Any]] = [
    {"name": "Authorization", "required": True, "value": "Bearer sk_live_<key>", "description": "Server key of the merchant backend."},
    {"name": "Content-Type", "required": False, "value": "application/json (recommended)",
     "description": "Recommended, not enforced: the server reads the body as JSON even if the header is missing or another type (text/plain still creates the order). Send it so HTTP libraries and proxies treat the body correctly. The body is at most 51200 bytes."},
    {"name": "Idempotency-Key", "required": False, "value": "string, 1 to 120 chars",
     "description": "Chosen by the merchant per request. Same key and same body returns 200 duplicate true. Same key with another body returns 409 IDEMPOTENCY_CONFLICT. Unique per project."},
    {"name": "Origin", "required": False, "value": "MUST be absent",
     "description": "Browsers always send it. A request with Origin is rejected with 403 SERVER_KEY_IN_BROWSER."},
]

ORDER_SHAPE: Dict[str, str] = {
    "id": "uuid generated by Suportum. The real identity of the order, always tied to its project_id",
    "reference": "ORD- + first 8 characters of id in uppercase. Derived, human readable, what a buyer quotes in a ticket",
    "payment_id": "the merchant payment.id as sent. Free text, not unique, not validated. null for chat orders",
    "external_order_id": "the merchant order number as sent, or null",
    "type": "string", "title": "string",
    "status": "pending | active | taken | completed | settled | cancelled",
    "source": "api (created through the integration) | chat (created in the chat)",
    "customer_email": "lowercase email of the buyer, or null for chat orders",
    "client_id": "null for orders created through the integration (guest order, only agents and admins see it) until the buyer claims it with POST /api/v1/orders/claim. Never linked by email because sign-up does not verify the email",
    "client_name": "account username, else customer name, else customer email",
    "agent_id": "uuid or null", "agent_name": "string or null",
    "details": "object: reference, amount, currency, priority, due_at, notes, payment {id, provider, status}, items, plus the merchant's own keys",
    "created_at": "ISO 8601", "updated_at": "ISO 8601",
}

EXAMPLE_REQUEST: Dict[str, Any] = {
    "type": "boosting",
    "title": "WoW rating boost 1500 to 2100",
    "external_order_id": "BOOST-55120",
    "customer": {"email": "player@mail.com", "name": "Darkmage", "external_id": "user_5512"},
    "payment": {"id": "ch_9Zk", "status": "paid", "amount": 49.9, "currency": "USD", "provider": "stripe"},
    "priority": "urgent",
    "items": [{"sku": "WOW-BOOST-15", "name": "Boost 1500 to 2100", "quantity": 1, "unit_amount": 49.9}],
    "details": {"game": "World of Warcraft", "region": "EU", "realm": "Draenor", "character": "Darkmage", "self_play": False},
}

EXAMPLE_RESPONSE_201: Dict[str, Any] = {
    "order": {
        "id": "9b1f0c52-3d1e-4c8a-9f10-5a7e2d6b8c41",
        "project_id": "2c7d9a64-5e0b-4f3a-8d21-7b6a9c4e1f05",
        "type": "boosting",
        "title": "WoW rating boost 1500 to 2100",
        "details": {
            "reference": "ORD-9B1F0C52", "amount": 49.9, "currency": "USD", "priority": "urgent",
            "payment": {"id": "ch_9Zk", "provider": "stripe", "status": "paid"},
            "items": [{"sku": "WOW-BOOST-15", "name": "Boost 1500 to 2100", "quantity": 1, "unit_amount": 49.9}],
            "game": "World of Warcraft", "region": "EU", "realm": "Draenor", "character": "Darkmage", "self_play": False,
        },
        "status": "pending",
        "client_id": None,
        "client_name": "Darkmage",
        "agent_id": None,
        "agent_name": None,
        "created_at": "2026-12-02T15:04:05Z",
        "updated_at": "2026-12-02T15:04:05Z",
        "source": "api",
        "reference": "ORD-9B1F0C52",
        "payment_id": "ch_9Zk",
        "external_order_id": "BOOST-55120",
        "customer_email": "player@mail.com",
    },
    "duplicate": False,
    "warnings": [],
}

CURL_EXAMPLE = (
    'curl -X POST ' + BASE_URL + ORDERS_PATH + ' -H "Authorization: Bearer $SUPORTUM_SECRET_KEY" '
    '-H "Idempotency-Key: 6f1c2f0e-8a47-4d65-9a3c-2b9d1c0f7e11" -H "Content-Type: application/json" '
    "-d '{\"type\":\"clothing\",\"title\":\"Black hoodie\",\"customer\":{\"email\":\"ana@mail.com\"},"
    "\"payment\":{\"id\":\"ch_3Nx\",\"status\":\"paid\",\"amount\":59.9,\"currency\":\"USD\"}}'"
)

ERRORS: List[Dict[str, Any]] = [
    {"code": "AUTH_TOKEN_INVALID", "http": 401, "cause": "Server key missing, malformed, unknown, revoked, or its project is inactive. The answer is identical on purpose.",
     "solution": "Check SUPORTUM_SECRET_KEY, the header format 'Authorization: Bearer sk_live_...', and that the key was not revoked. Do not use the public sproj_ key."},
    {"code": "SERVER_KEY_IN_BROWSER", "http": 403, "cause": "The request carries an Origin header (made from a browser).", "solution": "Call the endpoint from the merchant backend, never from frontend code."},
    {"code": "IP_NOT_ALLOWED", "http": 403, "cause": "The key has an allowed_ips list and the caller IP is not in it.", "solution": "Add the outgoing IP of the server to the key or use a key without a list."},
    {"code": "VALIDATION_ERROR", "http": 400, "cause": "Invalid body, Idempotency-Key header or query: missing field, wrong type, unknown field, bad email, amount as string, lowercase currency, NaN, details too deep.", "solution": "Fix the request against the field list. Do not retry unchanged."},
    {"code": "UPLOAD_TOO_LARGE", "http": 413, "cause": "Body over 51200 bytes.", "solution": "Trim details and notes."},
    {"code": "PAYMENT_NOT_CONFIRMED", "http": 422, "cause": "payment.status is not 'paid'.", "solution": "Call only after the gateway confirms the payment."},
    {"code": "IDEMPOTENCY_CONFLICT", "http": 409, "cause": "The same Idempotency-Key was used with a different body.", "solution": "Use a new Idempotency-Key for a new request. Reuse a key only to retry the identical request."},
    {"code": "NOT_FOUND", "http": 404, "cause": "No order with that id or reference in the project of the key. Orders of other projects are indistinguishable from missing ones.", "solution": "Check the id."},
    {"code": "RATE_LIMITED", "http": 429, "cause": "More than 60 requests per minute for the key, 20 failed attempts per minute from the IP, or 240 requests per minute from the IP. Includes a Retry-After header in seconds.", "solution": "Wait Retry-After seconds, then retry with the same Idempotency-Key."},
    {"code": "INTERNAL_ERROR", "http": 500, "cause": "Server error.", "solution": "Retry with growing waits, same body, same Idempotency-Key."},
    {"code": "LIMIT_REACHED", "http": 409, "cause": "Key management: 5 active server keys already exist in the project.", "solution": "Revoke a key that is no longer used."},
]

LIMITS: Dict[str, Any] = {
    "requests_per_key_per_minute": 60,
    "failed_attempts_per_ip_per_minute": 20,
    "requests_per_ip_per_minute": 240,
    "body_max_bytes": 51200,
    "active_keys_per_project": 5,
    "allowed_ips_per_key": 20,
    "items_max": 50,
    "details_max_depth": 6,
    "details_max_values": 1000,
    "idempotency_key_length": "1 to 120",
    "payment_id_length": "1 to 200",
    "payment_id_lookup_max_results": 50,
}

SECURITY_RULES: List[str] = [
    "The public api_key (sproj_...) is NOT a secret. It must never be used to create paid orders. The domain check (Origin/Referer) does not protect server to server endpoints.",
    "The server key (sk_live_...) must live only in server side environment variables (for example SUPORTUM_SECRET_KEY). Never in frontend code, mobile apps, repositories, logs or tickets.",
    "A payment is never confirmed by the browser. The merchant backend verifies it with its gateway first. Suportum does not verify the payment: it trusts whoever holds the server key.",
    "Never send an Origin header to the intake endpoints. Requests with Origin are rejected with 403 SERVER_KEY_IN_BROWSER and the endpoints never return CORS headers.",
    "The project is always derived from the server key (or the JWT), never from the body, URL or parameters. Orders of one project can never be read, listed, searched or modified from another.",
    "Keys are shown once at creation and stored only as a sha256 hash plus a 12 character prefix. A lost key cannot be recovered: create another.",
    "Restrict keys with allowed_ips when the server has fixed IPs. Use one key per system. Rotate by creating a new key, deploying it, then revoking the old one.",
    "All authentication failures return the same 401 AUTH_TOKEN_INVALID so nothing reveals whether a key existed or to which project it belonged.",
    "Do not send card data or secrets in details or notes.",
]

FLOW: List[Dict[str, Any]] = [
    {"step": 1, "actor": "customer", "action": "Pays on the merchant website. The browser talks to the payment gateway, never to Suportum."},
    {"step": 2, "actor": "payment gateway", "action": "Confirms the payment to the merchant backend (webhook or API). The merchant verifies it."},
    {"step": 3, "actor": "merchant backend", "action": "POST /api/v1/integrations/orders with 'Authorization: Bearer sk_live_...' and optionally an Idempotency-Key."},
    {"step": 4, "actor": "suportum", "action": "Validates, stores the order (status pending, source api), keeps client_id null (guest order, never linked by email), emits Socket.IO event order:updated with action created to room orders:board of the project namespace, answers 201."},
    {"step": 5, "actor": "agents and admins", "action": "See the order live in the Orders app. A buyer quotes the reference ORD-XXXXXXXX and/or the payment id in a support ticket; staff finds it by reference, payment id or email."},
    {"step": 6, "actor": "merchant backend (optional)", "action": "GET /api/v1/integrations/orders/{order_id} or GET /api/v1/integrations/orders?payment_id=... to read the status (completed, cancelled...)."},
]

IDEMPOTENCY: Dict[str, Any] = {
    "identity": "Idempotency-Key header (per project). payment.id is NOT an idempotency key.",
    "same_key_same_body": "200 with duplicate true and the order already created. No new order, no event.",
    "same_key_other_body": "409 IDEMPOTENCY_CONFLICT. The existing order is untouched.",
    "no_header": "Every request creates a new order.",
    "repeated_payment_id": "Not rejected. A new order is created and the POST response has warnings ['PAYMENT_ID_REPEATED'] when the same project already had an order with that payment.id. The merchant sees it in that response only. The staff panel shows a notice in the order detail, computed by the frontend from the loaded orders (nothing is stored).",
    "deleted_order": "If an admin deletes an order, its Idempotency-Key becomes free again: the same key creates a new order.",
}

KEY_MANAGEMENT: List[Dict[str, Any]] = [
    {"method": "POST", "path": "/api/v1/integrations/keys", "auth": "Bearer JWT (admin only)",
     "body": {"label": "string 1 to 60 chars, required", "allowed_ips": "array of up to 20 IPv4/IPv6 strings, optional, no ranges"},
     "response": "201 {key (shown ONCE), id, label, key_prefix, allowed_ips, created_at}. Header Cache-Control: no-store",
     "errors": ["LIMIT_REACHED (409)", "VALIDATION_ERROR (400)", "FORBIDDEN (403, not admin)"]},
    {"method": "GET", "path": "/api/v1/integrations/keys", "auth": "Bearer JWT (admin only)",
     "response": "{keys: [{id, label, key_prefix, allowed_ips, created_at, last_used_at, revoked_at}]}. Never the key."},
    {"method": "DELETE", "path": "/api/v1/integrations/keys/{id}", "auth": "Bearer JWT (admin only)",
     "response": "204, idempotent. The row stays with revoked_at as audit. A key of another project returns 404 NOT_FOUND."},
]

GLOSSARY: Dict[str, str] = {
    "project": "Isolated space with its own users, chats, tickets and orders.",
    "public_api_key": "sproj_... identifier of the project. Lives in the browser. Not a secret.",
    "server_key": "sk_live_... secret of the merchant backend. Creates paid orders. Shown once, stored as hash.",
    "payment_gateway": "Service that charges the customer (Stripe, PayPal, MercadoPago).",
    "webhook": "Call from the gateway to the merchant backend to report a payment change.",
    "order_id": "The uuid Suportum assigns (orders.id). The real identity.",
    "payment_id": "The merchant payment.id. Free text, not unique, not validated.",
    "reference": "ORD- plus first 8 characters of the order id, uppercase. Quoted by buyers in tickets.",
    "idempotency_key": "Value chosen per request so that repeating it does not create a second order.",
    "guest_order": "Order created through the integration. It is never linked to a chat account: client_id is null. Only agents and admins see it.",
    "orders_app": "Screen inside the chat widget where agents and admins work the orders.",
}


def endpoints() -> List[Dict[str, Any]]:
    """Entradas de `endpoints.integrations`."""
    return [
        {
            "method": "POST",
            "path": ORDERS_PATH,
            "auth": "Bearer sk_live_... (server key of the merchant backend; never from a browser)",
            "description": "Creates an order confirmed by a payment (source api, status pending) and emits order:updated with action created.",
            "headers": REQUEST_HEADERS,
            "body_fields": REQUEST_FIELDS,
            "max_body_bytes": 51200,
            "responses": {
                "201": "{order, duplicate: false, warnings: []}. warnings may contain PAYMENT_ID_REPEATED",
                "200": "{order, duplicate: true, warnings: []} for a retry with the same Idempotency-Key and body",
            },
            "order_shape": ORDER_SHAPE,
            "errors": ["AUTH_TOKEN_INVALID (401)", "SERVER_KEY_IN_BROWSER (403)", "IP_NOT_ALLOWED (403)", "VALIDATION_ERROR (400)",
                       "UPLOAD_TOO_LARGE (413)", "PAYMENT_NOT_CONFIRMED (422)", "IDEMPOTENCY_CONFLICT (409)", "RATE_LIMITED (429)"],
            "example_request": EXAMPLE_REQUEST,
            "example_response_201": EXAMPLE_RESPONSE_201,
            "example_curl": CURL_EXAMPLE,
        },
        {
            "method": "GET",
            "path": ORDERS_PATH + "/{order_id}",
            "auth": "Bearer sk_live_...",
            "description": "Returns {order} for an order of the project of the key. order_id is the Suportum uuid or the reference ORD-XXXXXXXX (prefix optional, case insensitive).",
            "errors": ["NOT_FOUND (404, missing or of another project, never distinguished)", "AUTH_TOKEN_INVALID (401)", "SERVER_KEY_IN_BROWSER (403)", "IP_NOT_ALLOWED (403)", "RATE_LIMITED (429)"],
        },
        {
            "method": "GET",
            "path": ORDERS_PATH + "?payment_id={payment_id}",
            "auth": "Bearer sk_live_...",
            "query_params": {"payment_id": "string, required, max 200 chars"},
            "description": "Returns {orders: [...]} of the project of the key with that payment id. May return several (payment_id is not unique). At most 50, newest first. Empty list when none.",
            "errors": ["VALIDATION_ERROR (400, missing or empty payment_id)", "AUTH_TOKEN_INVALID (401)", "RATE_LIMITED (429)"],
        },
    ] + KEY_MANAGEMENT


PAYMENTS_INTEGRATION: Dict[str, Any] = {
    "summary": "A merchant website sends the confirmation of a paid order to Suportum from its BACKEND with a server key. The order is stored in the project and appears live in the Orders app.",
    "two_keys_model": {
        "public_api_key": {"format": "sproj_...", "lives_in": "browser", "used_for": "identify the project in the chat widget", "never_for": "creating paid orders"},
        "server_key": {"format": "sk_live_<43 chars base64url>", "lives_in": "merchant backend environment variable", "used_for": "creating orders confirmed by a payment", "never_for": "browsers"},
    },
    "flow": FLOW,
    "request_headers": REQUEST_HEADERS,
    "request_fields": REQUEST_FIELDS,
    "order_ids": {
        "id": ORDER_SHAPE["id"], "payment_id": ORDER_SHAPE["payment_id"], "reference": ORDER_SHAPE["reference"],
        "buyer_quotes_in_ticket": "The buyer writes the reference ORD-XXXXXXXX and/or the payment id in a ticket; staff finds the order by reference, payment id or email.",
    },
    "idempotency_and_warnings": IDEMPOTENCY,
    "buyers": {
        "always_guest": "Every order created through the integration has client_id null, even if customer.email matches a chat account. Only agents and admins see it until the buyer claims it.",
        "why": "Sign-up in the chat does not verify the email, so linking by email would let anyone register with a buyer's email and read their orders. Linking may come with email verification in the future.",
        "how_buyer_finds_the_order": "The buyer quotes the reference ORD-XXXXXXXX or the payment id in a support ticket and staff finds the order.",
        "how_buyer_links_the_order": "The buyer claims it with POST /api/v1/orders/claim { reference, payment_id } (JWT of a client). It works only if the account email equals customer.email. Every failure answers the same 404 NOT_FOUND, limited to 5 failures per hour per user and 20 per IP.",
        "security_note": "The public api_key (the one in Vite) and the domain check are not secrets. The server key sk_ is what protects payment intake. The buyer links their purchase to their account by claiming it with their receipt.",
    },
    "lookups": [e for e in endpoints() if e["method"] == "GET" and "orders" in e["path"]],
    "key_management": KEY_MANAGEMENT,
    "errors": ERRORS,
    "limits": LIMITS,
    "security_rules": SECURITY_RULES,
    "best_practices": [
        "Verify the payment with the gateway before calling Suportum.",
        "Send an Idempotency-Key per charge attempt and reuse it on retries.",
        "Retry only on 429 and 5xx, honoring Retry-After.",
        "Show the order reference to the customer.",
        "Decide by the error code, never by text.",
    ],
    "business_mapping_examples": {
        "clothing_store": {"type": "clothing", "items": "each product with sku, size in the name and quantity", "details": ["shipping_method", "address_city", "gift"]},
        "programming_services": {"type": "web-development", "items": "the service or package sold", "details": ["repository", "stack", "revisions_included"], "due_at": "delivery date"},
        "wow_boosts": {"type": "boosting", "items": "the boost purchased", "details": ["game", "region", "realm", "character", "play_hours", "self_play"]},
    },
    "glossary": GLOSSARY,
    "human_guide": "https://chat.azanolabs.com/guide",
}
