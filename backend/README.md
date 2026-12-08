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

# Install dependencies (the list lives in requirements.txt, it includes xlsxwriter for the Excel exports)
pip install -r requirements.txt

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

By default the data lives inside the backend folder, never in the temp folder of the operating system (`/tmp` can be cleared on any reboot and would delete the production database and uploads).

| What | Default | Override |
|---|---|---|
| SQLite database (and its `-wal` and `-shm` files) | `backend/data/suportum.db` | `DATABASE_URL` |
| Uploads (chat images and logos, one folder per project: `<project id>/chat/...` and `<project id>/branding/`) | `backend/uploads/` | `UPLOAD_DIR` |

Both folders are created on start when they do not exist, so a server started on an empty machine works with no manual step. `data/` and `uploads/` are in `.gitignore`. To keep the data outside the repository (recommended in production) set absolute paths in `.env`:

```bash
# Example for the Oracle Cloud VPS
DATABASE_URL=/home/opc/suportum-data/db/suportum.db
UPLOAD_DIR=/home/opc/suportum-data/uploads
```

> Back up `backend/data` (or the folder `DATABASE_URL` points to) before every update. See "Updating the server".

### Environment Variables

| Variable | Description |
|---|---|
| `PROJECT_NAME` | Display name for this instance |
| `SECRET_KEY` | Secret for JWT signing (min 64 hex chars) |
| `DATABASE_URL` | SQLite file path. Leave blank for `backend/data/suportum.db` |
| `UPLOAD_DIR` | Directory for uploaded images. Leave blank for `backend/uploads/` |
| `CORS_ORIGINS` | Declared in `app/config.py` but NOT read by any code. CORS is answered by `app/core/cors.py`, which reflects the request `Origin`. Which site may use a project is decided by `enforce_domain` and the bound domain. CORS does not protect the refresh cookie: the cookie is bound to its site (see Session Control) |
| `PORT` | Declared but NOT read. The port is the one you pass to uvicorn or gunicorn (`--bind`) |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Access token lifetime in minutes (default: 15) |
| `REFRESH_TOKEN_EXPIRE_DAYS` | Refresh token lifetime in days (default: 1) |
| `REFRESH_TOKEN_EXPIRE_MINUTES` | Optional. If set, overrides `REFRESH_TOKEN_EXPIRE_DAYS` (refresh JWT and cookie max_age) |
| `SESSIONS_VALID_AFTER` | Epoch seconds (default: 0 = off). Tokens issued before it are rejected with `AUTH_SESSION_REVOKED`. Set to now and restart to revoke every session |
| `SOCKET_AUTH_GRACE_SECONDS` | Seconds an open socket with an expired token has to send `auth:refresh` before the server disconnects it (default: 30) |
| `LOGIN_RATE_LIMIT_MAX`, `LOGIN_RATE_LIMIT_WINDOW` | Failed logins per email and project, and the window in seconds (default: 5 and 300) |
| `LOGIN_IP_RATE_LIMIT_MAX`, `LOGIN_IP_RATE_LIMIT_WINDOW` | Login attempts per IP, and the window in seconds (default: 30 and 300) |
| `SOCKET_MSG_RATE_MAX`, `SOCKET_MSG_RATE_WINDOW` | `message:send` per user and window in seconds (default: 30 and 60) |
| `REGISTER_*`, `CAPTCHA_*` | Secure sign-up limits, circuit breaker and captcha. See "Secure Sign-up" below and the full list in `.env.example` |
| `SUPPORT_MAX_ACTIVE_CHATS` | Active Support chats allowed per user (default: 3) |
| `MAX_IMAGE_SIZE_MB`, `MAX_IMAGE_DIMENSION_PX` | Chat image size cap and longest side after compression (default: 10 and 1920) |
| `MAX_LOGO_SIZE_MB`, `MAX_LOGO_DIMENSION_PX` | Project logo size cap and longest side (default: 2 and 512) |
| `MESSAGE_RETENTION_DAYS` | Messages older than this are deleted with their files (default: 60) |
| `ACCOUNT_CREATIONS_RETENTION_DAYS`, `SECURITY_EVENTS_RETENTION_DAYS` | Retention of the sign-up counters and of the security log (default: 7 and 180) |
| `TRUSTED_PROXY_CIDRS` | Comma-separated CIDRs whose `CF-Connecting-IP` and `X-Forwarded-For` are trusted. Empty means loopback and private ranges (Nginx on the same host) |
| `ENVIRONMENT` | `production` hides `/docs` |
| `LOG_LEVEL` | `DEBUG`, `INFO`, `WARNING` or `ERROR` |
| `AWS_SES_*` | Optional. Without them the welcome emails are not sent and nothing fails |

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
- **Refresh cookie bound to its site (b41):** login and register store the normalized `Origin` of the request (`scheme://host[:port]`, lowercase, default ports removed) in the claim `org` of the refresh JWT (no claim when the request has no valid `Origin`, for example a script or a `null` origin). `POST /auth/refresh` and `GET /auth/session`, the only readers of the cookie, accept a request with no `Origin` header (not a browser, or a same-origin read) and, when it carries one, only if the token has `org` and it equals the request origin. Anything else answers `401 AUTH_REFRESH_EXPIRED`, the same as an absent or expired cookie: no token, the user's cookie is not cleared, and the security event `refresh_origin_mismatch` is written (at most one per user and origin every 5 minutes). Without this, any site could call `/auth/refresh` with `credentials: 'include'` from a visitor's browser, read the answer (CORS allows it) and keep an access token. It works with `enforce_domain` on or off. Cookies issued before this change carry no `org`: a browser logs in once again. The Bearer access token is not tied to a site.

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

### Updating the server

Migrations are automatic: on every start the backend creates the data folders when missing and runs every `migrations/*.sql` in file name order. There is no manual step and no command. Each script is safe to run again (`IF NOT EXISTS`, or one or more `-- skip-if: <SELECT>` lines: when the SELECT returns a row that block is already applied and is skipped). The latest ones are `019_note_color.sql`, `020_wallet_operations.sql` and `021_user_preferences.sql`. Never edit an applied migration: a schema change is a new numbered file.

```bash
# VPS (bash)
cp -a backend/data ~/suportum-backup-$(date +%F)          # 1. backup, outside the repository
cd /home/opc/projects/suportum && git pull               # 2. code
cd backend && source .venv/bin/activate
pip install -r requirements.txt                          # 3. dependencies (today it adds xlsxwriter)
sudo systemctl restart suportum                          # 4. restart: gunicorn does not reload by itself, the migrations run here
curl -s https://chat.azanolabs.com/api/v1/setup/health   # 5. check: status ok
journalctl -u suportum -n 50 --no-pager                  # no errors
```

`scripts/linux/deploy.sh` does steps 2 to 4 for you (pull, install only when `requirements.txt` changed or newer releases exist, rollback of packages and code when the install or the import fails, restart). For a consistent copy of the SQLite file stop the service first or use `sqlite3 <db> ".backup <file>"`; the `-wal` and `-shm` files belong to the database.

Public branding: `GET /api/v1/setup/branding?api_key=<public key>` returns only that project's branding (an unknown or inactive key answers every field `null`). Without the parameter it answers the oldest active project, so every widget should send it.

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
- **Domain policy per project** (`projects.enforce_domain`, migration `014_project_enforce_domain.sql`, default `1` for new and existing projects): `GET /projects/me` returns `enforce_domain` (boolean) and the admin changes it with `PATCH /projects/me { "enforce_domain": true|false }` (strict boolean, anything else is `400 VALIDATION_ERROR`; agents and clients get `403`). With `true` (T5) the domain is required in `GET /projects/verify` (which also binds the domain of the first request), in `POST /auth/login`, in `POST /auth/register` and in the Socket.IO handshake: the hostname of `Origin` (or `Referer`) must equal the bound `projects.domain`. No `Origin` and no `Referer` (a script, server to server) is rejected exactly like another domain, so with the switch on the `api_key` alone is not enough: whoever needs to call without a browser turns the switch off. A project with no bound domain yet is rejected too and login, register and sockets never bind it (only `/projects/verify` and `/setup` do). The rejection is the SAME one as an invalid `api_key` (`401 AUTH_INVALID_CREDENTIALS` in login and register, `PROJECT_NOT_FOUND` in the handshake), never saying why. Rejections write an aggregated `domain_mismatch` row in `security_events` per IP, surface (`login`, `register`, `socket`) and hour, with the project id and a hit counter, NEVER the received domain. Existing sessions and JWT keep working (the project comes from the token); turning the switch on only affects new logins, registers and connections. Not affected: `/api/v1/integrations/orders*` (server keys) and `/setup`. With `false` only the `api_key` is checked: any origin is accepted, even without `Origin`/`Referer`, no domain is bound or compared (`domain` is not written) and `/projects/verify` answers `ready`. WARNING: turning it off leaves the `api_key` as the only protection. The decision lives in `app/core/domain.py` (`domain_enforced`, `domain_allowed`). Each real change leaves a `project_domain_policy_changed` row in `security_events` (project, user and new value). One helper decides everywhere (`domain_allowed`, wrapped by `enforce_project_domain` for the audit row).
- **Connected sockets**: the handshake reads the key from the database on every connection (no cache). Sockets already connected stay in their old namespace (`/<old_key>`) until they reconnect; server initiated pushes (orders, tickets, direct chats, which read the current key to pick the namespace) go to the NEW namespace, so those clients stop receiving them until they reconnect with the new key.

| Piece | What it is | Power |
|---|---|---|
| Public `api_key` (`sproj_...`) | Lives in the browser. It is what decides access in the widget flow. Regenerable by the admin | Identifies the project. A leak is an accepted risk (rotate it) |
| Domain validation (`Origin` / `Referer`) | With `enforce_domain` on (default) it is required in `/projects/verify`, login, register and the Socket.IO handshake; a request without `Origin` or `Referer` is rejected | Does not replace the key. Anyone outside a browser can send any `Origin`. Turning it off leaves the `api_key` as the only protection |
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
- `GET /api/v1/orders` filters, searches, sorts and paginates on the server (b22). Optional parameters, all validated (invalid: `400 VALIDATION_ERROR`): `status` (comma separated), `type` (comma separated, up to 20), `priority` (`low|normal|high|urgent`, a missing priority counts as `normal`), `assignment` (`all|mine|unassigned`, staff only), `source` (`chat|api`, staff only), `agent_id` (`me` allowed, staff), `client_id` (staff), `q` (max 100 chars, case and accent insensitive, searches title, reference with or without `ORD-`, type, client name, agent name, customer email, payment id and external order id; `%`, `_` and `\` are literal), `payment_state` (staff only, see Order Execution), `sort` (`activity` = `updated_at` (default), `created`, `amount`, `priority`, `estimated`), `dir` (`asc|desc`, default `desc`), `limit` (default 500; an explicit `limit` together with `offset` or `sort` is at most 200; without them at most 1000 for compatibility) and `offset` (default 0). Missing amounts always go last and `id` breaks ties. A client only ever sees their own orders, no parameter widens that. Response: `{ orders, total, limit, offset, counts, types }`: `total` is how many match every filter, `counts` is `{ pending, active, taken, completed, settled, cancelled }` with every filter EXCEPT `status`, `types` lists the distinct types (alphabetical, up to 50) with every filter EXCEPT `type`. Without parameters it still returns up to 500 orders, newest activity first.
- `POST /api/v1/orders/claim` (JWT, role `client` only): the buyer links a guest purchase to their account by proving they own the receipt. Body `{ "reference": "ORD-1A2B3C4D", "payment_id": "pi_..." }` (no other field). It succeeds only if, inside the project of the token, a guest API order matches the reference AND the payment id AND its `customer_email` equals the email of the account (case insensitive) and the account is active and not blocked. `200 { order }` with `client_id` set, and `order:updated` (`action: "updated"`) is emitted. EVERY failure (bad format, unknown, wrong payment id, other email, already linked, other project, chat order) answers the same `404 NOT_FOUND`, doing the same work with constant time comparisons. Limits: 5 failures per hour per user and 20 per hour per IP, then `429 RATE_LIMITED` with `Retry-After: 3600` (successes do not count). A linked order cannot be claimed again or unlinked by the client. `security_events`: `order_claim_failed` (aggregated per IP, user and hour, no reference or payment id) and `order_claim_success`. Agents and admins: `403 FORBIDDEN`.
- Security note: the public `api_key` (the one in Vite) and the domain check are not secrets: anyone can copy them. The server key `sk_` is what protects payment intake. The buyer links their purchase to their account by claiming it with their receipt.
- `PATCH /api/v1/orders/{id}` on an order with `source = 'api'`: a client cannot change `details` (`403 FORBIDDEN`) and, for staff, the keys `reference`, `amount`, `currency`, `payment` and `items` keep their original value. A client can still edit `details` of their own chat orders (unchanged). A transition not allowed by the state machine is `400 INVALID_TRANSITION`.
- **Project isolation**: the project always comes from the server key or the JWT, never from the body, URL or parameters. Every SQL on `orders` and `project_server_keys` filters by `project_id` (helper `app/core/orders_scope.py`, enforced by the static test `tests/test_orders_project_scope.py` and the two project test `tests/test_project_isolation.py`).
- Security events (`security_events`): `server_key_invalid` and `server_key_ip_denied` (aggregated per IP and hour), `server_key_created` and `server_key_revoked`. They only carry the key prefix, never the key. The key, the `Authorization` header and the body are never logged.
- **Real IP**: the IP list and the per IP caps use the shared helper described in "Network assumption" above (`TRUSTED_PROXY_CIDRS`). Restrict the origin to Cloudflare in nginx.

### Notes App

Spec: `features/24-feature-notes.md`. Personal notes: each account (admin, agent or client) sees and edits ONLY its own, nobody else can read them (not even the admin). Table `notes` (migration `015_notes.sql`). Plain text, no sockets (the app refreshes when opened).

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/notes` | `{ notes: [...] }` ordered by `position` ascending |
| `POST /api/v1/notes` `{ title, body?, color? }` | `201 { note }`, goes at the END (`position = max + 1`) |
| `PATCH /api/v1/notes/{id}` `{ title?, body?, color? }` | At least one field. `{ note }`. `color: null` removes the color |
| `DELETE /api/v1/notes/{id}` | `204` |
| `PUT /api/v1/notes/order` `{ ids: [...] }` | `ids` must be EXACTLY the ids of the account notes (none missing, extra or repeated), otherwise `400 VALIDATION_ERROR` and nothing changes. Positions become 0 to n-1. Returns `{ notes }` |

- A note: `{ id, title, body, color, position, created_at, updated_at }`. Limits: title 1 to 100 characters (trimmed), body up to 5000, 200 notes per account (`409 NOTES_LIMIT`, atomic even with parallel requests).
- Note color (b29, migration `019_note_color.sql`, `notes.color TEXT` nullable): exactly `#RRGGBB` (6 hex digits, any case, stored lowercase). `null` or absent means no color and `color: null` in `PATCH` removes it. Anything else (`red`, `#fff`, `rgb(...)`, `javascript:`, 8 digits, spaces, non strings) is `422 NOTE_COLOR_INVALID`: no CSS is ever accepted, to prevent style injection. Existing notes have `color: null`. Reorder and the 200 cap are unchanged.
- Every SQL on `notes` filters `project_id` AND `user_id` taken from the JWT (static test `tests/test_notes_scope.py`). A note of another account or project is `404 NOT_FOUND`, never `403`. Bodies reject unknown fields (`400 VALIDATION_ERROR`). Writes: 120 per minute per user (`429 RATE_LIMITED`, `Retry-After: 60`). Notes are deleted with their user.

### Order Execution (estimated time, payment state, extra details)

Spec: `features/25-feature-order-execution.md`. Three new fields on every order (migration `016_order_execution.sql`, only `ADD COLUMN`, existing rows untouched):

| Field | Who sees it | Who changes it | Notes |
|---|---|---|---|
| `estimated_at` | everyone | agent and admin (`PATCH`), staff on `POST /orders`, the merchant on `POST /integrations/orders` | ISO 8601, answered as UTC `YYYY-MM-DDTHH:MM:SSZ`. Not before 1 day ago, not after 2 years (`400 VALIDATION_ERROR`). `null` clears it. A client sending it gets `403 FORBIDDEN`. Different from `details.due_at` (the limit the merchant sets); both coexist |
| `payment_state` | agent and admin ONLY | admin ONLY, by `PATCH`, only `voided` or `held` | Internal state, separate from `status`. Values: `paid`, `partial`, `voided`, `underpaid`, `overpaid`, `held`, or `null` (no state). `paid`, `partial`, `underpaid` and `overpaid` are reserved for the payment endpoint of b26. A client never receives it (list, detail, create, patch, claim, merchant responses) and gets `403` if it sends it or filters by it. An agent gets `403` if it tries to change it. Nobody sets it on create (`403` client, `400` staff) |
| `extra_details` | everyone (a client only on its own orders) | client (own orders), agent and admin, at any time, also on `api` orders | List of `{ "label": 1 to 60 chars, "value": 0 to 500 chars }`, up to 20, plain text (extra keys, other types or control characters: `400`). Sent complete: it REPLACES the list (`[]` clears). Always a list in responses (empty if none) |

- `extra_details` is the recommended place for additional data of the client and the staff. It is NOT `details`: `details` stays locked for `api` orders (`reference`, `amount`, `currency`, `payment`, `items`). Never use `extra_details` for amounts, payment or references. `POST /orders` still accepts a free `details`.
- `PATCH /api/v1/orders/{id}` accepts `estimated_at`, `payment_state` and `extra_details` next to `status`, `agent_id` and `details` (a body with none of them is `400`). Every edit updates `updated_at` and emits `order:updated` to the staff board room, where `payment_state` is included (clients never join that room).
- `GET /api/v1/orders`: new filter `payment_state` (staff only: comma separated values and/or `none`, for example `held,none`; unknown value `400`; a client gets `403`) and new `sort=estimated` (orders without date go last in both directions). `counts` and `types` keep their shape and apply the new filter like any other.
- `POST /api/v1/integrations/orders` accepts optional `estimated_at` and `extra_details` (same validations; a bad one is `400`). They are part of the body, so they change the idempotency hash: same `Idempotency-Key` with a different value is `409 IDEMPOTENCY_CONFLICT`. The merchant never sees or sends `payment_state` (unknown field `400`). The `estimated_at` range is checked only when the order is about to be CREATED, after the idempotency lookup: a retry of the same body with the same `Idempotency-Key` is a `200` replay even if its `estimated_at` is by now in the past (the format is always validated).
- The content of `extra_details` is never written to logs or `security_events`.
- Seed (`scripts\seed_orders.py`): orders now carry estimated dates (past, close and future), `extra_details` and a mix of payment states.

### Wallet and Order Payments (b26)

- Money is always an **integer in minor units** (cents), never a float. Every account has a ledger of **immutable entries** (`wallet_entries`): there is no route to edit or delete one, a correction is a counter-entry (`reversal_of`, unique per entry). Balance per currency = sum of `asset` (money in) minus sum of `liability` (money out). Currency: `details.currency` of the order, else the project setting `settings.wallet_currency`, else `USD` (see "Currencies" below). Balances are grouped by currency and never converted. Migration `017_wallet.sql` (idempotent). The tables have no foreign keys to `orders` or `users` on purpose: the ledger keeps its history if an order is deleted.
- Order status `settled` ("Completed and paid"). `completed` is no longer terminal: only an admin takes it to `settled`, and only through the payment endpoint (`PATCH` with `status: "settled"` is `400 VALIDATION_ERROR`). Terminal states: `settled` and `cancelled`. Completing (`PATCH status=completed`) an order whose `payment_state` is already `paid` leaves it directly in `settled`. The listing `counts` gains `settled` and `status` accepts it. `PATCH payment_state: "voided"` on an order that still has live wallet movements is `409 PAYMENT_ENDPOINT_REQUIRED` (the ledger must be reversed by the payment endpoint), and so is `PATCH payment_state: "held"` while a `paid` payment is live (on a `settled` or `cancelled` order it is `409 ALREADY_SETTLED` or `409 ORDER_CANCELLED`). These PATCH checks and the `completed` to `settled` decision run inside one write transaction that reads the ledger, so a parallel payment cannot slip through.
- `POST /api/v1/orders/{id}/payment` (JWT, admin only). Body `{ state, amount?, currency?, note? }`, unknown fields are `400`. `state`: `paid`, `partial`, `underpaid`, `overpaid` (move money, `amount` required, integer 1 to 10^12), `voided`, `held` (`amount` must be absent). One atomic transaction (own connection, `BEGIN IMMEDIATE`, an unexpected failure rolls everything back): the order needs an agent (`409 NO_AGENT`) and must not be `cancelled` (`409 ORDER_CANCELLED`) and must not have a live `paid` payment, meaning a `paid` one after the last `voided` (`409 ALREADY_SETTLED`; the LEDGER decides, never the mutable `payment_state` mark, so a `settled` order whose payment was voided can be paid again and stays `settled`); it inserts `order_payments`, credits the agent with an `asset`, charges the client with a `liability` for the same amount when the order has an account (a guest `api` order only credits the agent), sets `payment_state`, and a `paid` payment on a `completed` order sets `settled` (on other statuses it only stores the state). Several partial payments accumulate. `voided` creates the exact counter-entry of every movement of the order not yet reversed, once (`409 ALREADY_VOIDED` afterwards), keeps the order status (a settled order stays settled) and leaves `payment_state = voided`; the order can then be paid again. `held` only marks, no movement, and is refused on a `cancelled` order (`409 ORDER_CANCELLED`), on a `settled` order or with a live `paid` payment (`409 ALREADY_SETTLED`): void the payment first. Optional `Idempotency-Key` (1 to 120 chars, scoped to the project): same key and same body replays the result (`200`, `duplicate: true`, no new movements, no new events), another body is `409 IDEMPOTENCY_CONFLICT`. Response `201`: `{ payment, order, total_paid, entries, duplicate }`, where `payment = { id, order_id, state, amount, currency, note, created_by, created_at }`, `order` is the order with `payment_state`, `entries` are the movements created by the call and `total_paid` is the amount paid so far (a `voided` resets it).
- `GET /api/v1/orders/{id}/payments` (agent and admin): `{ payments, total_paid, currency }`, oldest first.
- `GET /api/v1/wallet` (any role, own wallet): `{ balances: [{ currency, balance, assets, liabilities }], default_currency, counts: { entries, assets, liabilities } }`. The project default currency always appears first (with zeros if it has no movements); any other currency appears only if the account has movements in it.
- `GET /api/v1/wallet/entries` (own movements). Filters: `kind` (`asset|liability`), `currency`, `order_id`, `q` (concept or order title, max 100, ignores case and accents, `%` and `_` literal), `from` and `to` (`YYYY-MM-DD` covering the whole day, or ISO 8601), `sort` (`created` default, `amount`), `dir` (default `desc`), `limit` (default 50, max 100), `offset`. Response `{ entries, total, limit, offset, totals }`, where `totals = [{ currency, balance, assets, liabilities, entries }]` uses the same filters but not the page. A movement: `{ id, user_id, kind, amount, currency, concept, source, order_id, order_reference, order_title, order_payment_id, reversal_of, reversed, created_by, created_at, operation, transfer_id, counterparty }`. `operation` is `topup`, `send_out`, `send_in`, `withdraw_out`, `withdraw_in` or `null` (order movements and adjustments from before b30), `transfer_id` links the two movements of a send or withdraw, `counterparty` is `{ user_id, username }` (current name, same project) or `null` (`username: null` for a deleted account). Extra filter `operation`. For order movements `concept` is a code (`ORDER_PAYMENT`, `ORDER_REVERSAL`) and for admin movements free text. Admin only: `user_id` reads another account of the project; anyone else, or an account of another project, gets `404 NOT_FOUND`.
- `GET /api/v1/wallet/accounts` (admin): `{ accounts: [{ user_id, username, email, role, balances }], total, limit, offset }` for the active accounts of the project. Filters `role`, `q` (username or email), `limit`, `offset`.
- `POST /api/v1/wallet/transfer` (admin). Body `{ operation: "topup"|"send"|"withdraw", user_id?, amount, currency, concept }` (migration `020_wallet_operations.sql`: columns `operation`, `transfer_id`, `counterparty_id`). `topup`: the admin adds balance to self, no balance check, `user_id` absent or the admin, one movement. `send`: from the admin to ANOTHER active account of the same project (`404 NOT_FOUND` otherwise), needs the admin balance in THAT currency; writes a `send_out` (liability) on the admin and a `send_in` (asset) on the target. `withdraw`: takes balance from ANOTHER active account (it needs enough in THAT currency) and gives it to the admin: `withdraw_out` on the account and `withdraw_in` on the admin. Both pairs share `transfer_id` and are written in one transaction. Targeting oneself in send or withdraw, a `user_id` of someone else in topup, and the old `kind` field are `400 VALIDATION_ERROR`. `amount` integer 1 to 10^12, `currency` one of the supported currencies (a well formed code outside the list is `422 CURRENCY_NOT_SUPPORTED`, anything not 3 capital letters is `400 VALIDATION_ERROR`), `concept` 1 to 200 characters. The payer of a send (the admin) or a withdraw (the account) needs enough balance in THAT currency (`409 INSUFFICIENT_BALANCE`): another currency balance never covers it, and a movement never mixes currencies. Optional `Idempotency-Key` (kept on the admin movement): the same key with the same operation and data is a replay that never creates the pair twice, with other data it is `409 IDEMPOTENCY_CONFLICT`. 60 per minute per admin (`429 RATE_LIMITED`). Response `201 { entries, entry (the admin one), balances (the admin ones), duplicate }` (`200` on a replay). Audited as security event `wallet_transfer` (`actor_id`, `operation`, `amount`, `currency`, `counterparty_id`, never the concept).
- Socket: `wallet:updated { user_id, balances }` to the personal room `user:<id>` of each affected account only (both accounts in a send or withdraw) (nobody else can join that room), with only that account balances. Payments also emit `order:updated` to the staff board.
- There is no top up endpoint: the client button is disabled in the widget.

### Maintenance Mode (b27)

Spec: `features/27-feature-maintenance-mode.md`. Migration `018_maintenance_mode.sql` adds to `projects`: `maintenance_enabled` (0/1), `maintenance_message` (nullable, max 200) and `sessions_valid_after` (epoch seconds, default 0). Helpers in `app/core/maintenance.py`.

- `PUT /api/v1/projects/maintenance` (admin only, `403` for others). Body `{ enabled: bool, message?: string }` (strict, unknown fields and wrong types are `400 VALIDATION_ERROR`; a message over 200 characters or with control characters is `422 VALIDATION_ERROR`; the message is trimmed and a blank one is `null`; it is ignored when `enabled` is false). Enabling stores the message and sets `sessions_valid_after = now`, then emits `maintenance:started` to every connected non admin socket of the project and disconnects it. Disabling sets `maintenance_enabled = 0`, clears the message, does NOT touch `sessions_valid_after` and emits `maintenance:ended` to the connected admin sockets. Response `{ maintenance: bool, message: string|null }`. Audited as security event `maintenance_changed` (user and new state, never the text).
- `GET /api/v1/projects/maintenance-status?api_key=...` (public, 60 per minute per IP). Same `api_key` and domain validation as `/projects/verify` but it never binds the domain. Response `{ maintenance: bool, message: string|null }`. An invalid key, an inactive project or a domain that does not match give the SAME answer as a project without maintenance (`{ maintenance: false, message: null }`), so nothing else is revealed and the text never goes to a foreign origin. `GET /projects/verify` also returns `maintenance: bool` (always `false` unless `status` is `ready`).
- While active, every JWT of a non admin (client or agent) is refused by the common REST guard with `503 MAINTENANCE`, body `{ "error": { "code": "MAINTENANCE", "message": "<admin text or null>" } }` (the only error that carries `message`: it is the admin text, not an error text). Login, register, `POST /auth/refresh` and `GET /auth/session` also answer it. Login: credentials are validated first; invalid ones get the normal `401 AUTH_INVALID_CREDENTIALS` (never `503`, no hints); valid ones of a client or agent get `503 MAINTENANCE` with the admin `message` and NO token or cookie is issued; an admin logs in normally. `GET /auth/me` and `GET /projects/verify` keep answering so the widget can show the page (`/auth/me` never answers `503`). The Socket.IO handshake of a non admin emits `error { code: "MAINTENANCE" }` and is refused. Admins are never affected. Not affected: `/api/v1/integrations/orders*` (server to server with `sk_live_`).
- Session cut: a non admin token whose `iat` is lower than `sessions_valid_after` is `401 AUTH_SESSION_EXPIRED` always (with or without maintenance); with a cut active (greater than 0) a token without a valid `iat` counts as expired. Every token this backend issues carries an integer `iat`. The cut applies to the refresh cookie too, so a client cannot renew an old session. Each project has its own cut and flag: another project is never affected.

### Currencies and Multi Currency (b28)

Spec: `features/28-feature-multi-currency.md`. One closed list, a single constant in `app/core/currency.py` (`CURRENCY_DECIMALS`): `USD, EUR, GBP, MXN, COP, CAD, AUD, BRL, ARS, CLP, PEN`, with `COP` and `CLP` at 0 decimals and the rest at 2 (keep it aligned with `frontend/.../lib/money.ts`). Amounts are always integers in minor units and are never converted between currencies.

- `GET /api/v1/projects/currency` (any role): `{ default: "USD", supported: [...], decimals: { USD: 2, ... } }`.
- `PUT /api/v1/projects/currency` (admin only) `{ default: "EUR" }`: stored in `settings.wallet_currency` (the rest of `settings` is kept). Leaves a `currency_changed` security event (user, previous and new currency). It does not touch existing orders, payments or balances. `PATCH /projects/me` also refuses an unsupported `settings.wallet_currency`.
- A well formed code outside the list (a non string, lowercase or with spaces is also outside) is `422 { "error": { "code": "CURRENCY_NOT_SUPPORTED", "supported": [...] } }` in: `PUT /projects/currency`, `POST /orders` and `PATCH /orders/{id}` (`details.currency`, when present), `POST /integrations/orders` (`payment.currency`), `POST /orders/{id}/payment` (`currency`) and `POST /wallet/transfer`. A payment on an old order whose declared currency is outside the list is refused the same way: money is never stored in an unknown currency. A malformed `currency` field in a payment or transfer body (not 3 capital letters) stays `400 VALIDATION_ERROR`.
- An order without currency uses the project default when it is paid. Each order and each movement keeps its own currency. An order with live payments cannot receive a payment in another currency (`400 VALIDATION_ERROR`). A stored default that is not in the list (from before the closed list) falls back to `USD`.
- Wallet: balances per currency (see `GET /wallet` above, with `default_currency`), `GET /wallet/entries?currency=EUR` filters and its `totals` are per currency, never added across currencies. A send or withdraw needs balance in its own currency (`409 INSUFFICIENT_BALANCE`).

### Role Display Names (b31)

Spec: `features/31-feature-role-names.md` and `features/34-feature-role-names-per-language.md`. The admin can change the names shown for the roles `client`, `agent` and `admin`, one name per language (`es` and `en`). Only the displayed text changes: internal roles, tokens and every `role` field of every response stay `client`, `agent`, `admin`. Singular only, the plural is built by the frontend. Stored in `settings.role_names` as `{ client?: { es?, en? }, agent?: { es?, en? }, admin?: { es?, en? } }` (no migration, the rest of `settings` is kept). A role or language without name uses the frontend default. Reading tolerates the old b31 format: a plain string per role counts as that name for every language, and the next save writes the new format.

- `GET /api/v1/projects/role-names` (any authenticated role): `{ role_names: { client: { es: string|null, en: string|null }, agent: { es, en }, admin: { es, en } } }`. Always the 3 roles and the 2 languages, `null` = default.
- `PUT /api/v1/projects/role-names` (admin only). Strict body `{ client?, agent?, admin? }` where each role is `{ es?: string|null, en?: string|null }` or `null` (unknown roles or languages, non strings, a plain string where an object goes and a body that is not an object are `400 VALIDATION_ERROR`). An absent role is not touched, a `null` role clears both of its languages. Inside a role an absent language is not touched and a `null` language clears that language. Each name is trimmed and must have 1 to 24 characters, with no control characters or line breaks and no `<` or `>` (`422 ROLE_NAME_INVALID`). Duplicates are checked per language: inside one language the names of the three roles cannot repeat, ignoring case and accents, and that includes names already stored (`422 ROLE_NAME_DUPLICATE`). The same text in different languages is valid. Nothing is saved if any field fails. Answers the same object as the GET. A call that changes nothing saves nothing, audits nothing and sends no event.
- `DELETE /api/v1/projects/role-names` (admin only): removes `role_names` from `settings`, `204`.
- `PATCH /projects/me` with `settings.role_names` goes through the same validation, in the new format (a plain string as a role value is `400 VALIDATION_ERROR`). The object replaces everything stored, `null` resets the names.

Spec: `features/32-feature-public-button-label.md`. The label of the floating chat button lives in `settings.button_label` (no migration, the rest of `settings` is kept) and the widget reads it before login.

- `GET /api/v1/setup/branding` (public, same auth and rate limit as before) returns `{ logo_url, project_name, button_label, position, home_title, theme, button_style }` (`position` is described in the b33 block, `home_title` in the b36 block, `theme` in the b37 block and `button_style` in the b38 block below). `button_label` is the trimmed text (at most 60 characters, cut to 60 if the stored value is longer) or `null` when it is missing, empty, only spaces or not a string. With no project: `{ logo_url: null, project_name: null, button_label: null, position: null, home_title: null, theme: null, button_style: null }`.
- `PATCH /projects/me` with `settings.button_label`: it must be a string, trimmed, 1 to 60 characters, with no control characters or line breaks and no `<` or `>` (`422 BUTTON_LABEL_INVALID`, also for a non string). `null`, an empty string or only spaces removes the key. Nothing is saved if it fails. No socket event is sent.
- Security event `data_exported` (`{ user_id, resource, rows }`, one row per generated Excel file, never the filters or the content). See "Excel Export (b35)".
- Security events `role_names_changed` (`{ user_id, roles, languages }`, the touched internal roles and the touched languages in the order `es`, `en`) and `role_names_reset` (`{ user_id, roles }`): never the texts.
- Socket.IO: after a change or reset the server emits `roles:updated` (no payload) to every socket of the project namespace (`/<api_key>`) so clients reload the names.

Spec: `features/33-feature-public-button-position.md`. `settings.position` (corner of the floating chat button) is the DEFAULT position of the project, and each user can pick their own on their device (frontend only, nothing per user on the server). No migration.

- `GET /api/v1/setup/branding` adds `position`: one of `bottom-right`, `bottom-left`, `top-right`, `top-left` when `settings.position` is a string that matches one of them after trimming and lowercasing, otherwise `null` (missing, empty, not a string or any other value, so an invalid value already stored never breaks anything). With no project: `position: null`. The other fields do not change.
- `PATCH /projects/me` with `settings.position`: it must be a string with one of the four values (trimmed and lowercased when saved), otherwise `422 POSITION_INVALID` with no `message` and nothing from the PATCH is saved. `null`, an empty string or only spaces removes the key (the project then has no default). A PATCH without the key does not touch it. Admin only, as before. No socket event.

Spec: `features/36-feature-home-title.md`. `settings.home_title` is the custom title of the widget home screen, one per language (`es` and `en`, the `LANGS` of `role_names`). Inside each app the title is the app's own and cannot be changed. An empty language uses the default text of that language in the frontend. Per project, no migration.

- `GET /api/v1/setup/branding` adds `home_title`: `{ es, en }` with each text trimmed and cut to 30 characters, `null` where a language has no text, or `null` as a whole when no language has text (also when the stored value is corrupt or not an object). With no project: `home_title: null`. The other fields do not change. It is public and not sensitive data (it shows in the widget header).
- `PATCH /projects/me` with `settings.home_title` (replaces the whole map): an object `{ es?: string|null, en?: string|null }`. Each text is trimmed, 1 to 30 characters, with no control characters or line breaks and no `<` or `>`. `null`, an empty text or only spaces removes that language. `null`, `{}` or an object with every language empty removes the key. Any other shape (not an object or null, unknown language key, a value that is not a string or null, an invalid text or longer than 30) is `422 HOME_TITLE_INVALID` with no `message` and nothing from the PATCH is saved. A PATCH without the key does not touch it. Admin only, as before, always scoped by `project_id`. No socket event.

### Theme default and personal preference (b37)

Spec: `features/37-feature-theme-default-and-preference.md`. Two levels of visual theme, one closed list in `app/core/theme.py` (`VALID_THEMES`: `crew-dragon`, `light-clean`, `dark`, `cyber-soft`, `dusk`, `matrix`, `cyber-human`, `stranger-things`, `light`, `le-art`; the obsolete id `dark-dragon` still works and is saved and returned as `crew-dragon`). `crew-dragon` is the product default: the frontend applies it when there is no theme and the backend never writes it by itself.

- `PATCH /projects/me` with `settings.theme` (project default theme, admin only): one of the list (trimmed and lowercased when saved, never the obsolete id). `null`, an empty text or only spaces removes the key. Any other value (not a string, not in the list) is `422 THEME_INVALID` with no `message` and nothing from the PATCH is saved. Values already stored (obsolete id or garbage) are tolerated when read, not migrated.
- `GET /api/v1/setup/branding` adds `theme`: the normalized id, or `null` when it is missing or invalid. Public and not sensitive. With no project: `theme: null`. The other fields do not change.
- Migration `021_user_preferences.sql`: `users.preferences TEXT NOT NULL DEFAULT '{}'` (JSON of account preferences, today only `theme`). Same `skip-if` style as the previous ones; existing users keep `{}` and no data is lost.
- `GET /api/v1/auth/me` returns `preferences: { theme }` (the personal theme id, or `null` when there is none, the JSON is corrupt or the stored theme is invalid). Login, refresh and session do not return the user with that model, so they are unchanged.
- `PATCH /api/v1/auth/me/preferences` (any authenticated role, always the session user, filtered by `id` and `project_id`): body `{ "theme": id | null }`. A missing key changes nothing; `null`, empty or only spaces removes it (the project default applies again). Response `200 { "preferences": { "theme": id | null } }`. Errors: `422 THEME_INVALID` (unknown theme or not a string or null), `422 VALIDATION_ERROR` (body that is not an object, or unknown keys), `429 RATE_LIMITED` with `Retry-After` (30 per minute per user), `401` without a session. No security event and no socket event (a visual preference, not sensitive data).

### Button style default (b38)

Spec: `features/38-feature-button-style.md`. The closed chat button can have 9 styles. The admin picks the project default and each user can pick their own on their device (frontend only). One closed list in `app/core/button_style.py` (`VALID_STYLES`: `beacon`, `dot`, `outline`, `pill`, `neon`, `glass`, `hex`, `radar`, `bubble`). `beacon` is the current style and the default when none is saved: the backend never writes it by itself. Per project (`project_id`), no migration: it lives in `settings.button_style`.

- `PATCH /projects/me` with `settings.button_style` (project default style, admin only): one of the list (trimmed and lowercased when saved). `null`, an empty text or only spaces removes the key. Any other value (not a string, not in the list) is `422 BUTTON_STYLE_INVALID` with no `message` and nothing from the PATCH is saved. A PATCH without the key does not touch it. No socket event.
- `GET /api/v1/setup/branding` adds `button_style`: the normalized id, or `null` when it is missing or invalid (the frontend then applies `beacon`). Public and not sensitive. With no project: `button_style: null`. The other fields do not change.

### Review fixes (b39)

Spec: `features/39-feature-review-fixes.md`. Corrections confirmed by a broad review.

- `PATCH /projects/me` with `settings.logo_url` (admin only) no longer stores any text: it accepts `null` (removes the logo and its file, like `DELETE /projects/me/logo`), the current value, or the EXACT path `/uploads/<your project id>/branding/<simple file name>` of a file that exists in that directory of your own project (the `logo_url` that `POST /projects/me/logo` returned, which is what the frontend sends after uploading). Another project, `..`, extra slashes, odd characters or a value that is not a string is `422 LOGO_URL_INVALID` (only `code`) and nothing from the PATCH is saved. Before this, an admin could point `logo_url` at a file of another project and delete it with the logo endpoints.
- The logo file delete (`POST` and `DELETE /projects/me/logo`, and `PATCH` with `null`) only removes files under `UPLOAD_DIR/<project id>/branding/` of the calling project, compared with `Path.relative_to` (never with a string prefix). A stored value that points anywhere else is ignored and cleared without touching any file.
- `GET /api/v1/setup/branding` accepts the optional query parameter `api_key` (the public key of the project, the same one `/projects/verify` and `/projects/maintenance-status` use). With a valid key it returns ONLY the branding of that project. With an unknown or inactive key it returns the empty shape (`{ logo_url: null, project_name: null, button_label: null, position: null, home_title: null, theme: null, button_style: null }`), the same for both cases. Without the key (old widgets) it keeps the old behavior but deterministic: the oldest active project (`ORDER BY created_at ASC, id ASC`). Nothing more is exposed than before.
- Changing `settings.role_names` through `PATCH /projects/me` records the same `role_names_changed` security event as `PUT /projects/role-names` (same payload, never the texts), only when the names really change.
- Migration `020_wallet_operations.sql` is now safe against a crash: the runner (`run_migrations`) accepts several `-- skip-if:` lines in one script, each opening a block that is skipped or run on its own. 020 has one block per `ALTER` and one for the index, so a database left with only the first column finishes complete on the next start. The final result is the same as before and a database that already applied it is left untouched.

### Excel Export (b35)

Spec: `features/35-feature-excel-export.md`. Three downloads for the team (admin and agent) that produce a real `.xlsx` file built on the server: the data leaves with the permissions and the `project_id` filter of the listing, the frontend only downloads. It needs `xlsxwriter` (pure Python, listed in `requirements.txt`): **on the VPS run `pip install -r requirements.txt` when deploying.**

- `GET /api/v1/orders/export`: same filters, validations and sort as `GET /orders` (`status`, `type`, `priority`, `assignment`, `source`, `q`, `payment_state`, `sort`, `dir`, `client_id`, `agent_id`), without `limit` or `offset`: every matching row. The WHERE is built by one shared function. `admin` and `agent` only (`403 FORBIDDEN` for `client`).
- `GET /api/v1/wallet/entries/export`: same filters as `GET /wallet/entries` (`kind`, `operation`, `currency`, `order_id`, `q`, `from`, `to`, `sort`, `dir`, `user_id`). Own account for admin and agent; `user_id` of another account only for the admin (`404 NOT_FOUND` otherwise, the same rule as the listing). `403` for `client`.
- `GET /api/v1/wallet/accounts/export`: same filters as `GET /wallet/accounts` (`role`, `q`). Admin only, like the listing.
- `lang` (`es` or `en`, the languages of `role_names`; missing or invalid falls back to `en`): language of the headers, of the status, priority, payment state and operation labels and of the role names (the custom name of b34 for that language, the default name otherwise). The fixed texts live in `app/core/exports.py`, not in the frontend.
- Answer: `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="suportum-<orders|wallet-entries|wallet-accounts>-YYYY-MM-DD.xlsx"` (UTC date), `Cache-Control: no-store`. The file is built in memory and outside the event loop (`run_in_threadpool`, there is one worker).
- Cap: `MAX_EXPORT_ROWS = 10000` (in `exports.py`). Over it the answer is `422 { "error": { "code": "EXPORT_TOO_LARGE" } }` and nothing is generated: narrow the filters. Without rows the file only has the header.
- Limit: 10 exports per minute per user, shared by the three endpoints (`429 RATE_LIMITED` with `Retry-After: 60`).
- Audit: security event `data_exported` (`info`) with `{ user_id, resource, rows }` (`resource` is `orders`, `wallet_entries` or `wallet_accounts`) and the IP, written only when the file was generated. Never the filters or the content.
- One sheet per file. Orders: reference (`ORD-XXXXXXXX`), title, type, status, priority, amount and currency (from `details`), client, agent, source, payment state, customer email, external reference (`external_order_id`), created, updated, estimated delivery. Movements: date, type, operation, amount, currency, concept (the `ORDER_PAYMENT` and `ORDER_REVERSAL` codes translated), order (title, or the reference). Accounts: user, email, role and one balance column per currency that has movements among the exported accounts (the project default first). The client and agent column headers of the orders sheet use the role names.
- Amounts are numbers in major units: the wallet integers (minor units) are divided by the decimals of the currency (CLP and COP have none) and `details.amount` is already in major units. Dates are real Excel dates in UTC. Bold header, frozen first row, autofilter and column widths.
- Sheet safety: no user text becomes a formula. Every text is written with `write_string` (workbook with `strings_to_formulas`, `strings_to_numbers` and `strings_to_urls` off) and a text that starts with `=`, `+`, `-`, `@`, tab or carriage return gets a `'` in front, in case the file is exported to CSV. Tests: `tests/test_excel_export.py`.

### Reference catalogs (b40)

Spec: `features/40-feature-docs-refresh.md`. The full versions are served by the API itself: `/guide` (human page, EN and ES) and `/guide-ai` (JSON for tools and AI agents, keys `project_settings`, `rate_limits`, `security_events` and `operations`). The guardian test `tests/test_guide_coverage.py` fails when a route, a socket event or a security event kind of the code is missing from the guides.

**Project settings.** Changed with `PATCH /api/v1/projects/me { name?, settings?, enforce_domain? }` (admin only). `settings` is merged at the top level: a key you send replaces that key whole (`home_title` and `role_names` replace their whole map) and keys you do not send keep their value. Every key with a validator is checked before anything is written: one invalid key rejects the whole PATCH with its code and nothing is saved. `null`, an empty text or only spaces removes `button_label`, `position`, `button_style`, `theme` and `home_title`.

| Key | Type | Error code | Who sees it | Changed by |
|---|---|---|---|---|
| `theme` | closed list of ids | `THEME_INVALID` (422) | public, `GET /setup/branding` | PATCH |
| `button_label` | text, trimmed, max 60 | `BUTTON_LABEL_INVALID` (422) | public | PATCH |
| `position` | closed list of corners | `POSITION_INVALID` (422) | public | PATCH |
| `button_style` | closed list of ids | `BUTTON_STYLE_INVALID` (422) | public | PATCH |
| `home_title` | `{ es?, en? }`, 1 to 30 characters each | `HOME_TITLE_INVALID` (422) | public | PATCH |
| `role_names` | `{ client?, agent?, admin? }`, each `{ es?, en? }` | `ROLE_NAME_INVALID`, `ROLE_NAME_DUPLICATE` (422), `VALIDATION_ERROR` (400) | any logged user | `PUT` and `DELETE /projects/role-names`, or PATCH |
| `wallet_currency` | currency code from the closed list | `CURRENCY_NOT_SUPPORTED` (422) | any logged user | `PUT /projects/currency`, or PATCH |
| `logo_url` | path under `/uploads/<project id>/branding/` | `LOGO_URL_INVALID` (422) | public | `POST` and `DELETE /projects/me/logo`, or PATCH `null` |
| `language` | text, not validated | none | admin only | `POST /setup`, or PATCH |

`name`, `enforce_domain`, `maintenance` and `api_key` are separate columns (`PATCH`, `PUT /projects/maintenance` and `POST /projects/me/rotate-key`). Any other key inside `settings` is stored as sent, returned by `GET /projects/me`, and never read nor sent to `/setup/branding`. When a widget prop has the same name, the value saved by the admin wins. The exact order for each option is in the package README, section "Who controls what".

**Request limits.** Exceeded limits answer `429 { "error": { "code": "RATE_LIMITED" } }` (an error event `{ code: "RATE_LIMITED" }` on sockets). Buckets are in memory, per process: a restart clears them.

| Limit | Applies to | Cap and window | Keyed by | `Retry-After` |
|---|---|---|---|---|
| `login_ip` | `POST /auth/login` | 30 attempts, 300 s | IP | no |
| `login_account` | `POST /auth/login` | 5 failed attempts, 300 s | email and project | no |
| `register` | `POST /auth/register` | 2 per minute and 10 per hour per IP, 30 per minute global | IP and global | 30 to 300 s, same answer for every cause |
| `captcha_generation` | `GET /auth/captcha` | 20 challenges, 60 s | IP | 30 to 300 s |
| `captcha_failures` | `POST /auth/register` | 10 wrong captchas, 600 s | IP | 30 to 300 s |
| `setup` | `POST /setup` | 3 projects, 86400 s | IP | no |
| `verify` | `GET /projects/verify` | 30, 60 s | IP | no |
| `maintenance_status` | `GET /projects/maintenance-status` | 60, 60 s | IP | no |
| `rotate_key` | `POST /projects/me/rotate-key` | 5, 3600 s | project | 3600 |
| `preferences` | `PATCH /auth/me/preferences` | 30, 60 s | user | 60 |
| `notes_write` | notes writes | 120, 60 s | user | 60 |
| `order_claim` | `POST /orders/claim` | 5 failed per user and 20 per IP, 3600 s | user and IP | 3600 |
| `export` | the three `/export` endpoints | 10, 60 s, shared | user | 60 |
| `wallet_transfer` | `POST /wallet/transfer` | 60, 60 s | admin | 60 |
| `direct_list`, `direct_open`, `direct_search`, `direct_action` | direct chats | 60, 20, 30 (10 s) and 60 per 60 s | user | no |
| `server_key_ip_total`, `server_key_ip_failures`, `server_key` | `/integrations/orders` | 240, 20 failed and 60 per 60 s | IP, IP, server key | 60 |
| `socket_message_send`, `socket_load_more` | `message:send`, `message:load_more` | 30, 60 s each | user | error event, no header |

**Security events.** Rows of the table `security_events` (`kind`, `severity`, `project_id`, `ip`, `payload` JSON, `created_at`, `resolved_at`). There is no HTTP endpoint to read them yet: use `app.core.security_events.list_events` or SQL. Payloads never carry free text, passwords, tokens, full keys, filters or message content. Purged after `SECURITY_EVENTS_RETENTION_DAYS`; an open circuit event is never purged. Kinds marked "aggregated" write one row per kind, IP and scope per hour with a hit counter.

| Kind | Severity | When |
|---|---|---|
| `REGISTRATION_CIRCUIT_OPEN` | critical | Accounts created in the last 60 min reached `REGISTER_GLOBAL_MAX_PER_HOUR`. Closes by itself |
| `REGISTRATION_RATE_LIMITED`, `CAPTCHA_ABUSE` | warning, aggregated | A sign-up was blocked by the per IP limit, or an IP reached the captcha failure limit |
| `domain_mismatch` | warning, aggregated | Login, register or the socket handshake with `enforce_domain` on from a domain that is not the project's |
| `refresh_origin_mismatch` | warning | The refresh cookie was used from an `Origin` that is not the one that started the session (or the cookie has no stored origin). At most one row per user and origin every 5 minutes |
| `server_key_invalid`, `server_key_ip_denied` | warning, aggregated | A bad server key, or one used from an IP outside its allow list |
| `order_claim_failed` | warning, aggregated | A buyer failed to claim an order. The reference and the payment id are never stored |
| `project_domain_policy_changed` | warning | `enforce_domain` was really changed |
| `server_key_created`, `server_key_revoked` | info | A server key was created or revoked |
| `order_claim_success` | info | A buyer claimed an order |
| `project_key_rotated` | info | The project `api_key` was rotated |
| `wallet_transfer` | info | An admin top up, send or withdraw |
| `maintenance_changed`, `currency_changed` | info | Maintenance or the default currency changed |
| `role_names_changed`, `role_names_reset` | info | Role display names changed (also through `PATCH /projects/me`) or were reset. Never the texts |
| `data_exported` | info | An Excel export was generated: `{ user_id, resource, rows }`, never the filters |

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
| `AUTH_REFRESH_EXPIRED` | 401 | Refresh token cookie absent or expired, or used from an `Origin` other than the site that started the session (same answer on purpose) |
| `AUTH_SESSION_REVOKED` | 401 | Token issued before `SESSIONS_VALID_AFTER` (all sessions revoked) |
| `AUTH_SESSION_EXPIRED` | 401 | Non admin token issued before the project `sessions_valid_after` (maintenance cut), or without `iat` once a cut exists |
| `MAINTENANCE` | 503 | The project is in maintenance mode and the caller is a client or agent (login, register, refresh, session, REST, socket handshake). The body also carries the optional admin `message` |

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
| `NOTES_LIMIT` | 409 | The account already has 200 notes |
| `NOTE_COLOR_INVALID` | 422 | Note `color` is not exactly `#RRGGBB` |
| `CURRENCY_NOT_SUPPORTED` | 422 | A well formed currency code outside the closed list. The body also carries `supported` (the accepted codes) |
| `INSUFFICIENT_BALANCE` | 409 | Wallet `send` (the admin) or `withdraw` (the account) with less balance than the amount in THAT currency |
| `ROLE_NAME_INVALID` | 422 | A role display name is empty, longer than 24 characters, or has control characters, line breaks, `<` or `>` |
| `ROLE_NAME_DUPLICATE` | 422 | Two of the three role display names are the same, ignoring case and accents |
| `BUTTON_LABEL_INVALID` | 422 | `settings.button_label` in `PATCH /projects/me` is not a string, is longer than 60 characters, or has control characters, line breaks, `<` or `>` |
| `POSITION_INVALID` | 422 | `settings.position` in `PATCH /projects/me` is not a string or is not one of `bottom-right`, `bottom-left`, `top-right`, `top-left` |
| `HOME_TITLE_INVALID` | 422 | `settings.home_title` in `PATCH /projects/me` is not an object or null, has a language other than `es` or `en`, has a value that is not a string or null, or has a text longer than 30 characters or with control characters, line breaks, `<` or `>` |
| `THEME_INVALID` | 422 | `settings.theme` in `PATCH /projects/me`, or `theme` in `PATCH /auth/me/preferences`, is not a string or is not one of the closed list of theme ids (`crew-dragon`, `light-clean`, `dark`, `cyber-soft`, `dusk`, `matrix`, `cyber-human`, `stranger-things`, `light`, `le-art`) |
| `LOGO_URL_INVALID` | 422 | `settings.logo_url` in `PATCH /projects/me` is not `null`, not the current value and not the exact path `/uploads/<your project id>/branding/<file name>` of an existing file of your own project (another project, `..`, extra slashes, not a string) |
| `BUTTON_STYLE_INVALID` | 422 | `settings.button_style` in `PATCH /projects/me` is not a string or is not one of the closed list of button style ids (`beacon`, `dot`, `outline`, `pill`, `neon`, `glass`, `hex`, `radar`, `bubble`) |
| `EXPORT_TOO_LARGE` | 422 | An Excel export (`/orders/export`, `/wallet/entries/export`, `/wallet/accounts/export`) would have more than 10000 rows. Nothing is generated: narrow the filters |

### Business Logic Errors

| Code | HTTP | Trigger |
|---|---|---|
| `INVALID_TRANSITION` | 400 | Order status transition not allowed by the state machine (e.g. a settled or cancelled order cannot change; `completed` only goes to `settled`, by an admin, through the payment endpoint) |
| `NO_AGENT` | 409 | Order payment: the order has no agent yet |
| `ALREADY_SETTLED` | 409 | Order payment: there is a live `paid` payment (after the last `voided`), or `held` on a `settled` order |
| `ORDER_CANCELLED` | 409 | Order payment: a cancelled order cannot be paid |
| `ALREADY_VOIDED` | 409 | Order payment: already voided, nothing left to reverse |
| `PAYMENT_ENDPOINT_REQUIRED` | 409 | `PATCH payment_state: "voided"` on an order with live wallet movements, or `"held"` with a live `paid` payment: use `POST /orders/{id}/payment` |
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

# Instalar dependencias (la lista vive en requirements.txt, incluye xlsxwriter para las exportaciones a Excel)
pip install -r requirements.txt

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

Por defecto los datos viven dentro de la carpeta del backend, nunca en el temp del sistema operativo (`/tmp` se puede limpiar en cualquier reinicio y borraria la base de datos y los uploads de produccion).

| Que | Por defecto | Se cambia con |
|---|---|---|
| Base SQLite (y sus archivos `-wal` y `-shm`) | `backend/data/suportum.db` | `DATABASE_URL` |
| Uploads (imagenes de chat y logos, una carpeta por proyecto: `<project id>/chat/...` y `<project id>/branding/`) | `backend/uploads/` | `UPLOAD_DIR` |

Las dos carpetas se crean al arrancar si no existen, asi que un servidor iniciado en una maquina vacia funciona sin pasos manuales. `data/` y `uploads/` estan en `.gitignore`. Para guardar los datos fuera del repositorio (recomendado en produccion) define rutas absolutas en `.env`:

```bash
# Ejemplo para el VPS de Oracle Cloud
DATABASE_URL=/home/opc/suportum-data/db/suportum.db
UPLOAD_DIR=/home/opc/suportum-data/uploads
```

> Haz copia de `backend/data` (o de la carpeta a la que apunte `DATABASE_URL`) antes de cada actualizacion. Ver "Actualizar el servidor".

### Variables de Entorno

| Variable | Descripción |
|---|---|
| `PROJECT_NAME` | Nombre de esta instancia |
| `SECRET_KEY` | Secreto para firma JWT (minimo 64 caracteres hex) |
| `DATABASE_URL` | Ruta del archivo SQLite. Dejar vacio para `backend/data/suportum.db` |
| `UPLOAD_DIR` | Directorio de imagenes. Dejar vacio para `backend/uploads/` |
| `CORS_ORIGINS` | Declarada en `app/config.py` pero NINGUN codigo la lee. El CORS lo responde `app/core/cors.py`, que refleja el `Origin` de la peticion. Que sitio puede usar un proyecto lo deciden `enforce_domain` y el dominio vinculado. CORS no protege la cookie de refresh: la cookie está ligada a su sitio (ver Control de Sesión) |
| `PORT` | Declarada pero NO se lee. El puerto es el que pasas a uvicorn o gunicorn (`--bind`) |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Duracion del access token en minutos (default: 15) |
| `REFRESH_TOKEN_EXPIRE_DAYS` | Duracion del refresh token en dias (default: 1) |
| `REFRESH_TOKEN_EXPIRE_MINUTES` | Opcional. Si se define, manda sobre `REFRESH_TOKEN_EXPIRE_DAYS` (JWT de refresh y max_age de la cookie) |
| `SESSIONS_VALID_AFTER` | Epoch en segundos (default: 0 = sin corte). Los tokens emitidos antes se rechazan con `AUTH_SESSION_REVOKED`. Definirlo a ahora y reiniciar revoca todas las sesiones |
| `SOCKET_AUTH_GRACE_SECONDS` | Segundos que un socket con token vencido tiene para mandar `auth:refresh` antes de que el servidor lo desconecte (default: 30) |
| `LOGIN_RATE_LIMIT_MAX`, `LOGIN_RATE_LIMIT_WINDOW` | Logins fallidos por correo y proyecto, y la ventana en segundos (default: 5 y 300) |
| `LOGIN_IP_RATE_LIMIT_MAX`, `LOGIN_IP_RATE_LIMIT_WINDOW` | Intentos de login por IP, y la ventana en segundos (default: 30 y 300) |
| `SOCKET_MSG_RATE_MAX`, `SOCKET_MSG_RATE_WINDOW` | `message:send` por usuario y ventana en segundos (default: 30 y 60) |
| `REGISTER_*`, `CAPTCHA_*` | Limites del registro seguro, interruptor de circuito y captcha. Ver "Registro seguro" abajo y la lista completa en `.env.example` |
| `SUPPORT_MAX_ACTIVE_CHATS` | Chats de Soporte activos permitidos por usuario (default: 3) |
| `MAX_IMAGE_SIZE_MB`, `MAX_IMAGE_DIMENSION_PX` | Tope de tamano de la imagen de chat y lado mayor tras comprimir (default: 10 y 1920) |
| `MAX_LOGO_SIZE_MB`, `MAX_LOGO_DIMENSION_PX` | Tope de tamano del logo del proyecto y lado mayor (default: 2 y 512) |
| `MESSAGE_RETENTION_DAYS` | Los mensajes mas viejos se borran con sus archivos (default: 60) |
| `ACCOUNT_CREATIONS_RETENTION_DAYS`, `SECURITY_EVENTS_RETENTION_DAYS` | Retencion de los contadores de registro y del log de seguridad (default: 7 y 180) |
| `TRUSTED_PROXY_CIDRS` | CIDR separados por coma cuyos `CF-Connecting-IP` y `X-Forwarded-For` se creen. Vacio significa loopback y rangos privados (Nginx en el mismo host) |
| `ENVIRONMENT` | `production` oculta `/docs` |
| `LOG_LEVEL` | `DEBUG`, `INFO`, `WARNING` o `ERROR` |
| `AWS_SES_*` | Opcional. Sin ellas no se envian los correos de bienvenida y nada falla |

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
- **Cookie de refresh ligada a su sitio (b41):** el login y el registro guardan el `Origin` normalizado de la petición (`esquema://host[:puerto]`, en minúsculas, sin puertos por defecto) en el claim `org` del JWT de refresh (sin claim si la petición no trae un `Origin` válido, por ejemplo un script o un origen `null`). `POST /auth/refresh` y `GET /auth/session`, los únicos que leen la cookie, aceptan una petición sin cabecera `Origin` (que no es un navegador, o una lectura del mismo origen) y, cuando la trae, solo si el token tiene `org` y es igual al origen de la petición. Cualquier otro caso responde `401 AUTH_REFRESH_EXPIRED`, igual que una cookie ausente o vencida: sin token, sin borrar la cookie del usuario y con el evento de seguridad `refresh_origin_mismatch` (como máximo uno por usuario y origen cada 5 minutos). Sin esto, cualquier sitio podía llamar a `/auth/refresh` con `credentials: 'include'` desde el navegador de un visitante, leer la respuesta (CORS lo permite) y quedarse con un access token. Funciona con `enforce_domain` activo o apagado. Las cookies emitidas antes de este cambio no tienen `org`: el navegador inicia sesión una vez más. El access token Bearer no está ligado a un sitio.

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

### Actualizar el servidor

Las migraciones son automáticas: en cada arranque el backend crea las carpetas de datos si faltan y ejecuta cada `migrations/*.sql` en orden de nombre. No hay paso manual ni comando. Cada script se puede repetir sin riesgo (`IF NOT EXISTS`, o una o más líneas `-- skip-if: <SELECT>`: cuando el SELECT devuelve una fila ese bloque ya está aplicado y se omite). Las últimas son `019_note_color.sql`, `020_wallet_operations.sql` y `021_user_preferences.sql`. Nunca edites una migración ya aplicada: un cambio de esquema es un archivo nuevo con número.

```bash
# VPS (bash)
cp -a backend/data ~/suportum-backup-$(date +%F)          # 1. copia, fuera del repositorio
cd /home/opc/projects/suportum && git pull               # 2. código
cd backend && source .venv/bin/activate
pip install -r requirements.txt                          # 3. dependencias (hoy agrega xlsxwriter)
sudo systemctl restart suportum                          # 4. reinicio: gunicorn no recarga solo, aquí corren las migraciones
curl -s https://chat.azanolabs.com/api/v1/setup/health   # 5. comprobar: status ok
journalctl -u suportum -n 50 --no-pager                  # sin errores
```

`scripts/linux/deploy.sh` hace los pasos 2 a 4 por ti (pull, instalación solo si cambió `requirements.txt` o hay versiones nuevas, reversión de paquetes y código si falla la instalación o el import, reinicio). Para una copia consistente del archivo SQLite detén el servicio antes o usa `sqlite3 <db> ".backup <archivo>"`; los archivos `-wal` y `-shm` pertenecen a la base.

Branding público: `GET /api/v1/setup/branding?api_key=<clave pública>` devuelve solo el branding de ese proyecto (una clave desconocida o inactiva responde todos los campos `null`). Sin el parámetro responde el proyecto activo más antiguo, por eso todo widget debería enviarlo.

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
- **Política de dominio por proyecto** (`projects.enforce_domain`, migración `014_project_enforce_domain.sql`, por defecto `1` en proyectos nuevos y existentes): `GET /projects/me` devuelve `enforce_domain` (booleano) y el admin lo cambia con `PATCH /projects/me { "enforce_domain": true|false }` (booleano estricto, cualquier otro valor es `400 VALIDATION_ERROR`; agentes y clientes reciben `403`). Con `true` (T5) el dominio se exige en `GET /projects/verify` (que además enlaza el dominio del primer request), en `POST /auth/login`, en `POST /auth/register` y en el handshake de Socket.IO: el hostname de `Origin` (o `Referer`) debe ser igual al `projects.domain` enlazado. Sin `Origin` ni `Referer` (un script, servidor a servidor) se rechaza igual que otro dominio, así que con el interruptor activo la `api_key` sola no basta: quien necesite llamar sin navegador apaga el interruptor. Un proyecto aún sin dominio enlazado también se rechaza y login, registro y sockets nunca lo enlazan (solo `/projects/verify` y `/setup`). El rechazo es el MISMO que el de una `api_key` inválida (`401 AUTH_INVALID_CREDENTIALS` en login y registro, `PROJECT_NOT_FOUND` en el handshake), sin decir el motivo. Los rechazos escriben una fila agregada `domain_mismatch` en `security_events` por IP, superficie (`login`, `register`, `socket`) y hora, con el id del proyecto y un contador, NUNCA el dominio recibido. Las sesiones y JWT existentes siguen funcionando (el proyecto sale del token); encender el interruptor solo afecta logins, registros y conexiones nuevas. No afecta: `/api/v1/integrations/orders*` (claves de servidor) ni `/setup`. Con `false` solo se comprueba la `api_key`: se acepta cualquier origen, incluso sin `Origin`/`Referer`, no se enlaza ni se compara dominio (no se escribe `domain`) y `/projects/verify` responde `ready`. ADVERTENCIA: apagarla deja la `api_key` como única protección. La decisión vive en `app/core/domain.py` (`domain_enforced`, `domain_allowed`). Cada cambio real deja una fila `project_domain_policy_changed` en `security_events` (proyecto, usuario y nuevo valor). Un único helper decide en todos los puntos (`domain_allowed`, envuelto por `enforce_project_domain` para la fila de auditoría).
- **Sockets conectados**: el handshake lee la clave de la base en cada conexión (sin caché). Los sockets ya conectados siguen en su namespace anterior (`/<clave_vieja>`) hasta reconectar; los envíos iniciados por el servidor (órdenes, tickets, chats directos, que leen la clave vigente para elegir el namespace) van al namespace NUEVO, así que esos clientes dejan de recibirlos hasta reconectar con la clave nueva.

| Pieza | Qué es | Poder |
|---|---|---|
| `api_key` pública (`sproj_...`) | Vive en el navegador. Es la que manda en el flujo del widget. Regenerable por el admin | Identifica el proyecto. Una filtración es un riesgo aceptado (se rota) |
| Validación de dominio (`Origin` / `Referer`) | Con `enforce_domain` activa (por defecto) se exige en `/projects/verify`, login, registro y el handshake de Socket.IO; una petición sin `Origin` ni `Referer` se rechaza | No sustituye a la clave. Fuera de un navegador cualquiera envía el `Origin` que quiera. Apagarla deja la `api_key` como única protección |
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
- `GET /api/v1/orders` filtra, busca, ordena y pagina en el servidor (b22). Parámetros opcionales, todos validados (inválido: `400 VALIDATION_ERROR`): `status` (separado por comas), `type` (separado por comas, hasta 20), `priority` (`low|normal|high|urgent`, una prioridad ausente cuenta como `normal`), `assignment` (`all|mine|unassigned`, solo staff), `source` (`chat|api`, solo staff), `agent_id` (admite `me`, staff), `client_id` (staff), `q` (máx 100 caracteres, sin distinguir mayúsculas ni acentos, busca en título, referencia con o sin `ORD-`, tipo, nombre del cliente, nombre del agente, correo del comprador, id de pago e id externo; `%`, `_` y `\` son literales), `sort` (`activity` = `updated_at` (por defecto), `created`, `amount`, `priority`), `dir` (`asc|desc`, por defecto `desc`), `limit` (por defecto 500; un `limit` explícito junto con `offset` o `sort` es como máximo 200; sin ellos hasta 1000 por compatibilidad) y `offset` (por defecto 0). Los montos ausentes van siempre al final y `id` desempata. Un cliente solo ve sus propias órdenes, ningún parámetro lo amplía. Respuesta: `{ orders, total, limit, offset, counts, types }`: `total` es cuántas cumplen todos los filtros, `counts` es `{ pending, active, taken, completed, settled, cancelled }` con todos los filtros MENOS `status`, `types` lista los tipos distintos (alfabético, hasta 50) con todos los filtros MENOS `type`. Sin parámetros sigue devolviendo hasta 500 órdenes, la actividad más reciente primero.
- `POST /api/v1/orders/claim` (JWT, solo rol `client`): el comprador vincula una compra de invitado a su cuenta probando que tiene el comprobante. Cuerpo `{ "reference": "ORD-1A2B3C4D", "payment_id": "pi_..." }` (ningún otro campo). Solo funciona si, dentro del proyecto del token, una orden de invitado por API coincide con la referencia Y con el id de pago, su `customer_email` es igual al correo de la cuenta (sin distinguir mayúsculas) y la cuenta está activa y no bloqueada. `200 { order }` con `client_id` asignado, y se emite `order:updated` (`action: "updated"`). TODO fallo (formato malo, inexistente, id de pago distinto, otro correo, ya vinculada, de otro proyecto, orden del chat) responde el mismo `404 NOT_FOUND`, haciendo el mismo trabajo con comparaciones en tiempo constante. Límites: 5 fallos por hora por usuario y 20 por hora por IP, luego `429 RATE_LIMITED` con `Retry-After: 3600` (los éxitos no cuentan). Una orden vinculada no se puede reclamar otra vez ni desvincular desde el cliente. `security_events`: `order_claim_failed` (agregado por IP, usuario y hora, sin referencia ni id de pago) y `order_claim_success`. Agents y admins: `403 FORBIDDEN`.
- Nota de seguridad: la `api_key` pública (la de Vite) y la validación de dominio no son secretos: cualquiera puede copiarlas. La clave de servidor `sk_` es la que protege el ingreso de pagos. El comprador vincula su compra reclamándola con su comprobante.
- `PATCH /api/v1/orders/{id}` sobre una orden con `source = 'api'`: un cliente no puede cambiar `details` (`403 FORBIDDEN`) y, para el staff, las claves `reference`, `amount`, `currency`, `payment` e `items` conservan su valor original. Un cliente sí puede editar `details` de sus propias órdenes de chat (sin cambios). Una transición que la máquina de estados no permite es `400 INVALID_TRANSITION`.
- **Aislamiento entre proyectos**: el proyecto sale siempre de la clave de servidor o del JWT, nunca del cuerpo, la URL ni los parámetros. Todo SQL sobre `orders` y `project_server_keys` filtra por `project_id` (helper `app/core/orders_scope.py`, verificado por el test estático `tests/test_orders_project_scope.py` y el test de dos proyectos `tests/test_project_isolation.py`).
- Eventos de seguridad (`security_events`): `server_key_invalid` y `server_key_ip_denied` (agregados por IP y hora), `server_key_created` y `server_key_revoked`. Solo llevan el prefijo de la clave, nunca la clave. La clave, la cabecera `Authorization` y el cuerpo jamás se registran en logs.
- **IP real**: la lista de IPs y los topes por IP usan el helper compartido descrito en "Supuesto de red" (`TRUSTED_PROXY_CIDRS`). Restringe el origen a Cloudflare en nginx.

### App Notas

Spec: `features/24-feature-notes.md`. Notas personales: cada cuenta (admin, agente o cliente) ve y edita SOLO las suyas, nadie más puede leerlas (ni el admin). Tabla `notes` (migración `015_notes.sql`). Texto plano, sin sockets (la app refresca al abrirse).

| Endpoint | Propósito |
|---|---|
| `GET /api/v1/notes` | `{ notes: [...] }` ordenadas por `position` ascendente |
| `POST /api/v1/notes` `{ title, body?, color? }` | `201 { note }`, entra AL FINAL (`position = max + 1`) |
| `PATCH /api/v1/notes/{id}` `{ title?, body?, color? }` | Al menos un campo. `{ note }`. `color: null` quita el color |
| `DELETE /api/v1/notes/{id}` | `204` |
| `PUT /api/v1/notes/order` `{ ids: [...] }` | `ids` debe ser EXACTAMENTE los ids de las notas de la cuenta (sin faltar, sobrar ni repetir), si no `400 VALIDATION_ERROR` y no cambia nada. Las posiciones quedan de 0 a n-1. Devuelve `{ notes }` |

- Una nota: `{ id, title, body, color, position, created_at, updated_at }`. Límites: título de 1 a 100 caracteres (sin espacios en los extremos), cuerpo hasta 5000, 200 notas por cuenta (`409 NOTES_LIMIT`, atómico aunque lleguen peticiones en paralelo).
- Color de la nota (b29, migración `019_note_color.sql`, `notes.color TEXT` nullable): exactamente `#RRGGBB` (6 dígitos hex, mayúsculas o minúsculas, se guarda en minúsculas). `null` o ausente significa sin color y `color: null` en `PATCH` lo quita. Cualquier otro valor (`red`, `#fff`, `rgb(...)`, `javascript:`, 8 dígitos, espacios, no textos) es `422 NOTE_COLOR_INVALID`: nunca se acepta CSS, para evitar inyección de estilos. Las notas existentes quedan con `color: null`. El reorden y el tope de 200 no cambian.
- Toda SQL sobre `notes` filtra `project_id` Y `user_id` tomados del JWT (test estático `tests/test_notes_scope.py`). Una nota de otra cuenta o proyecto es `404 NOT_FOUND`, nunca `403`. Los cuerpos rechazan campos desconocidos (`400 VALIDATION_ERROR`). Escrituras: 120 por minuto por usuario (`429 RATE_LIMITED`, `Retry-After: 60`). Las notas se borran con su usuario.

### Ejecución de la orden (tiempo estimado, estado de pago, detalles adicionales)

Spec: `features/25-feature-order-execution.md`. Tres campos nuevos en toda orden (migración `016_order_execution.sql`, solo `ADD COLUMN`, sin tocar las filas existentes):

| Campo | Quién lo ve | Quién lo cambia | Notas |
|---|---|---|---|
| `estimated_at` | todos | agent y admin (`PATCH`), el staff en `POST /orders`, el comercio en `POST /integrations/orders` | ISO 8601, se responde en UTC `YYYY-MM-DDTHH:MM:SSZ`. No anterior a hace 1 día ni posterior a 2 años (`400 VALIDATION_ERROR`). `null` lo limpia. Un client que lo envíe recibe `403 FORBIDDEN`. Distinto de `details.due_at` (el límite que fija el comercio); conviven |
| `payment_state` | SOLO agent y admin | SOLO admin, por `PATCH`, solo `voided` o `held` | Estado interno, aparte de `status`. Valores: `paid`, `partial`, `voided`, `underpaid`, `overpaid`, `held`, o `null` (sin estado). `paid`, `partial`, `underpaid` y `overpaid` quedan reservados para el endpoint de pago de b26. Un client nunca lo recibe (listado, detalle, crear, patch, reclamo, respuestas al comercio) y recibe `403` si lo envía o filtra por él. Un agent recibe `403` si intenta cambiarlo. Nadie lo fija al crear (`403` client, `400` staff) |
| `extra_details` | todos (el client solo en sus órdenes) | client (sus órdenes), agent y admin, en cualquier momento, también en órdenes `api` | Lista de `{ "label": 1 a 60 caracteres, "value": 0 a 500 caracteres }`, hasta 20, texto plano (claves extra, otros tipos o caracteres de control: `400`). Se envía completa: REEMPLAZA la lista (`[]` la borra). En las respuestas siempre es una lista (vacía si no hay) |

- `extra_details` es el lugar recomendado para los datos adicionales del cliente y del staff. NO es `details`: `details` sigue bloqueado para órdenes `api` (`reference`, `amount`, `currency`, `payment`, `items`). Nunca uses `extra_details` para montos, pago ni referencia. `POST /orders` sigue aceptando un `details` libre.
- `PATCH /api/v1/orders/{id}` acepta `estimated_at`, `payment_state` y `extra_details` junto a `status`, `agent_id` y `details` (un cuerpo sin ninguno es `400`). Cada edición actualiza `updated_at` y emite `order:updated` al room del tablero de staff, donde va `payment_state` (los client nunca entran a ese room).
- `GET /api/v1/orders`: filtro nuevo `payment_state` (solo staff: valores separados por coma y/o `none`, por ejemplo `held,none`; valor desconocido `400`; un client recibe `403`) y `sort=estimated` nuevo (las órdenes sin fecha van al final en ambos sentidos). `counts` y `types` conservan su forma y aplican el filtro nuevo como cualquier otro.
- `POST /api/v1/integrations/orders` acepta `estimated_at` y `extra_details` opcionales (mismas validaciones; uno inválido es `400`). Forman parte del cuerpo, así que cambian el hash de idempotencia: la misma `Idempotency-Key` con otro valor es `409 IDEMPOTENCY_CONFLICT`. El comercio nunca ve ni envía `payment_state` (campo desconocido `400`). El rango de `estimated_at` se valida solo cuando la orden se va a CREAR, después de buscar la idempotencia: reintentar el mismo cuerpo con la misma `Idempotency-Key` es una repetición `200` aunque su `estimated_at` ya esté en el pasado (el formato siempre se valida).
- El contenido de `extra_details` nunca se escribe en logs ni en `security_events`.
- Seed (`scripts\seed_orders.py`): las órdenes llevan fechas estimadas (vencidas, cercanas y futuras), `extra_details` y una mezcla de estados de pago.

### Wallet y pago de órdenes (b26)

- El dinero es siempre un **entero en unidades menores** (centavos), nunca un float. Cada cuenta tiene un libro de **movimientos inmutables** (`wallet_entries`): no hay ruta para editar ni borrar uno, una corrección es un contra-movimiento (`reversal_of`, único por movimiento). Saldo por moneda = suma de `asset` (entra dinero) menos suma de `liability` (sale dinero). Moneda: `details.currency` de la orden, si no el ajuste del proyecto `settings.wallet_currency`, si no `USD` (ver "Monedas" abajo). Los saldos se agrupan por moneda y nunca se convierten. Migración `017_wallet.sql` (idempotente). Las tablas no tienen claves foráneas a `orders` ni `users` a propósito: el libro conserva su historia si se borra una orden.
- Estado de orden `settled` ("Completada y pagada"). `completed` ya no es terminal: solo un admin la pasa a `settled`, y solo por el endpoint de pago (`PATCH` con `status: "settled"` es `400 VALIDATION_ERROR`). Estados terminales: `settled` y `cancelled`. Completar (`PATCH status=completed`) una orden cuyo `payment_state` ya es `paid` la deja directamente en `settled`. El `counts` del listado gana `settled` y `status` lo acepta. `PATCH payment_state: "voided"` sobre una orden que aún tiene movimientos vigentes en el wallet es `409 PAYMENT_ENDPOINT_REQUIRED` (el libro se revierte por el endpoint de pago), igual que `PATCH payment_state: "held"` mientras haya un pago `paid` vigente (en una orden `settled` o `cancelled` es `409 ALREADY_SETTLED` o `409 ORDER_CANCELLED`). Estas comprobaciones del PATCH y la decisión `completed` a `settled` corren dentro de una transacción de escritura que lee el libro, así un pago en paralelo no se cuela.
- `POST /api/v1/orders/{id}/payment` (JWT, solo admin). Cuerpo `{ state, amount?, currency?, note? }`, los campos desconocidos son `400`. `state`: `paid`, `partial`, `underpaid`, `overpaid` (mueven dinero, `amount` obligatorio, entero de 1 a 10^12), `voided`, `held` (`amount` debe faltar). Una transacción atómica (conexión propia, `BEGIN IMMEDIATE`, un fallo inesperado revierte todo): la orden necesita agente (`409 NO_AGENT`), no estar `cancelled` (`409 ORDER_CANCELLED`) y no tener un pago `paid` vigente, es decir uno `paid` posterior al último `voided` (`409 ALREADY_SETTLED`; decide el LIBRO, nunca la marca mutable `payment_state`, así una orden `settled` cuyo pago se anuló se puede pagar de nuevo y sigue `settled`); inserta `order_payments`, acredita al agente con un `asset`, cobra al cliente con un `liability` por el mismo monto cuando la orden tiene cuenta (una orden `api` de invitado solo acredita al agente), fija `payment_state` y un pago `paid` sobre una orden `completed` fija `settled` (en otros estados solo guarda el estado). Varios pagos parciales se acumulan. `voided` crea el contra-movimiento exacto de cada movimiento de la orden aún no revertido, una sola vez (`409 ALREADY_VOIDED` después), conserva el estado de la orden (una orden settled sigue settled) y deja `payment_state = voided`; luego se puede volver a pagar. `held` solo marca, sin movimiento, y se rechaza en una orden `cancelled` (`409 ORDER_CANCELLED`), en una `settled` o con un pago `paid` vigente (`409 ALREADY_SETTLED`): primero se anula el pago. `Idempotency-Key` opcional (1 a 120 caracteres, por proyecto): misma clave y mismo cuerpo repite el resultado (`200`, `duplicate: true`, sin movimientos ni eventos nuevos), otro cuerpo es `409 IDEMPOTENCY_CONFLICT`. Respuesta `201`: `{ payment, order, total_paid, entries, duplicate }`, donde `payment = { id, order_id, state, amount, currency, note, created_by, created_at }`, `order` es la orden con `payment_state`, `entries` son los movimientos creados por la llamada y `total_paid` es lo pagado hasta ahora (un `voided` lo reinicia).
- `GET /api/v1/orders/{id}/payments` (agent y admin): `{ payments, total_paid, currency }`, del más antiguo al más nuevo.
- `GET /api/v1/wallet` (cualquier rol, wallet propio): `{ balances: [{ currency, balance, assets, liabilities }], default_currency, counts: { entries, assets, liabilities } }`. La moneda por defecto del proyecto siempre aparece primero (en ceros si no tiene movimientos); cualquier otra moneda aparece solo si la cuenta tiene movimientos en ella.
- `GET /api/v1/wallet/entries` (movimientos propios). Filtros: `kind` (`asset|liability`), `currency`, `order_id`, `q` (concepto o título de la orden, máx. 100, ignora mayúsculas y acentos, `%` y `_` literales), `from` y `to` (`YYYY-MM-DD` cubriendo el día completo, o ISO 8601), `sort` (`created` por defecto, `amount`), `dir` (por defecto `desc`), `limit` (por defecto 50, máx. 100), `offset`. Respuesta `{ entries, total, limit, offset, totals }`, donde `totals = [{ currency, balance, assets, liabilities, entries }]` usa los mismos filtros pero no la página. Un movimiento: `{ id, user_id, kind, amount, currency, concept, source, order_id, order_reference, order_title, order_payment_id, reversal_of, reversed, created_by, created_at, operation, transfer_id, counterparty }`. `operation` es `topup`, `send_out`, `send_in`, `withdraw_out`, `withdraw_in` o `null` (movimientos de órdenes y ajustes anteriores a b30), `transfer_id` enlaza los dos movimientos de un envío o retiro, `counterparty` es `{ user_id, username }` (nombre actual, mismo proyecto) o `null` (`username: null` si la cuenta fue borrada). Filtro extra `operation`. En los movimientos de una orden `concept` es un código (`ORDER_PAYMENT`, `ORDER_REVERSAL`) y en los del admin texto libre. Solo admin: `user_id` lee otra cuenta del proyecto; cualquier otro, o una cuenta de otro proyecto, recibe `404 NOT_FOUND`.
- `GET /api/v1/wallet/accounts` (admin): `{ accounts: [{ user_id, username, email, role, balances }], total, limit, offset }` de las cuentas activas del proyecto. Filtros `role`, `q` (usuario o correo), `limit`, `offset`.
- `POST /api/v1/wallet/transfer` (admin). Cuerpo `{ operation: "topup"|"send"|"withdraw", user_id?, amount, currency, concept }` (migración `020_wallet_operations.sql`: columnas `operation`, `transfer_id`, `counterparty_id`). `topup`: el admin se suma saldo, sin validar saldo, `user_id` ausente o el propio admin, un movimiento. `send`: del admin a OTRA cuenta activa del mismo proyecto (`404 NOT_FOUND` si no), exige saldo del admin en ESA moneda; escribe un `send_out` (liability) en el admin y un `send_in` (asset) en el destino. `withdraw`: quita saldo de OTRA cuenta activa (debe tener suficiente en ESA moneda) y se lo da al admin: `withdraw_out` en la cuenta y `withdraw_in` en el admin. Cada par comparte `transfer_id` y se escribe en una sola transacción. Apuntarse a sí mismo en send o withdraw, un `user_id` ajeno en topup y el antiguo campo `kind` son `400 VALIDATION_ERROR`. `amount` entero de 1 a 10^12, `currency` una de las monedas soportadas (un código bien formado fuera de la lista es `422 CURRENCY_NOT_SUPPORTED`, algo que no sean 3 letras mayúsculas es `400 VALIDATION_ERROR`), `concept` de 1 a 200 caracteres. Quien paga en un send (el admin) o en un withdraw (la cuenta) necesita saldo suficiente en ESA moneda (`409 INSUFFICIENT_BALANCE`): el saldo de otra moneda nunca lo cubre y un movimiento nunca mezcla monedas. `Idempotency-Key` opcional (queda en el movimiento del admin): la misma clave con la misma operación y datos es una repetición que nunca crea el par dos veces, con otros datos es `409 IDEMPOTENCY_CONFLICT`. 60 por minuto por admin (`429 RATE_LIMITED`). Respuesta `201 { entries, entry (el del admin), balances (los del admin), duplicate }` (`200` en una repetición). Auditado como evento de seguridad `wallet_transfer` (`actor_id`, `operation`, `amount`, `currency`, `counterparty_id`, nunca el concepto).
- Socket: `wallet:updated { user_id, balances }` a la sala personal `user:<id>` de cada cuenta afectada solamente (ambas cuentas en un send o withdraw) (nadie más puede entrar a esa sala), con solo los saldos de esa cuenta. Los pagos también emiten `order:updated` al tablero de staff.
- No hay endpoint de recarga: el botón del cliente está deshabilitado en el widget.

### Modo mantenimiento (b27)

Spec: `features/27-feature-maintenance-mode.md`. La migración `018_maintenance_mode.sql` agrega a `projects`: `maintenance_enabled` (0/1), `maintenance_message` (nullable, máx 200) y `sessions_valid_after` (epoch en segundos, por defecto 0). Helpers en `app/core/maintenance.py`.

- `PUT /api/v1/projects/maintenance` (solo admin, `403` para los demás). Cuerpo `{ enabled: bool, message?: string }` (estricto, campos desconocidos y tipos erróneos son `400 VALIDATION_ERROR`; un mensaje de más de 200 caracteres o con caracteres de control es `422 VALIDATION_ERROR`; el mensaje se recorta y uno en blanco es `null`; se ignora si `enabled` es false). Activar guarda el mensaje y fija `sessions_valid_after = ahora`, luego emite `maintenance:started` a cada socket conectado de no admin del proyecto y lo desconecta. Desactivar pone `maintenance_enabled = 0`, borra el mensaje, NO toca `sessions_valid_after` y emite `maintenance:ended` a los sockets de admin conectados. Respuesta `{ maintenance: bool, message: string|null }`. Auditado como evento de seguridad `maintenance_changed` (usuario y nuevo estado, nunca el texto).
- `GET /api/v1/projects/maintenance-status?api_key=...` (público, 60 por minuto por IP). Misma validación de `api_key` y dominio que `/projects/verify` pero nunca enlaza el dominio. Respuesta `{ maintenance: bool, message: string|null }`. Una clave inválida, un proyecto inactivo o un dominio que no corresponde dan la MISMA respuesta que un proyecto sin mantenimiento (`{ maintenance: false, message: null }`), así que no se revela nada más y el texto nunca sale a un origen ajeno. `GET /projects/verify` también devuelve `maintenance: bool` (siempre `false` salvo que `status` sea `ready`).
- Mientras está activo, todo JWT de un no admin (client o agent) es rechazado por el guard común de REST con `503 MAINTENANCE`, cuerpo `{ "error": { "code": "MAINTENANCE", "message": "<texto del admin o null>" } }` (el único error que lleva `message`: es el texto del admin, no un texto de error). Login, registro, `POST /auth/refresh` y `GET /auth/session` también lo responden. Login: primero se validan las credenciales; las inválidas reciben el `401 AUTH_INVALID_CREDENTIALS` normal (nunca `503`, sin pistas); las válidas de un client o agent reciben `503 MAINTENANCE` con el `message` del admin y NO se emite token ni cookie; un admin entra normal. `GET /auth/me` y `GET /projects/verify` siguen respondiendo para que el widget muestre la página (`/auth/me` nunca responde `503`). El handshake de Socket.IO de un no admin emite `error { code: "MAINTENANCE" }` y se rechaza. Los admin nunca se ven afectados. No afecta: `/api/v1/integrations/orders*` (servidor a servidor con `sk_live_`).
- Corte de sesiones: un token de no admin con `iat` menor a `sessions_valid_after` es `401 AUTH_SESSION_EXPIRED` siempre (con o sin mantenimiento); con un corte activo (mayor que 0) un token sin `iat` válido cuenta como vencido. Todo token que emite este backend lleva un `iat` entero. El corte también aplica a la cookie de refresh, así un client no puede renovar una sesión vieja. Cada proyecto tiene su propio corte y su propio indicador: otro proyecto nunca se ve afectado.

### Monedas y multi moneda (b28)

Spec: `features/28-feature-multi-currency.md`. Una lista cerrada, una única constante en `app/core/currency.py` (`CURRENCY_DECIMALS`): `USD, EUR, GBP, MXN, COP, CAD, AUD, BRL, ARS, CLP, PEN`, con `COP` y `CLP` en 0 decimales y el resto en 2 (mantenerla alineada con `frontend/.../lib/money.ts`). Los montos son siempre enteros en unidades menores y nunca se convierten entre monedas.

- `GET /api/v1/projects/currency` (cualquier rol): `{ default: "USD", supported: [...], decimals: { USD: 2, ... } }`.
- `PUT /api/v1/projects/currency` (solo admin) `{ default: "EUR" }`: se guarda en `settings.wallet_currency` (el resto de `settings` se conserva). Deja un evento de seguridad `currency_changed` (usuario, moneda anterior y nueva). No toca órdenes, pagos ni saldos existentes. `PATCH /projects/me` también rechaza un `settings.wallet_currency` no soportado.
- Un código bien formado fuera de la lista (un no texto, en minúsculas o con espacios también queda fuera) es `422 { "error": { "code": "CURRENCY_NOT_SUPPORTED", "supported": [...] } }` en: `PUT /projects/currency`, `POST /orders` y `PATCH /orders/{id}` (`details.currency`, si viene), `POST /integrations/orders` (`payment.currency`), `POST /orders/{id}/payment` (`currency`) y `POST /wallet/transfer`. Un pago sobre una orden antigua cuya moneda declarada está fuera de la lista se rechaza igual: nunca se guarda dinero en una moneda desconocida. Un campo `currency` mal formado en el cuerpo de un pago o transferencia (no son 3 letras mayúsculas) sigue siendo `400 VALIDATION_ERROR`.
- Una orden sin moneda usa la por defecto del proyecto al pagarse. Cada orden y cada movimiento conserva su moneda. Una orden con pagos vigentes no puede recibir un pago en otra moneda (`400 VALIDATION_ERROR`). Una moneda por defecto guardada que no está en la lista (de antes de la lista cerrada) cae a `USD`.
- Wallet: saldos por moneda (ver `GET /wallet` arriba, con `default_currency`), `GET /wallet/entries?currency=EUR` filtra y sus `totals` son por moneda, nunca sumados entre monedas. Un envío o retiro necesita saldo en su propia moneda (`409 INSUFFICIENT_BALANCE`).

### Nombres de los roles (b31)

Spec: `features/31-feature-role-names.md` y `features/34-feature-role-names-per-language.md`. El admin puede cambiar los nombres que se muestran para los roles `client`, `agent` y `admin`, un nombre por idioma (`es` y `en`). Solo cambia el texto mostrado: los roles internos, los tokens y todo campo `role` de toda respuesta siguen siendo `client`, `agent`, `admin`. Solo singular, el plural lo arma el frontend. Se guarda en `settings.role_names` como `{ client?: { es?, en? }, agent?: { es?, en? }, admin?: { es?, en? } }` (sin migración, el resto de `settings` se conserva). Un rol o idioma sin nombre usa el defecto del frontend. La lectura tolera el formato viejo de b31: un texto simple por rol cuenta como ese nombre para todos los idiomas, y el siguiente guardado escribe el formato nuevo.

- `GET /api/v1/projects/role-names` (cualquier rol autenticado): `{ role_names: { client: { es: string|null, en: string|null }, agent: { es, en }, admin: { es, en } } }`. Siempre los 3 roles y los 2 idiomas, `null` = defecto.
- `PUT /api/v1/projects/role-names` (solo admin). Cuerpo estricto `{ client?, agent?, admin? }` donde cada rol es `{ es?: string|null, en?: string|null }` o `null` (roles o idiomas desconocidos, valores que no son texto, un texto simple donde va un objeto y un cuerpo que no es objeto son `400 VALIDATION_ERROR`). Un rol ausente no se toca, un rol `null` borra sus dos idiomas. Dentro de un rol un idioma ausente no se toca y un idioma `null` borra ese idioma. Cada nombre se recorta y debe tener de 1 a 24 caracteres, sin caracteres de control ni saltos de línea y sin `<` ni `>` (`422 ROLE_NAME_INVALID`). Los duplicados se revisan por idioma: dentro de un mismo idioma los nombres de los tres roles no pueden repetirse, sin importar mayúsculas ni acentos, e incluye los ya guardados (`422 ROLE_NAME_DUPLICATE`). El mismo texto en idiomas distintos es válido. Si un campo falla no se guarda nada. Responde el mismo objeto que el GET. Una llamada que no cambia nada no guarda, no audita ni emite evento.
- `DELETE /api/v1/projects/role-names` (solo admin): quita `role_names` de `settings`, `204`.
- `PATCH /projects/me` con `settings.role_names` pasa por la misma validación, en el formato nuevo (un texto simple como valor de rol es `400 VALIDATION_ERROR`). El objeto reemplaza todo lo guardado, `null` restablece los nombres.

Spec: `features/32-feature-public-button-label.md`. La etiqueta del botón flotante del chat vive en `settings.button_label` (sin migración, el resto de `settings` se conserva) y el widget la lee antes de iniciar sesión.

- `GET /api/v1/setup/branding` (público, misma auth y rate limit de antes) devuelve `{ logo_url, project_name, button_label, position, home_title, theme, button_style }` (`position` se describe en el bloque de b33, `home_title` en el de b36, `theme` en el de b37 y `button_style` en el de b38 más abajo). `button_label` es el texto recortado (máximo 60 caracteres, se corta a 60 si lo guardado es más largo) o `null` si falta, está vacío, son solo espacios o no es texto. Sin proyecto: `{ logo_url: null, project_name: null, button_label: null, position: null, home_title: null, theme: null, button_style: null }`.
- `PATCH /projects/me` con `settings.button_label`: debe ser texto, recortado, de 1 a 60 caracteres, sin caracteres de control ni saltos de línea y sin `<` ni `>` (`422 BUTTON_LABEL_INVALID`, también si no es texto). `null`, una cadena vacía o solo espacios quita la clave. Si falla no se guarda nada. No se emite evento de socket.
- Evento de seguridad `data_exported` (`{ user_id, resource, rows }`, una fila por archivo de Excel generado, nunca los filtros ni el contenido). Ver "Exportar a Excel (b35)".
- Eventos de seguridad `role_names_changed` (`{ user_id, roles, languages }`, los roles internos tocados y los idiomas tocados en el orden `es`, `en`) y `role_names_reset` (`{ user_id, roles }`): nunca los textos.
- Socket.IO: tras un cambio o restablecimiento el servidor emite `roles:updated` (sin payload) a todos los sockets del namespace del proyecto (`/<api_key>`) para que los clientes recarguen los nombres.

Spec: `features/33-feature-public-button-position.md`. `settings.position` (esquina del botón flotante del chat) es la posición POR DEFECTO del proyecto, y cada usuario puede elegir la suya en su dispositivo (solo frontend, no hay nada por usuario en el servidor). Sin migración.

- `GET /api/v1/setup/branding` agrega `position`: uno de `bottom-right`, `bottom-left`, `top-right`, `top-left` si `settings.position` es un texto que coincide con alguno tras recortar y pasar a minúsculas, y `null` en otro caso (falta, está vacío, no es texto o es cualquier otro valor, así que un valor inválido ya guardado no rompe nada). Sin proyecto: `position: null`. Los demás campos no cambian.
- `PATCH /projects/me` con `settings.position`: debe ser texto con uno de los cuatro valores (se guarda recortado y en minúsculas), si no `422 POSITION_INVALID` sin `message` y no se guarda nada del PATCH. `null`, una cadena vacía o solo espacios quita la clave (el proyecto queda sin valor por defecto). Un PATCH sin la clave no la toca. Solo admin, como antes. No se emite evento de socket.

Spec: `features/36-feature-home-title.md`. `settings.home_title` es el título personalizado de la pantalla de inicio del widget, uno por idioma (`es` y `en`, los `LANGS` de `role_names`). Dentro de cada app el título es el de la app y no se puede cambiar. Un idioma vacío usa el texto por defecto de ese idioma en el frontend. Por proyecto, sin migración.

- `GET /api/v1/setup/branding` agrega `home_title`: `{ es, en }` con cada texto recortado y cortado a 30 caracteres, `null` donde un idioma no tiene texto, o `null` completo si ningún idioma tiene texto (también si lo guardado está corrupto o no es un objeto). Sin proyecto: `home_title: null`. Los demás campos no cambian. Es público y no sensible (se ve en la cabecera del widget).
- `PATCH /projects/me` con `settings.home_title` (reemplaza todo el mapa): un objeto `{ es?: string|null, en?: string|null }`. Cada texto se recorta, tiene de 1 a 30 caracteres, sin caracteres de control ni saltos de línea y sin `<` ni `>`. `null`, un texto vacío o solo espacios quita ese idioma. `null`, `{}` o un objeto con todos los idiomas vacíos quita la clave. Cualquier otra forma (no es objeto ni null, clave de idioma desconocida, un valor que no es texto ni null, un texto inválido o de más de 30) es `422 HOME_TITLE_INVALID` sin `message` y no se guarda nada del PATCH. Un PATCH sin la clave no la toca. Solo admin, como antes, siempre filtrado por `project_id`. No se emite evento de socket.

### Tema por defecto y preferencia personal (b37)

Spec: `features/37-feature-theme-default-and-preference.md`. Dos niveles de tema visual, una lista cerrada en `app/core/theme.py` (`VALID_THEMES`: `crew-dragon`, `light-clean`, `dark`, `cyber-soft`, `dusk`, `matrix`, `cyber-human`, `stranger-things`, `light`, `le-art`; el id obsoleto `dark-dragon` sigue valiendo y se guarda y se devuelve como `crew-dragon`). `crew-dragon` es el tema por defecto del producto: el frontend lo aplica cuando no hay ninguno y el backend nunca lo escribe por su cuenta.

- `PATCH /projects/me` con `settings.theme` (tema por defecto del proyecto, solo admin): uno de la lista (se guarda recortado y en minúsculas, nunca el id obsoleto). `null`, un texto vacío o solo espacios quita la clave. Cualquier otro valor (no es texto, no está en la lista) es `422 THEME_INVALID` sin `message` y no se guarda nada del PATCH. Lo ya guardado (id obsoleto o basura) se tolera al leer, no se migra.
- `GET /api/v1/setup/branding` agrega `theme`: el id normalizado, o `null` si falta o es inválido. Público y no sensible. Sin proyecto: `theme: null`. Los demás campos no cambian.
- Migración `021_user_preferences.sql`: `users.preferences TEXT NOT NULL DEFAULT '{}'` (JSON de preferencias de cuenta, hoy solo `theme`). Mismo estilo `skip-if` que las anteriores; los usuarios existentes quedan con `{}` y no se pierden datos.
- `GET /api/v1/auth/me` devuelve `preferences: { theme }` (el id del tema personal, o `null` si no hay, el JSON está corrupto o el tema guardado es inválido). Login, refresh y session no devuelven el usuario con ese modelo, así que no cambian.
- `PATCH /api/v1/auth/me/preferences` (cualquier rol autenticado, siempre el usuario de la sesión, filtrado por `id` y `project_id`): cuerpo `{ "theme": id | null }`. Una clave ausente no cambia nada; `null`, vacío o solo espacios la quita (vuelve a regir el del proyecto). Respuesta `200 { "preferences": { "theme": id | null } }`. Errores: `422 THEME_INVALID` (tema desconocido o que no es texto ni null), `422 VALIDATION_ERROR` (cuerpo que no es objeto, o claves desconocidas), `429 RATE_LIMITED` con `Retry-After` (30 por minuto por usuario), `401` sin sesión. Sin evento de seguridad ni de socket (es un gusto visual, no un dato sensible).

### Estilo del botón por defecto (b38)

Spec: `features/38-feature-button-style.md`. El botón cerrado del chat puede tener 9 estilos. El admin elige el estilo por defecto del proyecto y cada usuario puede elegir el suyo en su dispositivo (solo frontend). Una lista cerrada en `app/core/button_style.py` (`VALID_STYLES`: `beacon`, `dot`, `outline`, `pill`, `neon`, `glass`, `hex`, `radar`, `bubble`). `beacon` es el estilo actual y el valor por defecto cuando no hay ninguno guardado: el backend nunca lo escribe por su cuenta. Por proyecto (`project_id`), sin migración: vive en `settings.button_style`.

- `PATCH /projects/me` con `settings.button_style` (estilo por defecto del proyecto, solo admin): uno de la lista (se guarda recortado y en minúsculas). `null`, un texto vacío o solo espacios quita la clave. Cualquier otro valor (no es texto, no está en la lista) es `422 BUTTON_STYLE_INVALID` sin `message` y no se guarda nada del PATCH. Un PATCH sin la clave no la toca. No se emite evento de socket.
- `GET /api/v1/setup/branding` agrega `button_style`: el id normalizado, o `null` si falta o es inválido (entonces el frontend aplica `beacon`). Público y no sensible. Sin proyecto: `button_style: null`. Los demás campos no cambian.

### Correcciones de la revisión (b39)

Spec: `features/39-feature-review-fixes.md`. Correcciones confirmadas por una revisión amplia.

- `PATCH /projects/me` con `settings.logo_url` (solo admin) ya no guarda cualquier texto: acepta `null` (quita el logo y su archivo, igual que `DELETE /projects/me/logo`), el valor actual, o la ruta EXACTA `/uploads/<id de tu proyecto>/branding/<nombre de archivo simple>` de un archivo que exista en ese directorio de tu propio proyecto (el `logo_url` que devolvió `POST /projects/me/logo`, que es lo que manda el frontend tras subir). Otro proyecto, `..`, barras extra, caracteres raros o un valor que no es texto es `422 LOGO_URL_INVALID` (solo `code`) y no se guarda nada del PATCH. Antes, un admin podía apuntar `logo_url` a un archivo de otro proyecto y borrarlo con los endpoints del logo.
- El borrado del archivo del logo (`POST` y `DELETE /projects/me/logo`, y `PATCH` con `null`) solo elimina archivos bajo `UPLOAD_DIR/<id del proyecto>/branding/` del proyecto que llama, comparados con `Path.relative_to` (nunca con un prefijo de texto). Un valor guardado que apunte a otro lugar se ignora y se limpia sin tocar ningún archivo.
- `GET /api/v1/setup/branding` acepta el parámetro de consulta opcional `api_key` (la clave pública del proyecto, la misma que usan `/projects/verify` y `/projects/maintenance-status`). Con una clave válida devuelve SOLO la marca de ese proyecto. Con una clave desconocida o inactiva devuelve la forma vacía (`{ logo_url: null, project_name: null, button_label: null, position: null, home_title: null, theme: null, button_style: null }`), igual en ambos casos. Sin la clave (widgets viejos) conserva el comportamiento anterior pero determinista: el proyecto activo más antiguo (`ORDER BY created_at ASC, id ASC`). No se expone nada más que antes.
- Cambiar `settings.role_names` por `PATCH /projects/me` registra el mismo evento de seguridad `role_names_changed` que `PUT /projects/role-names` (misma carga, nunca los textos), solo cuando los nombres cambian de verdad.
- La migración `020_wallet_operations.sql` ahora resiste un corte del proceso: el runner (`run_migrations`) acepta varias líneas `-- skip-if:` en un script, cada una abre un bloque que se omite o se ejecuta por separado. La 020 tiene un bloque por cada `ALTER` y otro para el índice, así que una base que quedó solo con la primera columna termina completa en el siguiente arranque. El resultado final es el mismo de antes y una base que ya la aplicó no cambia.

### Exportar a Excel (b35)

Spec: `features/35-feature-excel-export.md`. Tres descargas para el equipo (admin y agent) que generan un archivo `.xlsx` real armado en el servidor: los datos salen con los permisos y el filtro por `project_id` del listado, el frontend solo descarga. Necesita `xlsxwriter` (Python puro, en `requirements.txt`): **en el VPS correr `pip install -r requirements.txt` al desplegar.**

- `GET /api/v1/orders/export`: mismos filtros, validaciones y orden que `GET /orders` (`status`, `type`, `priority`, `assignment`, `source`, `q`, `payment_state`, `sort`, `dir`, `client_id`, `agent_id`), sin `limit` ni `offset`: todas las filas que cumplen. El WHERE lo arma una sola función compartida. Solo `admin` y `agent` (`403 FORBIDDEN` para `client`).
- `GET /api/v1/wallet/entries/export`: mismos filtros que `GET /wallet/entries` (`kind`, `operation`, `currency`, `order_id`, `q`, `from`, `to`, `sort`, `dir`, `user_id`). Cuenta propia para admin y agent; `user_id` de otra cuenta solo para el admin (`404 NOT_FOUND` en otro caso, la misma regla del listado). `403` para `client`.
- `GET /api/v1/wallet/accounts/export`: mismos filtros que `GET /wallet/accounts` (`role`, `q`). Solo admin, igual que el listado.
- `lang` (`es` o `en`, los idiomas de `role_names`; ausente o inválido cae a `en`): idioma de los encabezados, de las etiquetas de estado, prioridad, estado de pago y operación, y de los nombres de rol (el nombre personalizado de b34 para ese idioma, el nombre por defecto si no hay). Los textos fijos viven en `app/core/exports.py`, no en el frontend.
- Respuesta: `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="suportum-<orders|wallet-entries|wallet-accounts>-YYYY-MM-DD.xlsx"` (fecha UTC), `Cache-Control: no-store`. El archivo se arma en memoria y fuera del bucle de eventos (`run_in_threadpool`, hay un solo worker).
- Tope: `MAX_EXPORT_ROWS = 10000` (en `exports.py`). Si hay más la respuesta es `422 { "error": { "code": "EXPORT_TOO_LARGE" } }` y no se genera nada: hay que afinar los filtros. Sin filas el archivo solo lleva el encabezado.
- Límite: 10 exportaciones por minuto por usuario, compartido por los tres endpoints (`429 RATE_LIMITED` con `Retry-After: 60`).
- Auditoría: evento de seguridad `data_exported` (`info`) con `{ user_id, resource, rows }` (`resource` es `orders`, `wallet_entries` o `wallet_accounts`) y la IP, solo si el archivo se generó. Nunca los filtros ni el contenido.
- Una hoja por archivo. Órdenes: referencia (`ORD-XXXXXXXX`), título, tipo, estado, prioridad, importe y moneda (de `details`), cliente, agente, origen, estado de pago, correo del cliente, referencia externa (`external_order_id`), creada, actualizada, entrega estimada. Movimientos: fecha, tipo, operación, importe, moneda, concepto (los códigos `ORDER_PAYMENT` y `ORDER_REVERSAL` traducidos), orden (título, o la referencia). Cuentas: usuario, correo, rol y una columna de saldo por cada moneda con movimientos entre las cuentas exportadas (primero la del proyecto). Los encabezados de cliente y agente de la hoja de órdenes usan los nombres de rol.
- Los importes son números en unidades mayores: los enteros del wallet (unidades menores) se dividen por los decimales de la moneda (CLP y COP no tienen) y `details.amount` ya está en unidades mayores. Las fechas son fechas reales de Excel en UTC. Encabezado en negrita, primera fila inmovilizada, autofiltro y anchos de columna.
- Seguridad de la hoja: ningún texto de usuario se vuelve fórmula. Todo texto se escribe con `write_string` (libro con `strings_to_formulas`, `strings_to_numbers` y `strings_to_urls` apagados) y un texto que empieza por `=`, `+`, `-`, `@`, tabulador o retorno de carro lleva un `'` delante, por si el archivo se reexporta a CSV. Pruebas: `tests/test_excel_export.py`.

### Catálogos de referencia (b40)

Especificación: `features/40-feature-docs-refresh.md`. Las versiones completas las sirve la propia API: `/guide` (página para personas, EN y ES) y `/guide-ai` (JSON para herramientas y agentes de IA, claves `project_settings`, `rate_limits`, `security_events` y `operations`). La prueba guardiana `tests/test_guide_coverage.py` falla cuando una ruta, un evento de socket o un tipo de evento de seguridad del código falta en las guías.

**Ajustes del proyecto.** Se cambian con `PATCH /api/v1/projects/me { name?, settings?, enforce_domain? }` (solo admin). `settings` se fusiona en el primer nivel: una clave que envías reemplaza esa clave completa (`home_title` y `role_names` reemplazan todo su mapa) y las claves que no envías conservan su valor. Cada clave con validador se revisa antes de escribir: una clave inválida rechaza todo el PATCH con su código y no se guarda nada. `null`, un texto vacío o solo espacios quita `button_label`, `position`, `button_style`, `theme` y `home_title`.

| Clave | Tipo | Código de error | Quién la ve | Se cambia con |
|---|---|---|---|---|
| `theme` | lista cerrada de ids | `THEME_INVALID` (422) | pública, `GET /setup/branding` | PATCH |
| `button_label` | texto, recortado, máx. 60 | `BUTTON_LABEL_INVALID` (422) | pública | PATCH |
| `position` | lista cerrada de esquinas | `POSITION_INVALID` (422) | pública | PATCH |
| `button_style` | lista cerrada de ids | `BUTTON_STYLE_INVALID` (422) | pública | PATCH |
| `home_title` | `{ es?, en? }`, de 1 a 30 caracteres cada uno | `HOME_TITLE_INVALID` (422) | pública | PATCH |
| `role_names` | `{ client?, agent?, admin? }`, cada uno `{ es?, en? }` | `ROLE_NAME_INVALID`, `ROLE_NAME_DUPLICATE` (422), `VALIDATION_ERROR` (400) | cualquier usuario con sesión | `PUT` y `DELETE /projects/role-names`, o PATCH |
| `wallet_currency` | código de moneda de la lista cerrada | `CURRENCY_NOT_SUPPORTED` (422) | cualquier usuario con sesión | `PUT /projects/currency`, o PATCH |
| `logo_url` | ruta bajo `/uploads/<project id>/branding/` | `LOGO_URL_INVALID` (422) | pública | `POST` y `DELETE /projects/me/logo`, o PATCH `null` |
| `language` | texto, sin validar | ninguno | solo admin | `POST /setup`, o PATCH |

`name`, `enforce_domain`, `maintenance` y `api_key` son columnas aparte (`PATCH`, `PUT /projects/maintenance` y `POST /projects/me/rotate-key`). Cualquier otra clave dentro de `settings` se guarda tal cual, la devuelve `GET /projects/me`, y nada la lee ni la envía a `/setup/branding`. Cuando una prop del widget tiene el mismo nombre, gana el valor guardado por el admin. El orden exacto de cada opción está en el README del paquete, sección "Quién controla qué".

**Límites de peticiones.** Un límite superado responde `429 { "error": { "code": "RATE_LIMITED" } }` (un evento de error `{ code: "RATE_LIMITED" }` en sockets). Los contadores viven en memoria, por proceso: un reinicio los borra.

| Límite | Aplica a | Tope y ventana | Clave | `Retry-After` |
|---|---|---|---|---|
| `login_ip` | `POST /auth/login` | 30 intentos, 300 s | IP | no |
| `login_account` | `POST /auth/login` | 5 intentos fallidos, 300 s | correo y proyecto | no |
| `register` | `POST /auth/register` | 2 por minuto y 10 por hora por IP, 30 por minuto global | IP y global | de 30 a 300 s, misma respuesta para toda causa |
| `captcha_generation` | `GET /auth/captcha` | 20 desafíos, 60 s | IP | de 30 a 300 s |
| `captcha_failures` | `POST /auth/register` | 10 captchas errados, 600 s | IP | de 30 a 300 s |
| `setup` | `POST /setup` | 3 proyectos, 86400 s | IP | no |
| `verify` | `GET /projects/verify` | 30, 60 s | IP | no |
| `maintenance_status` | `GET /projects/maintenance-status` | 60, 60 s | IP | no |
| `rotate_key` | `POST /projects/me/rotate-key` | 5, 3600 s | proyecto | 3600 |
| `preferences` | `PATCH /auth/me/preferences` | 30, 60 s | usuario | 60 |
| `notes_write` | escrituras de notas | 120, 60 s | usuario | 60 |
| `order_claim` | `POST /orders/claim` | 5 fallidos por usuario y 20 por IP, 3600 s | usuario e IP | 3600 |
| `export` | los tres endpoints `/export` | 10, 60 s, compartido | usuario | 60 |
| `wallet_transfer` | `POST /wallet/transfer` | 60, 60 s | admin | 60 |
| `direct_list`, `direct_open`, `direct_search`, `direct_action` | chats directos | 60, 20, 30 (10 s) y 60 por 60 s | usuario | no |
| `server_key_ip_total`, `server_key_ip_failures`, `server_key` | `/integrations/orders` | 240, 20 fallidos y 60 por 60 s | IP, IP, clave de servidor | 60 |
| `socket_message_send`, `socket_load_more` | `message:send`, `message:load_more` | 30, 60 s cada uno | usuario | evento de error, sin cabecera |

**Eventos de seguridad.** Filas de la tabla `security_events` (`kind`, `severity`, `project_id`, `ip`, `payload` JSON, `created_at`, `resolved_at`). Todavía no hay endpoint HTTP para leerlas: usa `app.core.security_events.list_events` o SQL. Los payloads nunca llevan texto libre, contraseñas, tokens, claves completas, filtros ni contenido de mensajes. Se purgan tras `SECURITY_EVENTS_RETENTION_DAYS`; un evento de circuito abierto nunca se purga. Los tipos "agregados" escriben una fila por tipo, IP y alcance por hora con un contador de golpes.

| Tipo | Severidad | Cuándo |
|---|---|---|
| `REGISTRATION_CIRCUIT_OPEN` | crítica | Las cuentas creadas en los últimos 60 min llegaron a `REGISTER_GLOBAL_MAX_PER_HOUR`. Se cierra solo |
| `REGISTRATION_RATE_LIMITED`, `CAPTCHA_ABUSE` | aviso, agregado | Un registro fue bloqueado por el límite por IP, o una IP llegó al límite de fallos de captcha |
| `domain_mismatch` | aviso, agregado | Login, registro o handshake del socket con `enforce_domain` activo desde un dominio que no es el del proyecto |
| `refresh_origin_mismatch` | aviso | La cookie de refresh se usó desde un `Origin` que no es el que inició la sesión (o la cookie no tiene origen guardado). Como máximo una fila por usuario y origen cada 5 minutos |
| `server_key_invalid`, `server_key_ip_denied` | aviso, agregado | Una clave de servidor mala, o usada desde una IP fuera de su lista |
| `order_claim_failed` | aviso, agregado | Un comprador falló al reclamar una orden. La referencia y el id de pago nunca se guardan |
| `project_domain_policy_changed` | aviso | `enforce_domain` cambió de verdad |
| `server_key_created`, `server_key_revoked` | info | Se creó o se revocó una clave de servidor |
| `order_claim_success` | info | Un comprador reclamó una orden |
| `project_key_rotated` | info | Se rotó la `api_key` del proyecto |
| `wallet_transfer` | info | Una recarga, un envío o un retiro del admin |
| `maintenance_changed`, `currency_changed` | info | Cambió el mantenimiento o la moneda por defecto |
| `role_names_changed`, `role_names_reset` | info | Cambiaron los nombres de los roles (también por `PATCH /projects/me`) o se restablecieron. Nunca los textos |
| `data_exported` | info | Se generó una exportación a Excel: `{ user_id, resource, rows }`, nunca los filtros |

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
| `AUTH_REFRESH_EXPIRED` | 401 | Cookie de refresh token ausente o vencida, o usada desde un `Origin` distinto al del sitio que inició la sesión (misma respuesta a propósito) |
| `AUTH_SESSION_REVOKED` | 401 | Token emitido antes de `SESSIONS_VALID_AFTER` (todas las sesiones revocadas) |
| `AUTH_SESSION_EXPIRED` | 401 | Token de no admin emitido antes del `sessions_valid_after` del proyecto (corte por mantenimiento), o sin `iat` una vez que existe un corte |
| `MAINTENANCE` | 503 | El proyecto está en modo mantenimiento y quien llama es client o agent (login, registro, refresh, sesión, REST, handshake de socket). El cuerpo también lleva el `message` opcional del admin |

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
| `NOTES_LIMIT` | 409 | La cuenta ya tiene 200 notas |
| `NOTE_COLOR_INVALID` | 422 | El `color` de la nota no es exactamente `#RRGGBB` |
| `CURRENCY_NOT_SUPPORTED` | 422 | Un código de moneda bien formado fuera de la lista cerrada. El cuerpo también lleva `supported` (los códigos aceptados) |
| `INSUFFICIENT_BALANCE` | 409 | `send` (el admin) o `withdraw` (la cuenta) de wallet con menos saldo que el monto en ESA moneda |
| `ROLE_NAME_INVALID` | 422 | Un nombre de rol está vacío, tiene más de 24 caracteres, o lleva caracteres de control, saltos de línea, `<` o `>` |
| `ROLE_NAME_DUPLICATE` | 422 | Dos de los tres nombres de rol son iguales, sin importar mayúsculas ni acentos |
| `BUTTON_LABEL_INVALID` | 422 | `settings.button_label` en `PATCH /projects/me` no es texto, tiene más de 60 caracteres, o lleva caracteres de control, saltos de línea, `<` o `>` |
| `POSITION_INVALID` | 422 | `settings.position` en `PATCH /projects/me` no es texto o no es una de `bottom-right`, `bottom-left`, `top-right`, `top-left` |
| `HOME_TITLE_INVALID` | 422 | `settings.home_title` en `PATCH /projects/me` no es objeto ni null, tiene un idioma distinto de `es` o `en`, tiene un valor que no es texto ni null, o tiene un texto de más de 30 caracteres o con caracteres de control, saltos de línea, `<` o `>` |
| `THEME_INVALID` | 422 | `settings.theme` en `PATCH /projects/me`, o `theme` en `PATCH /auth/me/preferences`, no es texto o no es uno de la lista cerrada de ids de tema (`crew-dragon`, `light-clean`, `dark`, `cyber-soft`, `dusk`, `matrix`, `cyber-human`, `stranger-things`, `light`, `le-art`) |
| `LOGO_URL_INVALID` | 422 | `settings.logo_url` en `PATCH /projects/me` no es `null`, no es el valor actual y no es la ruta exacta `/uploads/<id de tu proyecto>/branding/<nombre de archivo>` de un archivo existente de tu propio proyecto (otro proyecto, `..`, barras extra, no es texto) |
| `BUTTON_STYLE_INVALID` | 422 | `settings.button_style` en `PATCH /projects/me` no es texto o no es uno de la lista cerrada de ids de estilo de botón (`beacon`, `dot`, `outline`, `pill`, `neon`, `glass`, `hex`, `radar`, `bubble`) |
| `EXPORT_TOO_LARGE` | 422 | Una exportación a Excel (`/orders/export`, `/wallet/entries/export`, `/wallet/accounts/export`) tendría más de 10000 filas. No se genera nada: hay que afinar los filtros |

### Errores de Lógica de Negocio

| Código | HTTP | Causa |
|---|---|---|
| `INVALID_TRANSITION` | 400 | Transición de estado de la orden no permitida por la máquina de estados (ej. una orden settled o cancelada no puede cambiar; `completed` solo pasa a `settled`, por un admin, con el endpoint de pago) |
| `NO_AGENT` | 409 | Pago de orden: la orden aún no tiene agente |
| `ALREADY_SETTLED` | 409 | Pago de orden: hay un pago `paid` vigente (posterior al último `voided`), o `held` sobre una orden `settled` |
| `ORDER_CANCELLED` | 409 | Pago de orden: una orden cancelada no se puede pagar |
| `ALREADY_VOIDED` | 409 | Pago de orden: ya estaba anulado, no queda nada por revertir |
| `PAYMENT_ENDPOINT_REQUIRED` | 409 | `PATCH payment_state: "voided"` en una orden con movimientos vigentes del wallet, o `"held"` con un pago `paid` vigente: usa `POST /orders/{id}/payment` |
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
