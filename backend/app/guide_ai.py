from fastapi.responses import JSONResponse

from app.core.machines.direct_machine import APPS_BY_ROLE

_GUIDE_AI = {
    "meta": {
        "name": "Suportum API",
        "version": "1.0.0",
        "base_url": "https://chat.azanolabs.com",
        "description": (
            "Multi-tenant real-time support platform. "
            "One backend process serves multiple independent projects. "
            "Authentication: JWT Bearer token (15 min expiry) + refresh_token HttpOnly cookie (7 days). "
            "All data is scoped to a project_id derived from the api_key."
        ),
        "guide_html": "https://chat.azanolabs.com/guide",
        "transports": ["REST (HTTP/1.1)", "WebSocket via Socket.IO"],
        "socket_io_namespace": "/<api_key>",
        "roles": ["client", "agent", "admin"],
        "error_shape": {"error": {"code": "ERROR_CODE"}},
        "socket_error_shape": {"code": "ERROR_CODE"},
    },

    "authentication": {
        "type": "Bearer JWT",
        "obtain": "POST /api/v1/auth/login or POST /api/v1/auth/register",
        "header": "Authorization: Bearer <access_token>",
        "access_token_ttl": "15 minutes",
        "refresh_token_ttl": "REFRESH_TOKEN_EXPIRE_MINUTES if set, else REFRESH_TOKEN_EXPIRE_DAYS (env vars). Also the cookie max_age",
        "refresh_mechanism": "POST /api/v1/auth/refresh using refresh_token HttpOnly cookie (cookie path /api/v1/auth)",
        "session_check": "GET /api/v1/auth/session: cheap check that renews with the cookie when the access token is expired",
        "revocation": (
            "Env var SESSIONS_VALID_AFTER (epoch seconds, default 0 = off). Every token (access and refresh) with iat "
            "before it is rejected with AUTH_SESSION_REVOKED in REST, /auth/refresh, /auth/session and sockets. "
            "Tokens without iat count as revoked when it is > 0. Change it and restart the backend."
        ),
        "api_key_note": (
            "api_key is a PUBLIC project identifier (like Firebase apiKey or Intercom app_id). "
            "Safe to embed in client-side code. "
            "Data access always requires valid user credentials on top of it."
        ),
    },

    "endpoints": {
        "setup": [
            {
                "method": "POST",
                "path": "/api/v1/setup",
                "auth": "public",
                "description": "Create a new project. Returns the api_key for all subsequent calls.",
                "rate_limit": "3 per IP per 24 hours",
                "body": {
                    "name": "string (required)",
                    "admin_email": "string (required)",
                    "admin_username": "string (required)",
                    "admin_password": "string (required, min 8 chars)",
                    "language": "string (optional): 'en' or 'es'",
                    "slug": "string (optional): auto-generated from name if absent",
                    "logo_data": "string (optional): base64 data URI",
                },
                "response": {
                    "api_key": "string",
                    "project_id": "string",
                    "admin": {"user_id": "string", "username": "string"},
                },
            },
            {
                "method": "GET",
                "path": "/api/v1/setup/health",
                "auth": "public",
                "description": "API liveness check.",
                "response": {"status": "ok", "version": "1.0.0"},
            },
            {
                "method": "GET",
                "path": "/api/v1/setup/check-slug/{slug}",
                "auth": "public",
                "description": "Check if a project slug is available.",
                "response": {"available": "boolean"},
            },
            {
                "method": "GET",
                "path": "/api/v1/setup/branding",
                "auth": "public",
                "description": "Project branding for the login screen.",
                "response": {"logo_url": "string | null", "project_name": "string"},
            },
        ],

        "auth": [
            {
                "method": "POST",
                "path": "/api/v1/auth/login",
                "auth": "public",
                "body": {"api_key": "string", "email": "string", "password": "string"},
                "response": {
                    "access_token": "string",
                    "role": "client | agent | admin",
                    "user_id": "string",
                    "project_id": "string",
                },
                "side_effects": ["Sets refresh_token HttpOnly cookie"],
            },
            {
                "method": "POST",
                "path": "/api/v1/auth/register",
                "auth": "public",
                "description": "Register a new user with role 'client'.",
                "body": {
                    "api_key": "string",
                    "email": "string",
                    "username": "string",
                    "password": "string",
                    "captcha_id": "string (from GET /api/v1/auth/captcha)",
                    "captcha_answer": "string (digits only, max 3)",
                },
                "response": {
                    "access_token": "string",
                    "role": "client",
                    "user_id": "string",
                    "project_id": "string",
                },
                "errors": {
                    "RATE_LIMITED": "429 for any block (per-IP and global limits, circuit breaker, captcha abuse). Same body for every cause, coarse Retry-After 30 to 300 s",
                    "CAPTCHA_INVALID": "400 for any captcha failure. error.captcha is a new challenge to draw (old id is dead)",
                },
                "side_effects": ["Sets refresh_token HttpOnly cookie"],
            },
            {
                "method": "GET",
                "path": "/api/v1/auth/captcha",
                "auth": "public",
                "description": "Drawing challenge for the sign-up sum. Paint strokes and noise as polylines on a canvas. Single use, expires_in seconds. The text is never sent. Anti simple-bot brake only.",
                "response": {
                    "captcha_id": "string",
                    "width": 220,
                    "height": 80,
                    "strokes": "[[[x, y], ...], ...]",
                    "noise": "[[[x, y], ...], ...]",
                    "expires_in": "int seconds",
                },
            },
            {
                "method": "POST",
                "path": "/api/v1/auth/refresh",
                "auth": "refresh_token cookie",
                "description": "Renew access token without re-login.",
                "response": {
                    "access_token": "string",
                    "role": "string",
                    "user_id": "string",
                    "project_id": "string",
                },
            },
            {
                "method": "GET",
                "path": "/api/v1/auth/session",
                "auth": "Bearer (optional) + refresh_token cookie",
                "description": "Cheap session check. Valid access token: no DB query, renewed=false. Missing or expired token and valid cookie: renews like /refresh (renewed=true, access_token included). Otherwise 401 AUTH_TOKEN_EXPIRED, AUTH_REFRESH_EXPIRED or AUTH_SESSION_REVOKED.",
                "response": {
                    "valid": True,
                    "renewed": "boolean",
                    "access_token": "string or null (only when renewed)",
                    "role": "string",
                    "user_id": "string",
                    "project_id": "string",
                },
            },
            {
                "method": "POST",
                "path": "/api/v1/auth/logout",
                "auth": "Bearer",
                "description": "Clears the refresh_token cookie.",
                "response_code": 204,
            },
            {
                "method": "GET",
                "path": "/api/v1/auth/me",
                "auth": "Bearer",
                "response": {
                    "user_id": "string",
                    "role": "string",
                    "project_id": "string",
                    "username": "string",
                },
            },
        ],

        "messages": [
            {
                "method": "GET",
                "path": "/api/v1/messages/{room_id}",
                "auth": "Bearer",
                "description": "Fetch message history for a room. Real-time messages arrive via Socket.IO.",
                "query_params": {
                    "before_id": "id of the oldest message already loaded, for pagination",
                    "limit": "integer (default 50, max 100)",
                },
                "room_id_formats": [
                    "general",
                    "direct:{uid_a}:{uid_b}  (uid_a < uid_b; only its two participants can read it, hidden by the reader: 403 DIRECT_HIDDEN)",
                    "ticket:{ticket_id}",
                ],
            }
        ],

        "direct_chats": [
            {
                "method": "GET",
                "path": "/api/v1/direct-chats",
                "auth": "Bearer",
                "description": (
                    "The caller's direct chats (inbox) without the ones they deleted, most recent first, in one response "
                    "(no pagination: filter and paginate on the client)."
                ),
                "response": {"chats": "DirectChat[]"},
                "DirectChat": {
                    "id": "string",
                    "room_id": "direct:{min}:{max}",
                    "status": "open | closed (closed is read only)",
                    "opened_by": "user id",
                    "created_at": "ISO timestamp",
                    "closed_by": "user id | null",
                    "closed_at": "ISO timestamp | null",
                    "last_message_at": "ISO timestamp | null",
                    "last_message_sender_id": "string | null (sim:user / sim:admin for /test messages)",
                    "last_message_preview": "string | null (text cut to 80 chars; null when the last message is only an image)",
                    "last_message_type": "text | image | text+image | null",
                    "unread_count": "integer (the caller's)",
                    "other": {"id": "string", "username": "string", "role": "string", "is_active": "boolean", "banned": "boolean"},
                },
            },
            {
                "method": "POST",
                "path": "/api/v1/direct-chats",
                "auth": "Bearer (agent | admin; clients never start chats)",
                "description": "Open or get the single chat of the pair. Idempotent: 201 when created, 200 when it existed (closed ones too).",
                "body": {"target_user_id": "string"},
                "response": {"chat": "DirectChat"},
                "errors": [
                    "FORBIDDEN", "USER_NOT_FOUND", "CANNOT_CHAT_SELF", "TARGET_INACTIVE", "TARGET_BANNED",
                    "VALIDATION_ERROR", "RATE_LIMITED",
                ],
            },
            {
                "method": "GET",
                "path": "/api/v1/direct-chats/search-users",
                "auth": "Bearer (agent | admin)",
                "description": (
                    "Active users of the project whose username contains q (case and accent insensitive; % and _ are literal), "
                    "without the caller, alphabetical, max 10. Banned users are returned marked."
                ),
                "query_params": {"q": "string, 1 to 40 characters (VALIDATION_ERROR otherwise)"},
                "response": {"users": "[{ id, username, role, banned }]"},
            },
            {
                "method": "POST",
                "path": "/api/v1/direct-chats/{id}/close",
                "auth": "Bearer (agent | admin who takes part in the chat)",
                "description": "Close the chat (read only) and leave a system mark. Same as /close.",
                "response": {"chat": "DirectChat"},
                "errors": ["FORBIDDEN", "NOT_FOUND (not a participant)", "DIRECT_CLOSED"],
            },
            {
                "method": "POST",
                "path": "/api/v1/direct-chats/{id}/reopen",
                "auth": "Bearer (agent | admin who takes part in the chat)",
                "description": "Reopen a closed chat. Same as /reopen.",
                "response": {"chat": "DirectChat"},
                "errors": ["FORBIDDEN", "NOT_FOUND (not a participant)", "DIRECT_NOT_CLOSED"],
            },
            {
                "method": "DELETE",
                "path": "/api/v1/direct-chats/{id}",
                "auth": "Bearer (a participant)",
                "description": (
                    "Delete for me: hides the chat only for the caller and resets their unread count. Idempotent. The same chat "
                    "reappears when the other person writes or staff opens it again. A client with it hidden cannot send."
                ),
                "response_code": 204,
            },
            {
                "method": "POST",
                "path": "/api/v1/direct-chats/{id}/read",
                "auth": "Bearer (a participant)",
                "description": "Mark as read (unread_count 0). room:join on a direct chat does it too.",
                "response": {"chat": "DirectChat"},
                "errors": ["NOT_FOUND (not a participant)", "DIRECT_HIDDEN"],
            },
        ],

        "direct_chats_notes": (
            "Visibility: only the two participants (no admin exception). A non participant gets 404 NOT_FOUND from /direct-chats, "
            "FORBIDDEN_ROOM from sockets, GET /messages and POST /upload. Sending (socket and upload) is rejected with "
            "DIRECT_CLOSED, DIRECT_HIDDEN, USER_INACTIVE, TARGET_INACTIVE or USER_BANNED (HTTP 403 in POST /upload). "
            "Closed chats are purged after MESSAGE_RETENTION_DAYS (messages, attachments and the chat); open ones never are."
        ),
        "apps_by_role": {role: list(apps) for role, apps in APPS_BY_ROLE.items()},
        "apps_by_role_note": "Apps the launcher shows each role. 'users' is admin only. Single source: app/core/machines/direct_machine.py.",

        "tickets": [
            {
                "method": "GET",
                "path": "/api/v1/tickets",
                "auth": "Bearer",
                "description": "List tickets. Clients see only their own; agents see assigned; admins see all.",
                "query_params": {"status": "string", "priority": "string", "page": "int", "limit": "int"},
            },
            {
                "method": "POST",
                "path": "/api/v1/tickets",
                "auth": "Bearer",
                "body": {
                    "title": "string",
                    "description": "string",
                    "priority": "low | normal | high | urgent",
                },
            },
            {
                "method": "GET",
                "path": "/api/v1/tickets/{ticket_id}",
                "auth": "Bearer",
            },
            {
                "method": "PATCH",
                "path": "/api/v1/tickets/{ticket_id}",
                "auth": "Bearer (agent or admin)",
                "description": "Update status, priority, or assigned agent.",
                "status_machine": "open → in_progress → resolved → closed",
            },
        ],

        "orders": [
            {
                "method": "GET",
                "path": "/api/v1/orders",
                "auth": "Bearer",
                "description": "List orders. Clients see only their own; agents and admins see all.",
                "query_params": {"status": "string", "page": "int", "limit": "int"},
            },
            {
                "method": "POST",
                "path": "/api/v1/orders",
                "auth": "Bearer",
                "body": {
                    "type": "string (project-defined)",
                    "title": "string",
                    "details": "object (project-defined)",
                },
            },
            {
                "method": "PATCH",
                "path": "/api/v1/orders/{order_id}",
                "auth": "Bearer (agent or admin)",
                "status_machine": "pending → active → taken → completed | cancelled",
            },
        ],

        "users": [
            {
                "method": "GET",
                "path": "/api/v1/users",
                "auth": "Bearer (admin only)",
                "query_params": {"role": "string", "page": "int", "limit": "int"},
            },
            {
                "method": "POST",
                "path": "/api/v1/users",
                "auth": "Bearer (admin only)",
                "body": {
                    "email": "string",
                    "username": "string",
                    "password": "string",
                    "role": "client | agent | admin",
                },
            },
            {
                "method": "PATCH",
                "path": "/api/v1/users/{user_id}",
                "auth": "Bearer (admin only)",
                "body": {"username": "string (optional)", "role": "string (optional)", "active": "boolean (optional)"},
            },
            {
                "method": "DELETE",
                "path": "/api/v1/users/{user_id}",
                "auth": "Bearer (admin only)",
                "description": "Soft-delete (deactivates) the user.",
            },
        ],

        "upload": [
            {
                "method": "POST",
                "path": "/api/v1/upload/{room_id}",
                "auth": "Bearer",
                "content_type": "multipart/form-data",
                "field": "file",
                "allowed_types": ["image/jpeg", "image/png", "image/gif", "image/webp"],
                "max_size": "10 MB",
                "max_dimension": "1920px (proportionally scaled)",
                "output_format": "WebP (server re-encodes)",
                "response": {
                    "message_id": "string",
                    "attachment": {
                        "url": "string",
                        "width": "int",
                        "height": "int",
                        "size_bytes": "int",
                    },
                },
                "side_effects": ["Broadcasts message:new Socket.IO event to room participants"],
            }
        ],

        "projects": [
            {
                "method": "GET",
                "path": "/api/v1/projects/me",
                "auth": "Bearer (admin only)",
                "description": "Project metadata: name, slug, settings, plan, timestamps.",
            },
            {
                "method": "PATCH",
                "path": "/api/v1/projects/me",
                "auth": "Bearer (admin only)",
                "body": {"name": "string (optional)", "settings": "object (deep-merged)"},
            },
            {
                "method": "POST",
                "path": "/api/v1/projects/me/rotate-key",
                "auth": "Bearer (admin only)",
                "description": "Generate a new api_key. Existing widget instances disconnect on next reconnect.",
                "response": {"api_key": "string", "warning": "string"},
            },
            {
                "method": "POST",
                "path": "/api/v1/projects/me/logo",
                "auth": "Bearer (admin only)",
                "content_type": "multipart/form-data",
                "field": "file",
                "response": {"logo_url": "string"},
            },
            {
                "method": "DELETE",
                "path": "/api/v1/projects/me/logo",
                "auth": "Bearer (admin only)",
                "response_code": 204,
            },
        ],
    },

    "socketio": {
        "connection": {
            "url": "wss://chat.azanolabs.com/<api_key>",
            "auth": {"token": "<access_token>"},
            "transports": ["websocket"],
            "note": "Namespace is the api_key. Connection is rejected if token is missing or expired.",
        },
        "client_to_server": [
            {
                "event": "auth:refresh",
                "payload": {"token": "string"},
                "description": "Send a fresh access token on an open socket. Ack: {ok: true} or {ok: false, code}. Must be the same user and project. When the socket token expires every other event is rejected with an error event {code: AUTH_TOKEN_EXPIRED, event}, and the server disconnects the socket if no valid auth:refresh arrives within SOCKET_AUTH_GRACE_SECONDS (default 30).",
            },
            {
                "event": "room:join",
                "payload": {"room_id": "string"},
                "description": "Join a chat room and receive its message history (message:history event). Joining a direct chat marks it as read and emits direct:updated to the user.",
            },
            {
                "event": "room:leave",
                "payload": {"room_id": "string"},
            },
            {
                "event": "message:load_more",
                "payload": {"room_id": "string", "before_id": "string (id of the oldest loaded message)"},
                "description": "Load the previous page of history (50 messages). Answered with message:history_more.",
            },
            {
                "event": "message:send",
                "payload": {
                    "room_id": "string",
                    "content": "string",
                    "content_type": "text | image | text+image",
                },
                "rate_limit": "30 messages per user per 60 seconds",
            },
            {
                "event": "typing:start",
                "payload": {"room_id": "string"},
            },
            {
                "event": "typing:stop",
                "payload": {"room_id": "string"},
            },
            {
                "event": "message:delete",
                "payload": {"message_id": "string", "room_id": "string"},
                "roles": ["admin"],
                "description": "In a direct chat the admin must be a participant.",
            },
        ],
        "server_to_client": [
            {
                "event": "session:expired",
                "payload": {"code": "AUTH_TOKEN_EXPIRED | AUTH_SESSION_REVOKED"},
                "trigger": "Proactive: the socket token reached its exp without a valid auth:refresh. The server disconnects after SOCKET_AUTH_GRACE_SECONDS unless a valid auth:refresh arrives. Clients should call GET /api/v1/auth/session.",
            },
            {
                "event": "message:history",
                "payload": {"room_id": "string", "messages": "Message[]", "has_more": "boolean"},
                "trigger": "After room:join - last 50 messages. has_more: older messages exist",
            },
            {
                "event": "message:history_more",
                "payload": {"room_id": "string", "messages": "Message[]", "has_more": "boolean"},
                "trigger": "After message:load_more - the 50 messages before before_id",
            },
            {
                "event": "message:new",
                "payload": {
                    "id": "string",
                    "room_id": "string",
                    "user_id": "string",
                    "username": "string",
                    "role": "string",
                    "content": "string",
                    "content_type": "string",
                    "created_at": "ISO timestamp",
                },
            },
            {
                "event": "message:deleted",
                "payload": {"message_id": "string", "room_id": "string"},
            },
            {
                "event": "typing",
                "payload": {"room_id": "string", "username": "string", "active": "boolean"},
            },
            {
                "event": "direct:updated",
                "payload": {"chat": "DirectChat (as THAT user sees it)"},
                "trigger": (
                    "Sent to user:<id> of each participant (not to someone who deleted the chat): new message, close, reopen, "
                    "reappearance after delete, read from another tab."
                ),
            },
            {
                "event": "direct:removed",
                "payload": {"id": "string", "room_id": "string"},
                "trigger": "Sent to user:<id> of whoever deleted the chat for themselves (their other tabs remove it).",
            },
            {
                "event": "command:result",
                "payload": {"command": "string", "ok": "boolean", "code": "string (when ok is false)"},
                "trigger": (
                    "Reply to action commands, only to the sender. /close and /reopen (admin and agent, direct chats only) "
                    "answer { command, ok: true }; rejections use codes such as NOT_A_DIRECT_CHAT, INVALID_ARGS, DIRECT_CLOSED, "
                    "DIRECT_NOT_CLOSED. /ban and /unban inside a direct chat only accept the other participant "
                    "(TARGET_NOT_PARTICIPANT)."
                ),
            },
            {
                "event": "error",
                "payload": {"code": "string"},
                "description": "See error_codes section",
            },
        ],
    },

    "error_codes": {
        "VALIDATION_ERROR":          {"http": 400, "trigger": "Malformed or missing request fields"},
        "AUTH_MISSING_TOKEN":         {"http": 401, "trigger": "Authorization header absent"},
        "AUTH_TOKEN_INVALID":         {"http": 401, "trigger": "JWT signature invalid or malformed"},
        "AUTH_TOKEN_EXPIRED":         {"http": 401, "trigger": "Access token past expiry (also on an open socket: renew with auth:refresh)"},
        "AUTH_REFRESH_EXPIRED":       {"http": 401, "trigger": "Refresh cookie absent or expired"},
        "AUTH_SESSION_REVOKED":       {"http": 401, "trigger": "Token issued before SESSIONS_VALID_AFTER (all sessions revoked)"},
        "AUTH_INVALID_CREDENTIALS":   {"http": 401, "trigger": "Wrong email, password, or api_key"},
        "FORBIDDEN":                  {"http": 403, "trigger": "User lacks required role"},
        "FORBIDDEN_ROOM":             {"http": 403, "trigger": "User not allowed in that room (a direct chat is only for its two participants)"},
        "DIRECT_CLOSED":              {"http": 409, "trigger": "The direct chat is closed (read only). HTTP 403 in POST /upload"},
        "DIRECT_NOT_CLOSED":          {"http": 409, "trigger": "Reopen a direct chat that is not closed"},
        "DIRECT_HIDDEN":              {"http": 409, "trigger": "The caller deleted this direct chat for themselves (HTTP 403 in room:join, GET /messages and POST /upload)"},
        "TARGET_INACTIVE":            {"http": 409, "trigger": "The other person's account is deactivated"},
        "TARGET_BANNED":              {"http": 409, "trigger": "POST /direct-chats: the person has an active ban"},
        "USER_INACTIVE":              {"http": 403, "trigger": "In a direct chat: the sender's own account is deactivated"},
        "USER_BANNED":                {"http": 403, "trigger": "The user was banned by an admin and cannot send"},
        "CANNOT_CHAT_SELF":           {"http": 400, "trigger": "A chat cannot be opened with yourself"},
        "NOT_A_DIRECT_CHAT":          {"http": None, "trigger": "Command result: /close and /reopen only work in a direct chat"},
        "TARGET_NOT_PARTICIPANT":     {"http": None, "trigger": "Command result: in a direct chat /ban and /unban only accept the other participant"},
        "NOT_FOUND":                  {"http": 404, "trigger": "Resource not found"},
        "PROJECT_NOT_FOUND":          {"http": 404, "trigger": "Unknown api_key or inactive project"},
        "USER_NOT_FOUND":             {"http": 404, "trigger": "User ID not found in this project"},
        "ROOM_NOT_FOUND":             {"http": 404, "trigger": "Room ID not found in this project"},
        "USERNAME_TAKEN":             {"http": 409, "trigger": "Username already registered in this project"},
        "EMAIL_TAKEN":                {"http": 409, "trigger": "Email already registered in this project"},
        "DATA_IN_USE":                {"http": 409, "trigger": "Public sign-up: email or username already in use (does not say which)"},
        "SLUG_TAKEN":                 {"http": 409, "trigger": "Project slug already in use"},
        "UPLOAD_TOO_LARGE":           {"http": 413, "trigger": "File exceeds size limit"},
        "UPLOAD_TYPE_NOT_SUPPORTED":  {"http": 415, "trigger": "File type not allowed"},
        "UPLOAD_CORRUPT":             {"http": 422, "trigger": "Magic bytes mismatch declared MIME type"},
        "INVALID_TRANSITION":         {"http": 422, "trigger": "State machine transition not allowed"},
        "MESSAGE_TOO_LONG":           {"http": 422, "trigger": "Message exceeds 4000 characters"},
        "INVALID_ROOM_ID":            {"http": 422, "trigger": "Room ID format invalid"},
        "RATE_LIMITED":               {"http": 429, "trigger": "Too many requests, or any sign-up block (limits, circuit breaker, captcha abuse). Coarse Retry-After"},
        "CAPTCHA_INVALID":            {"http": 400, "trigger": "Sign-up captcha missing, expired, reused or wrong. Body carries a new captcha challenge"},
        "INTERNAL_ERROR":             {"http": 500, "trigger": "Unhandled server error"},
        "SERVICE_UNAVAILABLE":        {"http": 503, "trigger": "Database or storage temporarily unreachable"},
    },
}


def get_guide_ai() -> JSONResponse:
    return JSONResponse(content=_GUIDE_AI)
