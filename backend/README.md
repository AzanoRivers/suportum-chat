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

---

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
| `FORBIDDEN_ROOM` | 403 | User tries to join a room in another project |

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
| `SLUG_TAKEN` | 409 | Project slug already in use |

### Upload Errors

| Code | HTTP | Trigger |
|---|---|---|
| `UPLOAD_TOO_LARGE` | 413 | File exceeds the configured size limit |
| `UPLOAD_TYPE_NOT_SUPPORTED` | 415 | File is not JPEG, PNG, GIF, or WebP |
| `UPLOAD_CORRUPT` | 422 | Magic bytes do not match declared MIME type |

### Rate Limiting

| Code | HTTP | Trigger |
|---|---|---|
| `RATE_LIMITED` | 429 | Client exceeded the per-IP request threshold |

### Business Logic Errors

| Code | HTTP | Trigger |
|---|---|---|
| `INVALID_TRANSITION` | 422 | State machine transition not allowed (e.g. closed ticket cannot be reopened) |
| `MESSAGE_TOO_LONG` | 422 | Message body exceeds 4000 characters |
| `INVALID_ROOM_ID` | 422 | Room ID format validation failed |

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

---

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
| `FORBIDDEN_ROOM` | 403 | El usuario intenta unirse a una sala de otro proyecto |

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
| `SLUG_TAKEN` | 409 | Slug de proyecto ya en uso |

### Errores de Subida de Archivos

| Código | HTTP | Causa |
|---|---|---|
| `UPLOAD_TOO_LARGE` | 413 | Archivo supera el límite de tamaño configurado |
| `UPLOAD_TYPE_NOT_SUPPORTED` | 415 | El archivo no es JPEG, PNG, GIF ni WebP |
| `UPLOAD_CORRUPT` | 422 | Los magic bytes no coinciden con el MIME declarado |

### Limite de Solicitudes

| Código | HTTP | Causa |
|---|---|---|
| `RATE_LIMITED` | 429 | Cliente superó el umbral de solicitudes por IP |

### Errores de Lógica de Negocio

| Código | HTTP | Causa |
|---|---|---|
| `INVALID_TRANSITION` | 422 | Transición de estado no permitida (ej. ticket cerrado no puede reabrirse) |
| `MESSAGE_TOO_LONG` | 422 | El cuerpo del mensaje supera 4000 caracteres |
| `INVALID_ROOM_ID` | 422 | Formato de ID de sala inválido |

### Errores de Validación y Servidor

| Código | HTTP | Causa |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Validación Pydantic del cuerpo de la solicitud falló |
| `INTERNAL_ERROR` | 500 | Excepción de servidor no controlada |
| `SERVICE_UNAVAILABLE` | 503 | Dependencia (DB, storage) temporalmente no disponible |
