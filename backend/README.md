# Suportum Backend

**English** | [Español](#español)

---

## English

### Overview

REST API and WebSocket server for Suportum. Built with FastAPI, python-socketio, and aiosqlite (SQLite WAL mode). Designed to run as a single-process, multi-tenant service.

### Requirements

- Python 3.9+ (production VPS runs Python 3.9)
- All dependencies installed inside `.venv`, never globally

### Setup (Windows PowerShell)

```powershell
# Create virtual environment. NEVER install packages globally
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# Install dependencies (no version pins, always latest)
pip install fastapi[standard] python-socketio aiosqlite python-jose passlib gunicorn uvicorn pillow pydantic-settings email-validator

# Copy environment file and fill in values
Copy-Item .env.example .env
# Edit .env: set SECRET_KEY at minimum

# Start development server
uvicorn app.main:socket_app --reload --port 8001
```

### Development Server: Process Management

The dev server runs as a **blocking process** in the terminal. To stop it: `Ctrl+C`.

To check if port 8001 is already in use before starting:

```powershell
# Check if something is already listening on port 8001
Get-NetTCPConnection -LocalPort 8001 -ErrorAction SilentlyContinue

# If the port is busy, find and kill the process:
$pid = (Get-NetTCPConnection -LocalPort 8001 -ErrorAction SilentlyContinue).OwningProcess | Select-Object -First 1
if ($pid) { Stop-Process -Id $pid -Force; Write-Host "Process $pid stopped" }
```

> One instance only: the in-memory rate limiter and Socket.IO sessions break if two processes share port 8001.

### Data Directories

The backend stores data outside the project directory. The code directory contains only source code.

**Development (Windows):** data goes to `%TEMP%\suportum\` automatically. No configuration needed.

**Development (Linux/macOS):** data goes to `/tmp/suportum/` automatically. No configuration needed.

**Production (VPS):** `/tmp` is cleared on reboot. Set persistent paths in `.env`:

```bash
# Recommended paths for Oracle Cloud VPS (outside the project folder)
DATABASE_URL=/home/opc/suportum-data/db/suportum.db
UPLOAD_DIR=/home/opc/suportum-data/uploads
```

Create the directories on first deploy:
```bash
mkdir -p /home/opc/suportum-data/db /home/opc/suportum-data/uploads
```

> Do not create `data/` or `uploads/` inside the project folder. Those belong in the OS temp dir (dev) or a persistent external path (production).

### Environment Variables

| Variable | Description |
|---|---|
| `PROJECT_NAME` | Display name for this instance |
| `SECRET_KEY` | Secret for JWT signing (min 64 hex chars) |
| `DATABASE_URL` | SQLite file path. Leave blank for OS temp default |
| `UPLOAD_DIR` | Directory for uploaded images. Leave blank for OS temp default |
| `CORS_ORIGINS` | Comma-separated allowed origins |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Access token lifetime in minutes (default: 15) |
| `REFRESH_TOKEN_EXPIRE_DAYS` | Refresh token lifetime in days (default: 1) |
| `REFRESH_TOKEN_EXPIRE_MINUTES` | Optional. If set, overrides `REFRESH_TOKEN_EXPIRE_DAYS` (refresh JWT and cookie max_age) |
| `SESSIONS_VALID_AFTER` | Epoch seconds (default: 0 = off). Tokens issued before it are rejected with `AUTH_SESSION_REVOKED`. Set to now and restart to revoke every session |
| `SOCKET_AUTH_GRACE_SECONDS` | Seconds an open socket with an expired token has to send `auth:refresh` before the server disconnects it (default: 30) |

### Session Control (duration and panic button)

All session expiry is decided by the backend. The client only obeys. It is controlled solely by environment variables and a backend restart, so a future dashboard can change them.

**Two tokens:**
- **Access token** (`ACCESS_TOKEN_EXPIRE_MINUTES`, default 15 min): sent with every request. When it expires, the widget silently asks for a new one using the refresh cookie.
- **Refresh token** (`REFRESH_TOKEN_EXPIRE_DAYS`, default 1 day): httpOnly cookie. It sets the real session length and is not extended by activity. When it dies, the widget shows "Your session expired" and asks for login.

A session ends between the refresh lifetime and that lifetime plus one access token (by default, between 24 h and 24 h 15 min). To get closer to the exact hour, lower `ACCESS_TOKEN_EXPIRE_MINUTES`.

**Change how long a session lasts** (edit `.env` and restart the backend; applies to new logins, already issued tokens keep their lifetime):

| I want it to last | Setting |
|---|---|
| 1 minute | `REFRESH_TOKEN_EXPIRE_MINUTES=1` |
| 10 minutes | `REFRESH_TOKEN_EXPIRE_MINUTES=10` |
| 1 day (default) | `REFRESH_TOKEN_EXPIRE_DAYS=1` and no `REFRESH_TOKEN_EXPIRE_MINUTES` |
| 7 days | `REFRESH_TOKEN_EXPIRE_DAYS=7` and no `REFRESH_TOKEN_EXPIRE_MINUTES` |

`REFRESH_TOKEN_EXPIRE_MINUTES`, when set, always wins over days. For testing, `ACCESS_TOKEN_EXPIRE_MINUTES=1` makes the access token renew every minute.

**Panic button: expire every session instantly.** `SESSIONS_VALID_AFTER` is an epoch cutoff (seconds). Any token issued before that moment is rejected with `AUTH_SESSION_REVOKED`, on REST, `/auth/refresh`, `/auth/session` and sockets. Open widgets show "Your session expired" and ask for login.

```powershell
# Windows (PowerShell): current epoch
[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
```

```bash
# Linux (VPS): current epoch
date +%s
```

1. Put the number in `.env`: `SESSIONS_VALID_AFTER=1790000000`.
2. Restart the backend (`sudo systemctl restart suportum` on the VPS).
3. Logins made after the cutoff work normally. You can leave the value in place or set it to `0` (no cutoff). Setting it to `0` makes revoked tokens valid again until they expire on their own, so leaving the value is safer.

**Good to know:**
- **It is global:** it cuts every user of every project on that instance. There is no per-user or per-session cutoff.
- **Multi-session allowed:** one account can be logged in on several browsers or IPs at once. Each login has its own token pair, and logging out in one does not affect the others.
- **Status endpoint:** `GET /api/v1/auth/session` reports whether the session is still valid and renews the access token if needed. The widget calls it when the chat opens, maximizes or restores, and when the tab becomes visible again.
- **Open socket:** the server emits `session:expired` when the session ends and disconnects after `SOCKET_AUTH_GRACE_SECONDS` if no valid token arrives through `auth:refresh`.
- **Refresh cookie:** its path is `/api/v1/auth`. New logins delete the cookie from the old path (`/api/v1/auth/refresh`).

### Production Deployment

```bash
# VPS: set DATABASE_URL and UPLOAD_DIR in .env first
gunicorn app.main:socket_app \
  -k uvicorn.workers.UvicornWorker \
  --workers 1 \
  --timeout 0 \
  --bind 127.0.0.1:8001
```

> `--workers 1` is required: in-memory rate limiting and Socket.IO sessions are not shared across processes.
> `--timeout 0` is required: WebSocket connections are long-lived.
> Do not enable the gunicorn access log (`--access-logfile`): it records the full query string, and `GET /api/v1/orders?q=` carries emails and payment ids. The app has its own request logger that records only the path. Also set the Nginx `log_format` so it does not store query strings for `/api/v1/orders` (log `$uri` instead of `$request`, or turn `access_log` off for that location).

---

### Direct Chats (Inbox)

A direct chat is one conversation per pair of users (`direct_chats` + `direct_chat_members`, room `direct:<min_id>:<max_id>`). Admins and agents start chats with anyone in the project; clients see the chats opened with them and answer. **Only the two participants can read or write in it** (no admin exception). Rules live in `app/core/machines/direct_machine.py`; its table is exported to the frontend with `python -m app.core.machines.export_contract`. Spec: `features/18-feature-direct-inbox.md`.

| Endpoint | Who | Purpose |
|---|---|---|
| `GET /api/v1/direct-chats` | any | The caller's chats (without the deleted ones), one response, no pagination |
| `POST /api/v1/direct-chats` | agent, admin | `{ target_user_id }`: open or get (201 created, 200 existed) |
| `GET /api/v1/direct-chats/search-users?q=` | agent, admin | Up to 10 active users by username (1 to 40 characters) |
| `POST /api/v1/direct-chats/{id}/close` and `/reopen` | agent, admin (participant) | Close (read only) and reopen |
| `DELETE /api/v1/direct-chats/{id}` | participant | Delete for me (hide); reappears when the other writes |
| `POST /api/v1/direct-chats/{id}/read` | participant | Unread count to 0 |

Socket events: `direct:updated { chat }` and `direct:removed { id, room_id }` to the personal room `user:<id>`. The `direct:open` event no longer exists (use `POST /api/v1/direct-chats`). A non participant gets `404` in REST and `FORBIDDEN_ROOM` on sockets, history and uploads. Retention: only CLOSED direct chats older than `MESSAGE_RETENTION_DAYS` are purged (messages, attachment files and the chat); open ones never are.

### Secure Sign-up / Registro seguro (captcha, limits, circuit breaker)

`POST /api/v1/auth/register` is protected in this order (cheap checks first): global circuit breaker and per-IP / global limits, then the sum captcha, then validations and the database. Spec: `features/07-feature-audit-security.md` section 10.

- `GET /api/v1/auth/captcha` returns a drawing challenge for a `<canvas>`: `{ captcha_id, width: 220, height: 80, strokes: [[[x, y], ...], ...], noise: [[[x, y], ...], ...], expires_in }`. The text never leaves the server. Single use, 120 s, not bound to the IP. It is a brake against simple bots, not a defence against a dedicated one: the IP limits, the global limit and the circuit breaker are what matter there.
- Register body adds `captcha_id` and `captcha_answer` (digits only, max 3).
- Public errors: `RATE_LIMITED` (429, `Retry-After` of 30 to 300 s in steps of 30) for EVERY block (IP per minute, IP per hour, global per minute, circuit breaker, captcha failures per IP, captcha generation per IP) and `CAPTCHA_INVALID` (400, body `{ "error": { "code": "CAPTCHA_INVALID", "captcha": { ...new challenge... } } }`) for any captcha failure (missing, expired, reused, unknown or wrong, indistinguishable). No limits, counts or reasons are ever sent; the real reason lives in `security_events` and in the server log (`security_event kind=... ip=... count=...`).
- Circuit breaker: when `REGISTER_GLOBAL_MAX_PER_HOUR` accounts were created in the last 60 minutes (all IPs and projects), every registration answers the same generic `429 RATE_LIMITED` as any other block (no dedicated code) and reopens by itself when the window drops below the limit. Each opening leaves a `REGISTRATION_CIRCUIT_OPEN` row in `security_events` (closed with `resolved_at`, duration and blocked attempts).
- Data: tables `account_creations` and `security_events` (migrations `009_signup_security.sql` and `011_account_creations_uuid.sql`). Read events with `app.core.security_events.list_events(db, kind=None, since=None, limit=100)` (there is no public endpoint yet).
- **Network assumption and real client IP** (`app/core/client_ip.py`, one helper for `/setup`, `/auth` and `/projects/verify` and the server keys): in production the path is Cloudflare, then Nginx on the SAME host, then the backend on `127.0.0.1:8001`. `CF-Connecting-IP` and `X-Forwarded-For` are only believed when the TCP peer is a trusted proxy (`TRUSTED_PROXY_CIDRS`, comma separated CIDRs; empty means the defaults: loopback and private ranges `127.0.0.0/8, ::1/128, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7`). If the peer is not trusted (the backend reached directly from the internet) both headers are ignored and the socket IP is used, so a client cannot forge its IP for the per-IP limits or `allowed_ips`. Behind Nginx the peer is loopback, so behaviour does not change. For `CF-Connecting-IP` to be reliable the origin must only accept Cloudflare ranges (firewall plus Nginx `set_real_ip_from` / `real_ip_header CF-Connecting-IP` with the Cloudflare ranges). Without that, anyone who reaches Nginx can still forge the header, and the per-IP protections degrade to best effort.
- The global sign-up limit and the circuit breaker do not depend on the IP.

| Variable | Default | Meaning |
|---|---|---|
| `REGISTER_IP_MAX_PER_HOUR` | 10 | Accounts per IP, moving 1 h window |
| `REGISTER_IP_MAX_PER_MINUTE` | 2 | Accounts per IP, 60 s window |
| `REGISTER_GLOBAL_MAX_PER_MINUTE` | 30 | Accounts, all IPs, 60 s window |
| `REGISTER_GLOBAL_MAX_PER_HOUR` | 1000 | Circuit breaker threshold (last 60 min) |
| `REGISTER_CAPTCHA_ENABLED` | true | Only turn off in tests or dev |
| `CAPTCHA_TTL_SECONDS` | 120 | Challenge lifetime |
| `CAPTCHA_MAX_FAILS_PER_10MIN` | 10 | Failed captchas per IP before blocking |
| `CAPTCHA_MAX_PER_MINUTE` | 20 | Challenges an IP can request per minute |
| `CAPTCHA_MAX_ACTIVE` | 5000 | Challenges kept in memory (oldest evicted) |
| `ACCOUNT_CREATIONS_RETENTION_DAYS` | 7 | Purge age of `account_creations` |
| `SECURITY_EVENTS_RETENTION_DAYS` | 180 | Purge age of `security_events` (an open circuit event is never purged) |

All must be positive integers (`0` or negative stops the server from starting).

### Project Identity and Key Rotation

Spec: `features/23-feature-project-identity-and-key.md`.

- **Slug**: an internal label with NO access power. `POST /api/v1/setup` ignores any `slug` in the body (silently, no error, no hint). The server always generates it: the project name lowercased and normalized (max 33 chars, `project` if nothing is left) + `-` + 6 random hex characters (`secrets.token_hex(3)`), for example `my-shop-3fa9c1`. Two projects with the same name do not collide and the `/setup` answer is the same whether or not a project with that name exists. On a unique index collision it retries with another code (up to 5 times). The slug is immutable (`PATCH /projects/me` does not accept it).
- **One active `api_key` per project**, regenerable by the admin: `POST /api/v1/projects/me/rotate-key` (admin only, 5 per hour per project, then `429 RATE_LIMITED` with `Retry-After: 3600`). Response, exactly `{ "api_key": "sproj_<32 hex>", "warning": "UPDATE_EVERYWHERE" }` (the frontend resolves the warning text with i18n). The old key stops working at once (`/projects/verify` answers `not_found`, login and register answer `PROJECT_NOT_FOUND`, new socket connections are refused). It does NOT change `domain` (the domain link is kept) and does NOT invalidate user JWTs (they carry `project_id`, not the key). Each rotation leaves a `project_key_rotated` row in `security_events` (project and user, never the key) and a log line without the key.
- **Domain policy per project** (`projects.enforce_domain`, migration `014_project_enforce_domain.sql`, default `1` for new and existing projects): `GET /projects/me` returns `enforce_domain` (boolean) and the admin changes it with `PATCH /projects/me { "enforce_domain": true|false }` (strict boolean, anything else is `400 VALIDATION_ERROR`; agents and clients get `403`). With `true` nothing changes: the domain of the first request is bound and later requests must match (fail closed without `Origin`/`Referer`). With `false` only the `api_key` is checked: any origin is accepted, even without `Origin`/`Referer`, no domain is bound or compared (`domain` is not written) and `/projects/verify` answers `ready`. WARNING: turning it off leaves the `api_key` as the only protection. The decision lives in `app/core/domain.py` (`domain_enforced`, `domain_allowed`). Each real change leaves a `project_domain_policy_changed` row in `security_events` (project, user and new value). The domain is only checked in `GET /projects/verify`: login, register and the Socket.IO handshake never compared it.
- **Connected sockets**: the handshake reads the key from the database on every connection (no cache). Sockets already connected stay in their old namespace (`/<old_key>`) until they reconnect; server initiated pushes (orders, tickets, direct chats, which read the current key to pick the namespace) go to the NEW namespace, so those clients stop receiving them until they reconnect with the new key.

| Piece | What it is | Power |
|---|---|---|
| Public `api_key` (`sproj_...`) | Lives in the browser. It is what decides access in the widget flow. Regenerable by the admin | Identifies the project. A leak is an accepted risk (rotate it) |
| Domain validation (`Origin` / `Referer`) | An extra layer of the browser flow (`/projects/verify`). Per project option `enforce_domain` (default on) | Does not replace the key. Anyone outside a browser can send any `Origin`. Turning it off leaves the `api_key` as the only protection |
| Server key (`sk_live_...`) | ONLY in the merchant backend | Creates paid orders |
| Slug | Internal label generated by the server | None: it never grants access |

### Integrate Payments (order intake)

A merchant site (clothes shop, programming services, game boosts...) sends the confirmation of a paid order to Suportum and it shows up live in the Orders app. Spec: `features/21-feature-order-intake.md`. Guide for merchants with examples: `docs/integrations/order-intake.md`.

**Two keys, two jobs. Nothing that travels through a browser is a secret.**

| Key | Lives in | Used for | NEVER for |
|---|---|---|---|
| Public `api_key` (`sproj_...`) | browser, widget | identify the project in the widget flow | creating paid orders |
| Server key (`sk_live_...`) | ONLY the merchant backend (environment variable) | creating orders confirmed by a payment | being used from a browser |

The public `api_key` can be copied by anyone, and the domain check (`Origin` / `Referer`, b09) only stops a browser on ANOTHER site: `curl` or a script sends any `Origin`. So the domain check does not protect the server to server endpoint. A payment is never confirmed by the browser: the merchant backend verifies it with its gateway (Stripe, PayPal, MercadoPago...) and only then calls `POST /api/v1/integrations/orders` with its server key. Suportum does not verify the payment, it trusts whoever holds the key.

| Endpoint | Who | Purpose |
|---|---|---|
| `POST /api/v1/integrations/orders` | server key | Create an order (`201`), or `200 duplicate: true` on a retry |
| `GET /api/v1/integrations/orders/{order_id}` | server key | Order by Suportum id (uuid) or by `ORD-XXXXXXXX` reference (`404` if missing or from another project) |
| `GET /api/v1/integrations/orders?payment_id=` | server key | Orders of the project with that merchant payment id (up to 50) |
| `POST /api/v1/integrations/keys` | admin | `{ label, allowed_ips? }`: the full key is shown ONCE |
| `GET /api/v1/integrations/keys` | admin | Keys with prefix only, never the key |
| `DELETE /api/v1/integrations/keys/{id}` | admin | Revoke (the row stays as audit) |

- Keys: `sk_live_` + 32 random bytes in base64url. Only the `sha256` and the 12 character prefix are stored (table `project_server_keys`, migration `012_order_intake.sql`). Max 5 active keys per project. Optional list of up to 20 allowed IPs (no ranges). To rotate: create a new key, switch the merchant, revoke the old one.
- Defences, in order: per IP caps (20 failed attempts per minute, 240 requests per minute), `Origin` header forbidden (`403 SERVER_KEY_IN_BROWSER`), lookup by hash with the same answer for missing, malformed, revoked or inactive-project keys (`401 AUTH_TOKEN_INVALID`), allowed IPs (`403 IP_NOT_ALLOWED`), 60 requests per minute per key (`429 RATE_LIMITED` with `Retry-After`). The endpoint never gets CORS headers.
- **Two ids per order**: `id` (uuid made by Suportum, the real identity, always tied to its `project_id`) and `payment_id` (the `payment.id` the merchant sends: free text, NOT unique, NOT validated, never used as a key). `reference` is `ORD-` + the first 8 characters of `id` in uppercase (derived, not stored): it is what a buyer quotes in a ticket. Lookups accept the reference with or without `ORD-`.
- Repeated `payment.id` is not rejected: another order is created and the response carries `"warnings": ["PAYMENT_ID_REPEATED"]` when the same project already had one. The merchant sees it in the `warnings` of that response; the staff panel shows a notice in the order detail (computed by the frontend from the loaded orders, nothing is stored).
- Network retries: optional `Idempotency-Key` header (1 to 120 chars, unique per project). Same key and same body answers `200` with `duplicate: true` and emits nothing; same key with another body answers `409 IDEMPOTENCY_CONFLICT`. Without the header every request creates an order. If an admin deletes an order its `Idempotency-Key` becomes free again.
- `Content-Type: application/json` is recommended but not enforced (the body is read as JSON anyway). `due_at` accepts `YYYY-MM-DD`, `YYYY-MM-DDTHH:MM` and `YYYY-MM-DDTHH:MM:SS` with an optional fraction of 1 to 9 digits and an optional zone (`Z`, `+HH:MM`, `-HH:MM`); a final `Z` is stored as `+00:00`; anything else is `400 VALIDATION_ERROR`. `payment.currency` is exactly 3 uppercase letters.
- Only `payment.status = "paid"` creates an order (`422 PAYMENT_NOT_CONFIRMED`). Body up to 50 KB (`413 UPLOAD_TOO_LARGE`).
- **Every order created through the endpoint is a guest order** (`client_id` always `null`, only agents and admins see it). It is NOT linked to a chat account by email, neither at creation nor later, because sign-up does not verify the email (someone could register with a buyer's email and read their orders). The buyer links it by claiming it with the receipt (`POST /api/v1/orders/claim`, below) or quotes `ORD-XXXXXXXX` or the payment id in a ticket.
- `GET /api/v1/orders` filters, searches, sorts and paginates on the server (b22). Optional parameters, all validated (invalid: `400 VALIDATION_ERROR`): `status` (comma separated), `type` (comma separated, up to 20), `priority` (`low|normal|high|urgent`, a missing priority counts as `normal`), `assignment` (`all|mine|unassigned`, staff only), `source` (`chat|api`, staff only), `agent_id` (`me` allowed, staff), `client_id` (staff), `q` (max 100 chars, case and accent insensitive, searches title, reference with or without `ORD-`, type, client name, agent name, customer email, payment id and external order id; `%`, `_` and `\` are literal), `sort` (`activity` = `updated_at` (default), `created`, `amount`, `priority`), `dir` (`asc|desc`, default `desc`), `limit` (default 500; an explicit `limit` together with `offset` or `sort` is at most 200; without them at most 1000 for compatibility) and `offset` (default 0). Missing amounts always go last and `id` breaks ties. A client only ever sees their own orders, no parameter widens that. Response: `{ orders, total, limit, offset, counts, types }`: `total` is how many match every filter, `counts` is `{ pending, active, taken, completed, cancelled }` with every filter EXCEPT `status`, `types` lists the distinct types (alphabetical, up to 50) with every filter EXCEPT `type`. Without parameters it still returns up to 500 orders, newest activity first.
- `POST /api/v1/orders/claim` (JWT, role `client` only): the buyer links a guest purchase to their account by proving they own the receipt. Body `{ "reference": "ORD-1A2B3C4D", "payment_id": "pi_..." }` (no other field). It succeeds only if, inside the project of the token, a guest API order matches the reference AND the payment id AND its `customer_email` equals the email of the account (case insensitive) and the account is active and not blocked. `200 { order }` with `client_id` set, and `order:updated` (`action: "updated"`) is emitted. EVERY failure (bad format, unknown, wrong payment id, other email, already linked, other project, chat order) answers the same `404 NOT_FOUND`, doing the same work with constant time comparisons. Limits: 5 failures per hour per user and 20 per hour per IP, then `429 RATE_LIMITED` with `Retry-After: 3600` (successes do not count). A linked order cannot be claimed again or unlinked by the client. `security_events`: `order_claim_failed` (aggregated per IP, user and hour, no reference or payment id) and `order_claim_success`. Agents and admins: `403 FORBIDDEN`.
- Security note: the public `api_key` (the one in Vite) and the domain check are not secrets: anyone can copy them. The server key `sk_` is what protects payment intake. The buyer links their purchase to their account by claiming it with their receipt.
- `PATCH /api/v1/orders/{id}` on an order with `source = 'api'`: a client cannot change `details` (`403 FORBIDDEN`) and, for staff, the keys `reference`, `amount`, `currency`, `payment` and `items` keep their original value. A client can still edit `details` of their own chat orders (unchanged). A transition not allowed by the state machine is `400 INVALID_TRANSITION`.
- **Project isolation**: the project always comes from the server key or the JWT, never from the body, URL or parameters. Every SQL on `orders` and `project_server_keys` filters by `project_id` (helper `app/core/orders_scope.py`, enforced by the static test `tests/test_orders_project_scope.py` and the two project test `tests/test_project_isolation.py`).
- Security events (`security_events`): `server_key_invalid` and `server_key_ip_denied` (aggregated per IP and hour), `server_key_created` and `server_key_revoked`. They only carry the key prefix, never the key. The key, the `Authorization` header and the body are never logged.
- **Real IP**: the IP list and the per IP caps use the shared helper described in "Network assumption" above (`TRUSTED_PROXY_CIDRS`). Restrict the origin to Cloudflare in nginx.

### Test Orders Seed Script

`scripts\seed_orders.py` fills a project with 60 realistic orders (reproducible, fixed seed) for UI work. It reads the same database as the app (`DATABASE_URL`) and prints the path before acting. Seeded orders carry `"_seed": "orders-v1"` in `details`; created users are `seed_*` with `@seed.invalid` emails and cannot log in. Besides `details._seed`, every seeded order carries `idempotency_key = seed:orders-v1:NNN`, a column a chat client cannot set: `--clean` only deletes orders with both marks and `seed_*` users of role client or agent (never an admin), and a real order that merely copies `_seed` neither gets deleted nor blocks seeding. If the database is not the development default (`backend/data/suportum.db`) the script prints a warning and requires `--yes` to seed or clean. 12 of the 60 orders follow the API intake contract (`source = 'api'`, guest, `payment_id`, `external_order_id`, `customer_email`, `details.payment`, `details.items` as objects); the reference `ORD-XXXXXXXX` is derived by the backend, it is not seeded. `--clean-legacy` removes the orders of the previous script version (`source='chat'`, no `idempotency_key`, `_seed` and `details.reference` like `ORD-1xxx`, or details with only the mark) for the given project only, in one transaction, printing how many first; it can be combined with `--reset`, and seeding is refused while such orders exist.

```powershell
python scripts\seed_orders.py --project <slug or api_key>            # seed (aborts if already seeded)
python scripts\seed_orders.py --project <slug or api_key> --reset    # remove seeded data and seed again
python scripts\seed_orders.py --project <slug or api_key> --clean    # only remove seeded data
python scripts\seed_orders.py --project <slug or api_key> --yes     # --yes is required when DATABASE_URL is not the dev default
python scripts\seed_orders.py --project <slug or api_key> --clean-legacy # migration: remove orders seeded by the previous script version
python scripts\seed_orders.py --list-projects                        # list available slugs
```

## Error Code Reference

All error responses use the following shape:

```json
{ "error": { "code": "ERROR_CODE" } }
```

Socket.IO error callbacks use:

```json
{ "code": "ERROR_CODE" }
```

No `message` field is ever included. The frontend resolves the code to a localized string via its i18n system.

### Authentication Errors

| Code | HTTP | Trigger |
|---|---|---|
| `AUTH_MISSING_TOKEN` | 401 | Authorization header absent or malformed |
| `AUTH_TOKEN_INVALID` | 401 | JWT signature invalid or payload malformed |
| `AUTH_TOKEN_EXPIRED` | 401 | Access token past its expiry timestamp |
| `AUTH_REFRESH_EXPIRED` | 401 | Refresh token cookie absent or expired |
| `AUTH_SESSION_REVOKED` | 401 | Token issued before `SESSIONS_VALID_AFTER` (all sessions revoked) |

### Authorization Errors

| Code | HTTP | Trigger |
|---|---|---|
| `FORBIDDEN` | 403 | Authenticated user lacks the required role |
| `FORBIDDEN_ROOM` | 403 | User tries to join a room in another project, or a direct chat they do not take part in (it does not reveal whether it exists) |

### Resource Errors

| Code | HTTP | Trigger |
|---|---|---|
| `NOT_FOUND` | 404 | Generic resource not found |
| `USER_NOT_FOUND` | 404 | User ID does not exist in this project |
| `ROOM_NOT_FOUND` | 404 | Room ID does not exist in this project |
| `PROJECT_NOT_FOUND` | 404 | API key unknown or project is inactive |

### Conflict Errors

| Code | HTTP | Trigger |
|---|---|---|
| `USERNAME_TAKEN` | 409 | Username already registered in this project |
| `EMAIL_TAKEN` | 409 | Email address already registered in this project |
| `DATA_IN_USE` | 409 | Public sign-up and public setup: email or username already in use (does not say which). Also when 5 generated slugs in a row collide (practically never). Admin user creation keeps `EMAIL_TAKEN` / `USERNAME_TAKEN` |

### Upload Errors

| Code | HTTP | Trigger |
|---|---|---|
| `UPLOAD_TOO_LARGE` | 413 | File exceeds the configured size limit |
| `UPLOAD_TYPE_NOT_SUPPORTED` | 415 | File is not JPEG, PNG, GIF, or WebP |
| `UPLOAD_CORRUPT` | 422 | Magic bytes do not match declared MIME type |

### Rate Limiting

| Code | HTTP | Trigger |
|---|---|---|
| `RATE_LIMITED` | 429 | Client exceeded the per-IP request threshold, or any sign-up block (limits, circuit breaker, captcha abuse). One code for all, with a coarse `Retry-After` |
| `CAPTCHA_INVALID` | 400 | Sign-up captcha missing, expired, reused or wrong (indistinguishable). The error carries a new `captcha` challenge |

### Payments Integration Errors

| Code | HTTP | Trigger |
|---|---|---|
| `AUTH_TOKEN_INVALID` | 401 | Server key absent, malformed, unknown, revoked or of an inactive project (always the same answer) |
| `SERVER_KEY_IN_BROWSER` | 403 | The intake request carries an `Origin` header: the `sk_` key is never used in a browser |
| `IP_NOT_ALLOWED` | 403 | The key has an IP list and the caller IP is not in it |
| `PAYMENT_NOT_CONFIRMED` | 422 | `payment.status` is not `paid` |
| `IDEMPOTENCY_CONFLICT` | 409 | Same `Idempotency-Key` with a different body |
| `LIMIT_REACHED` | 409 | Maximum of 5 active server keys per project |

### Business Logic Errors

| Code | HTTP | Trigger |
|---|---|---|
| `INVALID_TRANSITION` | 400 | Order status transition not allowed by the state machine (e.g. a completed order cannot change) |
| `MESSAGE_TOO_LONG` | 422 | Message body exceeds 4000 characters |
| `INVALID_ROOM_ID` | 422 | Room ID format validation failed |
| `DIRECT_CLOSED` | 409 | The direct chat is closed (read only). In `POST /upload`: 403 |
| `DIRECT_NOT_CLOSED` | 409 | Reopen a direct chat that is not closed |
| `DIRECT_HIDDEN` | 409 | The caller deleted the direct chat for themselves. In `room:join`, `GET /messages` and `POST /upload`: 403 |
| `TARGET_INACTIVE` | 409 | The other person's account is deactivated |
| `TARGET_BANNED` | 409 | `POST /direct-chats`: the person has an active ban |
| `USER_INACTIVE` | 403 | In a direct chat: the sender's own account is deactivated |
| `USER_BANNED` | 403 | Banned users cannot send messages |
| `CANNOT_CHAT_SELF` | 400 | A chat cannot be opened with yourself |
| `NOT_A_DIRECT_CHAT` | - | Command result: `/close` and `/reopen` are reserved staff commands that only work in a direct chat. Typed in General or Support they answer this code and the message is NOT sent (it used to be sent as literal text) |
| `TARGET_NOT_PARTICIPANT` | - | Command result: in a direct chat `/ban` and `/unban` only accept the other participant |

### Validation and Server Errors

| Code | HTTP | Trigger |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Pydantic request body validation failed |
| `INTERNAL_ERROR` | 500 | Unhandled server exception |
| `SERVICE_UNAVAILABLE` | 503 | Dependency (DB, storage) temporarily unreachable |

---

## Español

### Descripción general

Servidor REST y WebSocket para Suportum. Construido con FastAPI, python-socketio y aiosqlite (modo WAL de SQLite). Diseñado para correr como un proceso único y multi-tenant.

### Requisitos

- Python 3.9+ (el VPS de producción corre Python 3.9)
- Todo instalado dentro de `.venv`, nunca globalmente

### Configuración (Windows PowerShell)

```powershell
# Crear entorno virtual. JAMAS instalar paquetes globalmente
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# Instalar dependencias (sin fijar versiones, siempre la ultima)
pip install fastapi[standard] python-socketio aiosqlite python-jose passlib gunicorn uvicorn pillow pydantic-settings email-validator

# Copiar archivo de entorno y completar valores
Copy-Item .env.example .env
# Editar .env: configurar SECRET_KEY como minimo

# Iniciar servidor de desarrollo
uvicorn app.main:socket_app --reload --port 8001
```

### Servidor de Desarrollo: Gestion de Procesos

El servidor corre como un **proceso bloqueante** en la terminal. Para detenerlo: `Ctrl+C`.

Verificar si el puerto 8001 ya esta en uso antes de arrancar:

```powershell
Get-NetTCPConnection -LocalPort 8001 -ErrorAction SilentlyContinue

# Si el puerto esta ocupado, matar el proceso:
$pid = (Get-NetTCPConnection -LocalPort 8001 -ErrorAction SilentlyContinue).OwningProcess | Select-Object -First 1
if ($pid) { Stop-Process -Id $pid -Force; Write-Host "Proceso $pid detenido" }
```

> Solo una instancia a la vez: el rate limiter en memoria y las sesiones de Socket.IO no funcionan con dos procesos en el mismo puerto.

### Directorios de Datos

El backend guarda datos fuera del directorio del proyecto. La carpeta del proyecto contiene solo codigo.

**Desarrollo (Windows):** los datos van a `%TEMP%\suportum\` automaticamente. Sin configuracion.

**Desarrollo (Linux/macOS):** los datos van a `/tmp/suportum/` automaticamente. Sin configuracion.

**Produccion (VPS):** `/tmp` se borra al reiniciar. Definir rutas persistentes en `.env`:

```bash
DATABASE_URL=/home/opc/suportum-data/db/suportum.db
UPLOAD_DIR=/home/opc/suportum-data/uploads
```

Crear los directorios en el primer deploy:
```bash
mkdir -p /home/opc/suportum-data/db /home/opc/suportum-data/uploads
```

> No crear `data/` ni `uploads/` dentro del proyecto. Esas carpetas pertenecen al temp del OS (dev) o a una ruta persistente externa (produccion).

### Variables de Entorno

| Variable | Descripción |
|---|---|
| `PROJECT_NAME` | Nombre de esta instancia |
| `SECRET_KEY` | Secreto para firma JWT (minimo 64 caracteres hex) |
| `DATABASE_URL` | Ruta del archivo SQLite. Dejar vacio para default del OS |
| `UPLOAD_DIR` | Directorio de imagenes. Dejar vacio para default del OS |
| `CORS_ORIGINS` | Origenes CORS permitidos, separados por comas |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Duracion del access token en minutos (default: 15) |
| `REFRESH_TOKEN_EXPIRE_DAYS` | Duracion del refresh token en dias (default: 1) |
| `REFRESH_TOKEN_EXPIRE_MINUTES` | Opcional. Si se define, manda sobre `REFRESH_TOKEN_EXPIRE_DAYS` (JWT de refresh y max_age de la cookie) |
| `SESSIONS_VALID_AFTER` | Epoch en segundos (default: 0 = sin corte). Los tokens emitidos antes se rechazan con `AUTH_SESSION_REVOKED`. Definirlo a ahora y reiniciar revoca todas las sesiones |
| `SOCKET_AUTH_GRACE_SECONDS` | Segundos que un socket con token vencido tiene para mandar `auth:refresh` antes de que el servidor lo desconecte (default: 30) |

### Control de Sesión (duración y botón de pánico)

Toda la expiración de sesión la decide el backend. El cliente solo obedece. Se controla únicamente con variables de entorno y un reinicio del backend, pensado para que un dashboard futuro pueda cambiarlas.

**Dos tokens:**
- **Access token** (`ACCESS_TOKEN_EXPIRE_MINUTES`, default 15 min): viaja en cada petición. Cuando vence, el widget pide uno nuevo con la cookie de refresh, sin que el usuario lo note.
- **Refresh token** (`REFRESH_TOKEN_EXPIRE_DAYS`, default 1 día): cookie httpOnly. Define la duración real de la sesión, no se renueva con el uso. Cuando muere, el widget muestra "Tu sesión expiró" y pide login.

La sesión cae entre la duración del refresh y esa duración más un access token (por defecto, entre 24 h y 24 h 15 min). Para acercarse a la hora exacta, bajar `ACCESS_TOKEN_EXPIRE_MINUTES`.

**Cambiar cuánto dura la sesión** (editar `.env` y reiniciar el backend; aplica a los logins nuevos, los ya emitidos conservan su duración):

| Quiero que dure | Configuración |
|---|---|
| 1 minuto | `REFRESH_TOKEN_EXPIRE_MINUTES=1` |
| 10 minutos | `REFRESH_TOKEN_EXPIRE_MINUTES=10` |
| 1 día (default) | `REFRESH_TOKEN_EXPIRE_DAYS=1` y sin `REFRESH_TOKEN_EXPIRE_MINUTES` |
| 7 días | `REFRESH_TOKEN_EXPIRE_DAYS=7` y sin `REFRESH_TOKEN_EXPIRE_MINUTES` |

`REFRESH_TOKEN_EXPIRE_MINUTES`, si está definida, siempre manda sobre los días. Para pruebas, `ACCESS_TOKEN_EXPIRE_MINUTES=1` hace que el access token se renueve cada minuto.

**Botón de pánico: expirar todas las sesiones al instante.** `SESSIONS_VALID_AFTER` es un corte en epoch (segundos). Todo token emitido antes de ese momento se rechaza con `AUTH_SESSION_REVOKED`, en REST, `/auth/refresh`, `/auth/session` y socket. Los widgets abiertos muestran "Tu sesión expiró" y piden login.

```powershell
# Windows (PowerShell): epoch actual
[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
```

```bash
# Linux (VPS): epoch actual
date +%s
```

1. Poner el número obtenido en `.env`: `SESSIONS_VALID_AFTER=1790000000`.
2. Reiniciar el backend (`sudo systemctl restart suportum` en el VPS).
3. Para volver a permitir sesiones normales, los logins posteriores al corte funcionan solos. Se puede dejar el valor o ponerlo en `0` (sin corte). Al ponerlo en `0` los tokens revocados vuelven a ser válidos mientras no hayan vencido, por eso conviene dejar el valor en lugar de borrarlo.

**Cosas a saber:**
- **Es global:** corta a todos los usuarios de todos los proyectos de esa instancia. No hay corte por usuario ni por sesión.
- **Multisesión permitida:** una cuenta puede estar logueada en varios navegadores o IPs a la vez. Cada login tiene su propio par de tokens, y cerrar sesión en uno no afecta a los demás.
- **Endpoint de estado:** `GET /api/v1/auth/session` dice si la sesión sigue válida y renueva el access token si hace falta. El widget lo consulta al abrir, maximizar o restaurar el chat y al volver a la pestaña.
- **Socket abierto:** el servidor avisa con el evento `session:expired` al vencer la sesión y desconecta tras `SOCKET_AUTH_GRACE_SECONDS` si no llega un token válido por `auth:refresh`.
- **Cookie de refresh:** su path es `/api/v1/auth`. Los logins nuevos borran la cookie del path anterior (`/api/v1/auth/refresh`).

### Despliegue en Producción

```bash
# VPS: configurar DATABASE_URL y UPLOAD_DIR en .env primero
gunicorn app.main:socket_app \
  -k uvicorn.workers.UvicornWorker \
  --workers 1 \
  --timeout 0 \
  --bind 127.0.0.1:8001
```

> `--workers 1` es obligatorio: el rate limiting en memoria y las sesiones de Socket.IO no se comparten entre procesos.
> `--timeout 0` es obligatorio: las conexiones WebSocket son de larga duracion.
> No actives el access log de gunicorn (`--access-logfile`): registra el query string completo y `GET /api/v1/orders?q=` lleva correos e ids de pago. La app tiene su propio registro de peticiones que guarda solo el path. Ajusta también el `log_format` de Nginx para no guardar query strings en `/api/v1/orders` (registrar `$uri` en lugar de `$request`, o apagar `access_log` en ese location).

---

### Chats Directos (Buzón)

Un chat directo es una conversación por pareja de usuarios (`direct_chats` + `direct_chat_members`, sala `direct:<id_menor>:<id_mayor>`). Admin y agent inician chats con cualquiera del proyecto; el client ve los chats que le abrieron y responde. **Solo los dos participantes pueden leer o escribir** (sin excepción para admin). Las reglas viven en `app/core/machines/direct_machine.py`; su tabla se exporta al frontend con `python -m app.core.machines.export_contract`. Spec: `features/18-feature-direct-inbox.md`.

| Endpoint | Quién | Para qué |
|---|---|---|
| `GET /api/v1/direct-chats` | cualquiera | Los chats de quien consulta (sin los borrados), una respuesta, sin paginar |
| `POST /api/v1/direct-chats` | agent, admin | `{ target_user_id }`: abre u obtiene (201 si crea, 200 si existía) |
| `GET /api/v1/direct-chats/search-users?q=` | agent, admin | Hasta 10 usuarios activos por nombre de usuario (1 a 40 caracteres) |
| `POST /api/v1/direct-chats/{id}/close` y `/reopen` | agent, admin (participante) | Cerrar (solo lectura) y reabrir |
| `DELETE /api/v1/direct-chats/{id}` | participante | Borrar para mí (ocultar); reaparece cuando el otro escribe |
| `POST /api/v1/direct-chats/{id}/read` | participante | No leídos en 0 |

Eventos de socket: `direct:updated { chat }` y `direct:removed { id, room_id }` a la sala personal `user:<id>`. El evento `direct:open` ya no existe (usar `POST /api/v1/direct-chats`). Quien no participa recibe `404` en REST y `FORBIDDEN_ROOM` en sockets, historial y subidas. Retención: solo se purgan los chats directos CERRADOS más viejos que `MESSAGE_RETENTION_DAYS` (mensajes, archivos adjuntos y el chat); los abiertos nunca.

### Registro seguro (captcha, límites, interruptor de circuito)

`POST /api/v1/auth/register` se protege en este orden (lo barato primero): interruptor de circuito global y límites por IP y globales, luego el captcha de suma, luego validaciones y base de datos. Spec: `features/07-feature-audit-security.md` sección 10.

- `GET /api/v1/auth/captcha` devuelve un desafío de dibujo para un `<canvas>`: `{ captcha_id, width: 220, height: 80, strokes: [[[x, y], ...], ...], noise: [[[x, y], ...], ...], expires_in }`. El texto nunca sale del servidor. Un solo uso, 120 s, no atado a la IP. Es un freno contra bots simples, no una defensa contra uno dedicado: ahí mandan los límites por IP, el global y el interruptor de circuito.
- El body de register suma `captcha_id` y `captcha_answer` (solo dígitos, máx 3).
- Errores públicos: `RATE_LIMITED` (429, `Retry-After` de 30 a 300 s en pasos de 30) para TODO bloqueo (IP por minuto, IP por hora, global por minuto, circuito, fallos de captcha por IP, generación de captcha por IP) y `CAPTCHA_INVALID` (400, cuerpo `{ "error": { "code": "CAPTCHA_INVALID", "captcha": { ...desafío nuevo... } } }`) para cualquier fallo de captcha (faltante, vencido, reutilizado, inexistente o incorrecto, indistinguibles). Nunca se envían límites, conteos ni motivos; el motivo real queda en `security_events` y en el log del servidor (`security_event kind=... ip=... count=...`).
- Interruptor de circuito: cuando se crearon `REGISTER_GLOBAL_MAX_PER_HOUR` cuentas en los últimos 60 minutos (todas las IPs y proyectos), todo registro responde el mismo `429 RATE_LIMITED` genérico de cualquier bloqueo (sin código propio) y se reabre solo cuando la ventana baja del límite. Cada apertura deja una fila `REGISTRATION_CIRCUIT_OPEN` en `security_events` (se cierra con `resolved_at`, duración e intentos bloqueados).
- Datos: tablas `account_creations` y `security_events` (migraciones `009_signup_security.sql` y `011_account_creations_uuid.sql`). Los eventos se leen con `app.core.security_events.list_events(db, kind=None, since=None, limit=100)` (todavía no hay endpoint público).
- **Supuesto de red e IP real del cliente** (`app/core/client_ip.py`, un solo helper para `/setup`, `/auth` y `/projects/verify` y las claves de servidor): en producción el camino es Cloudflare, luego Nginx en el MISMO host y luego el backend en `127.0.0.1:8001`. `CF-Connecting-IP` y `X-Forwarded-For` solo se creen cuando el par TCP es un proxy de confianza (`TRUSTED_PROXY_CIDRS`, CIDR separados por coma; vacío significa los valores por defecto: loopback y rangos privados `127.0.0.0/8, ::1/128, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7`). Si el par no es de confianza (el backend alcanzado directo desde internet) ambas cabeceras se ignoran y se usa la IP del socket, así que un cliente no puede falsear su IP para los límites por IP ni para `allowed_ips`. Detrás de Nginx el par es loopback, por lo que el comportamiento no cambia. Para que `CF-Connecting-IP` sea confiable el origen solo debe aceptar rangos de Cloudflare (firewall más `set_real_ip_from` / `real_ip_header CF-Connecting-IP` de Nginx con los rangos de Cloudflare). Sin eso, cualquiera que llegue a Nginx puede falsear la cabecera y las protecciones por IP quedan en mejor esfuerzo.
- El límite global de registro y el interruptor de circuito no dependen de la IP.

| Variable | Defecto | Significado |
|---|---|---|
| `REGISTER_IP_MAX_PER_HOUR` | 10 | Cuentas por IP, ventana móvil de 1 h |
| `REGISTER_IP_MAX_PER_MINUTE` | 2 | Cuentas por IP, ventana de 60 s |
| `REGISTER_GLOBAL_MAX_PER_MINUTE` | 30 | Cuentas, todas las IPs, ventana de 60 s |
| `REGISTER_GLOBAL_MAX_PER_HOUR` | 1000 | Umbral del interruptor de circuito (últimos 60 min) |
| `REGISTER_CAPTCHA_ENABLED` | true | Solo desactivar en tests o desarrollo |
| `CAPTCHA_TTL_SECONDS` | 120 | Vida del desafío |
| `CAPTCHA_MAX_FAILS_PER_10MIN` | 10 | Captchas fallidos por IP antes de bloquear |
| `CAPTCHA_MAX_PER_MINUTE` | 20 | Desafíos que una IP puede pedir por minuto |
| `CAPTCHA_MAX_ACTIVE` | 5000 | Desafíos en memoria (se desaloja el más viejo) |
| `ACCOUNT_CREATIONS_RETENTION_DAYS` | 7 | Edad de purga de `account_creations` |
| `SECURITY_EVENTS_RETENTION_DAYS` | 180 | Edad de purga de `security_events` (un evento de circuito abierto nunca se purga) |

Todas deben ser enteros positivos (`0` o negativo impide arrancar el servidor).

### Identidad del proyecto y rotación de la clave

Spec: `features/23-feature-project-identity-and-key.md`.

- **Slug**: etiqueta interna SIN poder de acceso. `POST /api/v1/setup` ignora cualquier `slug` del cuerpo (en silencio, sin error ni pista). Lo genera siempre el servidor: nombre del proyecto en minúsculas y normalizado (máx. 33 caracteres, `project` si no queda nada) + `-` + 6 hex aleatorios (`secrets.token_hex(3)`), por ejemplo `mi-tienda-3fa9c1`. Dos proyectos con el mismo nombre no chocan y la respuesta de `/setup` es la misma exista o no un proyecto con ese nombre. Si el índice único choca, reintenta con otro código (hasta 5 veces). El slug es inmutable (`PATCH /projects/me` no lo acepta).
- **Una sola `api_key` activa por proyecto**, regenerable por el admin: `POST /api/v1/projects/me/rotate-key` (solo admin, 5 por hora por proyecto, luego `429 RATE_LIMITED` con `Retry-After: 3600`). Respuesta, exactamente `{ "api_key": "sproj_<32 hex>", "warning": "UPDATE_EVERYWHERE" }` (el frontend resuelve el texto del aviso con i18n). La clave anterior deja de funcionar al instante (`/projects/verify` responde `not_found`, login y registro responden `PROJECT_NOT_FOUND`, las conexiones nuevas por socket se rechazan). NO cambia `domain` (el enlace de dominio se conserva) y NO invalida los JWT de usuarios (llevan `project_id`, no la clave). Cada rotación deja una fila `project_key_rotated` en `security_events` (proyecto y usuario, nunca la clave) y una línea de log sin la clave.
- **Política de dominio por proyecto** (`projects.enforce_domain`, migración `014_project_enforce_domain.sql`, por defecto `1` en proyectos nuevos y existentes): `GET /projects/me` devuelve `enforce_domain` (booleano) y el admin lo cambia con `PATCH /projects/me { "enforce_domain": true|false }` (booleano estricto, cualquier otro valor es `400 VALIDATION_ERROR`; agentes y clientes reciben `403`). Con `true` nada cambia: se enlaza el dominio del primer request y los siguientes deben coincidir (falla cerrado sin `Origin`/`Referer`). Con `false` solo se comprueba la `api_key`: se acepta cualquier origen, incluso sin `Origin`/`Referer`, no se enlaza ni se compara dominio (no se escribe `domain`) y `/projects/verify` responde `ready`. ADVERTENCIA: apagarla deja la `api_key` como única protección. La decisión vive en `app/core/domain.py` (`domain_enforced`, `domain_allowed`). Cada cambio real deja una fila `project_domain_policy_changed` en `security_events` (proyecto, usuario y nuevo valor). El dominio solo se comprueba en `GET /projects/verify`: login, registro y el handshake de Socket.IO nunca lo compararon.
- **Sockets conectados**: el handshake lee la clave de la base en cada conexión (sin caché). Los sockets ya conectados siguen en su namespace anterior (`/<clave_vieja>`) hasta reconectar; los envíos iniciados por el servidor (órdenes, tickets, chats directos, que leen la clave vigente para elegir el namespace) van al namespace NUEVO, así que esos clientes dejan de recibirlos hasta reconectar con la clave nueva.

| Pieza | Qué es | Poder |
|---|---|---|
| `api_key` pública (`sproj_...`) | Vive en el navegador. Es la que manda en el flujo del widget. Regenerable por el admin | Identifica el proyecto. Una filtración es un riesgo aceptado (se rota) |
| Validación de dominio (`Origin` / `Referer`) | Una capa adicional del flujo de navegador (`/projects/verify`). Opción por proyecto `enforce_domain` (activa por defecto) | No sustituye a la clave. Fuera de un navegador cualquiera envía el `Origin` que quiera. Apagarla deja la `api_key` como única protección |
| Clave de servidor (`sk_live_...`) | SOLO en el backend del comercio | Crea órdenes pagadas |
| Slug | Etiqueta interna generada por el servidor | Ninguno: nunca da acceso |

### Integrar pagos (ingreso de órdenes)

Un sitio comercial (tienda de ropa, servicios de programación, boosts de juegos...) envía a Suportum la confirmación de una orden pagada y aparece en vivo en la app Órdenes. Spec: `features/21-feature-order-intake.md`. Guía para comercios con ejemplos: `docs/integrations/order-intake.md`.

**Dos claves, dos trabajos. Nada que viaje por un navegador es un secreto.**

| Clave | Vive en | Sirve para | NUNCA sirve para |
|---|---|---|---|
| `api_key` pública (`sproj_...`) | navegador, widget | identificar el proyecto en el flujo del widget | crear órdenes de pago |
| Clave de servidor (`sk_live_...`) | SOLO el backend del comercio (variable de entorno) | crear órdenes confirmadas por pago | usarse desde un navegador |

La `api_key` pública la puede copiar cualquiera, y el chequeo de dominio (`Origin` / `Referer`, b09) solo frena a un navegador en OTRO sitio: `curl` o un script mandan el `Origin` que quieran. Por eso el chequeo de dominio no protege el endpoint server a server. Un pago nunca lo confirma el navegador: el backend del comercio lo verifica con su pasarela (Stripe, PayPal, MercadoPago...) y recién entonces llama a `POST /api/v1/integrations/orders` con su clave de servidor. Suportum no valida el pago, confía en quien tiene la clave.

| Endpoint | Quién | Para qué |
|---|---|---|
| `POST /api/v1/integrations/orders` | clave de servidor | Crear una orden (`201`), o `200 duplicate: true` en un reintento |
| `GET /api/v1/integrations/orders/{order_id}` | clave de servidor | Orden por id de Suportum (uuid) o por referencia `ORD-XXXXXXXX` (`404` si no existe o es de otro proyecto) |
| `GET /api/v1/integrations/orders?payment_id=` | clave de servidor | Órdenes del proyecto con ese id de pago del comercio (hasta 50) |
| `POST /api/v1/integrations/keys` | admin | `{ label, allowed_ips? }`: la clave completa se muestra UNA vez |
| `GET /api/v1/integrations/keys` | admin | Claves solo con prefijo, nunca la clave |
| `DELETE /api/v1/integrations/keys/{id}` | admin | Revocar (la fila queda como auditoría) |

- Claves: `sk_live_` + 32 bytes aleatorios en base64url. Solo se guarda el `sha256` y el prefijo de 12 caracteres (tabla `project_server_keys`, migración `012_order_intake.sql`). Máximo 5 claves activas por proyecto. Lista opcional de hasta 20 IPs permitidas (sin rangos). Para rotar: crear una nueva, cambiarla en el comercio y revocar la vieja.
- Defensas, en orden: topes por IP (20 intentos fallidos por minuto, 240 peticiones por minuto), cabecera `Origin` prohibida (`403 SERVER_KEY_IN_BROWSER`), búsqueda por hash con la misma respuesta para clave ausente, malformada, revocada o de proyecto inactivo (`401 AUTH_TOKEN_INVALID`), IPs permitidas (`403 IP_NOT_ALLOWED`), 60 peticiones por minuto por clave (`429 RATE_LIMITED` con `Retry-After`). El endpoint nunca recibe cabeceras CORS.
- **Dos ids por orden**: `id` (uuid generado por Suportum, la identidad real, siempre atado a su `project_id`) y `payment_id` (el `payment.id` que manda el comercio: texto libre, NO único, NO validado, jamás usado como llave). `reference` es `ORD-` + los 8 primeros caracteres de `id` en mayúsculas (derivada, no se guarda): es lo que el comprador cita en un ticket. Las búsquedas aceptan la referencia con o sin `ORD-`.
- Un `payment.id` repetido no se rechaza: se crea otra orden y la respuesta trae `"warnings": ["PAYMENT_ID_REPEATED"]` si el mismo proyecto ya tenía una. El comercio lo ve en los `warnings` de esa respuesta; el panel del staff muestra un aviso en el detalle de la orden (lo calcula el frontend con las órdenes cargadas, no se guarda nada).
- Reintentos de red: cabecera opcional `Idempotency-Key` (1 a 120 caracteres, única por proyecto). Misma clave y mismo cuerpo responde `200` con `duplicate: true` y no emite nada; misma clave con otro cuerpo responde `409 IDEMPOTENCY_CONFLICT`. Sin la cabecera cada petición crea una orden. Si un admin borra una orden, su `Idempotency-Key` queda libre otra vez.
- `Content-Type: application/json` es recomendado pero no se exige (el cuerpo se lee como JSON igual). `due_at` acepta `YYYY-MM-DD`, `YYYY-MM-DDTHH:MM` y `YYYY-MM-DDTHH:MM:SS` con fracción opcional de 1 a 9 dígitos y zona opcional (`Z`, `+HH:MM`, `-HH:MM`); una `Z` final se guarda como `+00:00`; cualquier otro formato es `400 VALIDATION_ERROR`. `payment.currency` son exactamente 3 letras mayúsculas.
- Solo `payment.status = "paid"` crea orden (`422 PAYMENT_NOT_CONFIRMED`). Cuerpo de hasta 50 KB (`413 UPLOAD_TOO_LARGE`).
- **Toda orden creada por el endpoint es de invitado** (`client_id` siempre `null`, solo la ven agents y admins). NO se vincula a una cuenta del chat por correo, ni al crearla ni después, porque el registro no verifica el correo (alguien podría registrarse con el correo de un comprador y leer sus órdenes). El comprador la vincula reclamándola con su comprobante (`POST /api/v1/orders/claim`, abajo) o cita `ORD-XXXXXXXX` o el id de pago en un ticket.
- `GET /api/v1/orders` filtra, busca, ordena y pagina en el servidor (b22). Parámetros opcionales, todos validados (inválido: `400 VALIDATION_ERROR`): `status` (separado por comas), `type` (separado por comas, hasta 20), `priority` (`low|normal|high|urgent`, una prioridad ausente cuenta como `normal`), `assignment` (`all|mine|unassigned`, solo staff), `source` (`chat|api`, solo staff), `agent_id` (admite `me`, staff), `client_id` (staff), `q` (máx 100 caracteres, sin distinguir mayúsculas ni acentos, busca en título, referencia con o sin `ORD-`, tipo, nombre del cliente, nombre del agente, correo del comprador, id de pago e id externo; `%`, `_` y `\` son literales), `sort` (`activity` = `updated_at` (por defecto), `created`, `amount`, `priority`), `dir` (`asc|desc`, por defecto `desc`), `limit` (por defecto 500; un `limit` explícito junto con `offset` o `sort` es como máximo 200; sin ellos hasta 1000 por compatibilidad) y `offset` (por defecto 0). Los montos ausentes van siempre al final y `id` desempata. Un cliente solo ve sus propias órdenes, ningún parámetro lo amplía. Respuesta: `{ orders, total, limit, offset, counts, types }`: `total` es cuántas cumplen todos los filtros, `counts` es `{ pending, active, taken, completed, cancelled }` con todos los filtros MENOS `status`, `types` lista los tipos distintos (alfabético, hasta 50) con todos los filtros MENOS `type`. Sin parámetros sigue devolviendo hasta 500 órdenes, la actividad más reciente primero.
- `POST /api/v1/orders/claim` (JWT, solo rol `client`): el comprador vincula una compra de invitado a su cuenta probando que tiene el comprobante. Cuerpo `{ "reference": "ORD-1A2B3C4D", "payment_id": "pi_..." }` (ningún otro campo). Solo funciona si, dentro del proyecto del token, una orden de invitado por API coincide con la referencia Y con el id de pago, su `customer_email` es igual al correo de la cuenta (sin distinguir mayúsculas) y la cuenta está activa y no bloqueada. `200 { order }` con `client_id` asignado, y se emite `order:updated` (`action: "updated"`). TODO fallo (formato malo, inexistente, id de pago distinto, otro correo, ya vinculada, de otro proyecto, orden del chat) responde el mismo `404 NOT_FOUND`, haciendo el mismo trabajo con comparaciones en tiempo constante. Límites: 5 fallos por hora por usuario y 20 por hora por IP, luego `429 RATE_LIMITED` con `Retry-After: 3600` (los éxitos no cuentan). Una orden vinculada no se puede reclamar otra vez ni desvincular desde el cliente. `security_events`: `order_claim_failed` (agregado por IP, usuario y hora, sin referencia ni id de pago) y `order_claim_success`. Agents y admins: `403 FORBIDDEN`.
- Nota de seguridad: la `api_key` pública (la de Vite) y la validación de dominio no son secretos: cualquiera puede copiarlas. La clave de servidor `sk_` es la que protege el ingreso de pagos. El comprador vincula su compra reclamándola con su comprobante.
- `PATCH /api/v1/orders/{id}` sobre una orden con `source = 'api'`: un cliente no puede cambiar `details` (`403 FORBIDDEN`) y, para el staff, las claves `reference`, `amount`, `currency`, `payment` e `items` conservan su valor original. Un cliente sí puede editar `details` de sus propias órdenes de chat (sin cambios). Una transición que la máquina de estados no permite es `400 INVALID_TRANSITION`.
- **Aislamiento entre proyectos**: el proyecto sale siempre de la clave de servidor o del JWT, nunca del cuerpo, la URL ni los parámetros. Todo SQL sobre `orders` y `project_server_keys` filtra por `project_id` (helper `app/core/orders_scope.py`, verificado por el test estático `tests/test_orders_project_scope.py` y el test de dos proyectos `tests/test_project_isolation.py`).
- Eventos de seguridad (`security_events`): `server_key_invalid` y `server_key_ip_denied` (agregados por IP y hora), `server_key_created` y `server_key_revoked`. Solo llevan el prefijo de la clave, nunca la clave. La clave, la cabecera `Authorization` y el cuerpo jamás se registran en logs.
- **IP real**: la lista de IPs y los topes por IP usan el helper compartido descrito en "Supuesto de red" (`TRUSTED_PROXY_CIDRS`). Restringe el origen a Cloudflare en nginx.

### Script de Datos de Prueba de Órdenes

`scripts\seed_orders.py` puebla un proyecto con 60 órdenes realistas (reproducibles, semilla fija) para trabajar la interfaz. Usa la misma base que la app (`DATABASE_URL`) y muestra la ruta antes de actuar. Las órdenes sembradas llevan `"_seed": "orders-v1"` en `details`; los usuarios creados son `seed_*` con correo `@seed.invalid` y no pueden iniciar sesión. Además de `details._seed`, cada orden sembrada lleva `idempotency_key = seed:orders-v1:NNN`, una columna que un cliente del chat no puede fijar: `--clean` solo borra órdenes con ambas marcas y usuarios `seed_*` de rol client o agent (jamás un admin), y una orden real que solo copie `_seed` ni se borra ni bloquea la siembra. Si la base no es la de desarrollo por defecto (`backend/data/suportum.db`) el script imprime un aviso y exige `--yes` para sembrar o limpiar. 12 de las 60 órdenes siguen el contrato de ingreso por API (`source = 'api'`, invitados, `payment_id`, `external_order_id`, `customer_email`, `details.payment`, `details.items` como objetos); la referencia `ORD-XXXXXXXX` la deriva el backend, no se siembra. `--clean-legacy` borra las órdenes de la versión anterior del script (`source='chat'`, sin `idempotency_key`, `_seed` y `details.reference` tipo `ORD-1xxx`, o details solo con la marca) solo del proyecto indicado, en una transacción y mostrando antes cuántas; se puede combinar con `--reset`, y sembrar se rechaza mientras existan.

```powershell
python scripts\seed_orders.py --project <slug o api_key>            # siembra (aborta si ya hay datos sembrados)
python scripts\seed_orders.py --project <slug o api_key> --reset    # borra lo sembrado y vuelve a sembrar
python scripts\seed_orders.py --project <slug o api_key> --clean    # solo borra lo sembrado
python scripts\seed_orders.py --project <slug o api_key> --yes      # --yes es obligatorio si DATABASE_URL no es la de desarrollo
python scripts\seed_orders.py --project <slug o api_key> --clean-legacy # migración: borra las órdenes sembradas por la versión anterior del script
python scripts\seed_orders.py --list-projects                       # lista los slugs disponibles
```

## Referencia de Códigos de Error

Todas las respuestas de error usan el siguiente formato:

```json
{ "error": { "code": "CODIGO_DE_ERROR" } }
```

Los callbacks de error de Socket.IO usan:

```json
{ "code": "CODIGO_DE_ERROR" }
```

Nunca se incluye campo `message`. El frontend resuelve el código a un texto localizado via su sistema i18n.

### Errores de Autenticación

| Código | HTTP | Causa |
|---|---|---|
| `AUTH_MISSING_TOKEN` | 401 | Header Authorization ausente o malformado |
| `AUTH_TOKEN_INVALID` | 401 | Firma JWT inválida o payload malformado |
| `AUTH_TOKEN_EXPIRED` | 401 | Access token vencido |
| `AUTH_REFRESH_EXPIRED` | 401 | Cookie de refresh token ausente o vencida |
| `AUTH_SESSION_REVOKED` | 401 | Token emitido antes de `SESSIONS_VALID_AFTER` (todas las sesiones revocadas) |

### Errores de Autorización

| Código | HTTP | Causa |
|---|---|---|
| `FORBIDDEN` | 403 | El usuario autenticado no tiene el rol requerido |
| `FORBIDDEN_ROOM` | 403 | El usuario intenta unirse a una sala de otro proyecto, o a un chat directo en el que no participa (no revela si existe) |

### Errores de Recurso

| Código | HTTP | Causa |
|---|---|---|
| `NOT_FOUND` | 404 | Recurso no encontrado (genérico) |
| `USER_NOT_FOUND` | 404 | ID de usuario no existe en este proyecto |
| `ROOM_NOT_FOUND` | 404 | ID de sala no existe en este proyecto |
| `PROJECT_NOT_FOUND` | 404 | Clave de API desconocida o proyecto inactivo |

### Errores de Conflicto

| Código | HTTP | Causa |
|---|---|---|
| `USERNAME_TAKEN` | 409 | Nombre de usuario ya registrado en este proyecto |
| `EMAIL_TAKEN` | 409 | Correo ya registrado en este proyecto |
| `DATA_IN_USE` | 409 | Registro público y setup público: correo o usuario ya en uso (no indica cuál). También si 5 slugs generados seguidos chocan (prácticamente nunca). La creación por admin conserva `EMAIL_TAKEN` / `USERNAME_TAKEN` |

### Errores de Subida de Archivos

| Código | HTTP | Causa |
|---|---|---|
| `UPLOAD_TOO_LARGE` | 413 | Archivo supera el límite de tamaño configurado |
| `UPLOAD_TYPE_NOT_SUPPORTED` | 415 | El archivo no es JPEG, PNG, GIF ni WebP |
| `UPLOAD_CORRUPT` | 422 | Los magic bytes no coinciden con el MIME declarado |

### Limite de Solicitudes

| Código | HTTP | Causa |
|---|---|---|
| `RATE_LIMITED` | 429 | Cliente superó el umbral de solicitudes por IP, o cualquier bloqueo del registro (límites, circuito, abuso de captcha). Un solo código para todos, con `Retry-After` grueso |
| `CAPTCHA_INVALID` | 400 | Captcha del registro faltante, vencido, reutilizado o incorrecto (indistinguibles). El error trae un `captcha` nuevo |

### Errores de Integración de Pagos

| Código | HTTP | Causa |
|---|---|---|
| `AUTH_TOKEN_INVALID` | 401 | Clave de servidor ausente, malformada, inexistente, revocada o de un proyecto inactivo (siempre la misma respuesta) |
| `SERVER_KEY_IN_BROWSER` | 403 | La petición de ingreso trae cabecera `Origin`: la clave `sk_` no se usa en un navegador |
| `IP_NOT_ALLOWED` | 403 | La clave tiene lista de IPs y la IP de quien llama no está en ella |
| `PAYMENT_NOT_CONFIRMED` | 422 | `payment.status` distinto de `paid` |
| `IDEMPOTENCY_CONFLICT` | 409 | Misma `Idempotency-Key` con otro cuerpo |
| `LIMIT_REACHED` | 409 | Máximo de 5 claves de servidor activas por proyecto |

### Errores de Lógica de Negocio

| Código | HTTP | Causa |
|---|---|---|
| `INVALID_TRANSITION` | 400 | Transición de estado de la orden no permitida por la máquina de estados (ej. una orden completada no puede cambiar) |
| `MESSAGE_TOO_LONG` | 422 | El cuerpo del mensaje supera 4000 caracteres |
| `INVALID_ROOM_ID` | 422 | Formato de ID de sala inválido |
| `DIRECT_CLOSED` | 409 | El chat directo está cerrado (solo lectura). En `POST /upload`: 403 |
| `DIRECT_NOT_CLOSED` | 409 | Reabrir un chat directo que no está cerrado |
| `DIRECT_HIDDEN` | 409 | Quien consulta borró el chat directo para sí. En `room:join`, `GET /messages` y `POST /upload`: 403 |
| `TARGET_INACTIVE` | 409 | La cuenta de la otra persona está desactivada |
| `TARGET_BANNED` | 409 | `POST /direct-chats`: la persona tiene un bloqueo vigente |
| `USER_INACTIVE` | 403 | En un chat directo: la cuenta de quien envía está desactivada |
| `USER_BANNED` | 403 | Un usuario bloqueado no puede enviar mensajes |
| `CANNOT_CHAT_SELF` | 400 | No se puede abrir un chat con uno mismo |
| `NOT_A_DIRECT_CHAT` | - | Resultado de comando: `/close` y `/reopen` son comandos reservados de staff que solo funcionan en un chat directo. Escritos en General o Soporte responden este codigo y el mensaje NO se envia (antes se enviaba como texto literal) |
| `TARGET_NOT_PARTICIPANT` | - | Resultado de comando: en un chat directo `/ban` y `/unban` solo aceptan a la otra persona |

### Errores de Validación y Servidor

| Código | HTTP | Causa |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Validación Pydantic del cuerpo de la solicitud falló |
| `INTERNAL_ERROR` | 500 | Excepción de servidor no controlada |
| `SERVICE_UNAVAILABLE` | 503 | Dependencia (DB, storage) temporalmente no disponible |
