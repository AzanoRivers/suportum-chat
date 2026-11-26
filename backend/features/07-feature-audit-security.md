# 07: Auditoría de Seguridad Backend

## 1. Objetivo
Revisión exhaustiva de seguridad de todo el backend antes de ir a producción:
aislamiento multi-tenant, IDOR, inyección SQL, CORS, errores, rate limiting, headers.

## 2. Vectores de Ataque: Checklist Completo

### 2.1 Aislamiento Multi-Tenant
- [ ] Buscar `WHERE id = ?` sin `AND project_id = ?` → bug IDOR garantizado
- [ ] Grep en todos los archivos `*.py`: `fetchone.*WHERE id` sin `project_id`
- [ ] Ningún endpoint acepta `project_id` como query param o body field del usuario
- [ ] El `project_id` viene SIEMPRE del JWT, nunca del request del cliente

### 2.2 SQL Injection
- [ ] Grep en `*.py`: ninguna f-string contiene variables de usuario en SQL
- [ ] Patrón prohibido: `f"WHERE username = '{username}'"` o similar
- [ ] Todo parámetro del usuario va como `?` en la query
- [ ] Cláusulas dinámicas (`SET key = ?`) se construyen desde nombres fijos, no inputs

### 2.3 Autenticación y JWT
- [ ] Access token: expiración máxima 15 minutos
- [ ] Refresh token: cookie `HttpOnly; Secure; SameSite=none; path=/api/v1/auth/refresh`
- [ ] `decode_token()` verifica firma y expiración en cada request
- [ ] Socket.IO `on_connect` verifica `jwt.project_id == namespace_project_id`
- [ ] `SECRET_KEY` sin valor por defecto en código: falla si no está en `.env`

### 2.4 CORS
- [ ] `DynamicCORSMiddleware` retorna el `Origin` recibido (no `*`) con `Allow-Credentials: true`
- [ ] Preflight OPTIONS retorna correctamente con 204
- [ ] Cookie de refresh llega en cross-origin (probar desde un dominio diferente)

### 2.5 Upload de Imágenes
- [ ] MIME por magic bytes (no por extensión del archivo)
- [ ] Nombre en disco es UUID, no el nombre original
- [ ] `safe_upload_path` rechaza path traversal (`../`)
- [ ] Videos rechazados con `415`
- [ ] Archivo > MAX_SIZE rechazado con `413` ANTES de procesar con Pillow

### 2.6 Rate Limiting
- [ ] `POST /setup/create`: max 3/IP/24h
- [ ] `message:send` Socket.IO: max 30/user/60s
- [ ] Rate limiter vive en memoria → se resetea al reiniciar. Documentado.

### 2.7 Security Headers
- [ ] `X-Content-Type-Options: nosniff` presente en todas las respuestas
- [ ] `X-Frame-Options: DENY` presente
- [ ] Sin `X-XSS-Protection` (obsoleto y peligroso)

### 2.8 Exposición de Información Interna
- [ ] Stack traces no llegan al cliente (solo a logs)
- [ ] `password` nunca en respuestas de usuarios
- [ ] `SECRET_KEY` nunca en logs ni respuestas
- [ ] `unhandled_exception_handler` loga completo pero retorna `INTERNAL_ERROR` opaco

### 2.9 Permisos por Rol
- [ ] Client no puede acceder a `GET /users` (lista de todos los usuarios)
- [ ] Client no puede acceder a rooms `orders:board`
- [ ] Agent no puede cambiar rol de otro usuario
- [ ] Admin de proyecto A no puede ver datos de proyecto B

### 2.10 Input Validation
- [ ] `title` de ticket/orden: max chars validado
- [ ] `content` de mensaje: max 4000 chars (`MESSAGE_TOO_LONG`)
- [ ] `room_id` formato válido antes de hacer join (`INVALID_ROOM_ID`)
- [ ] Emails validados con regex o Pydantic `EmailStr`

## 3. Herramientas de Verificación

### Grep de seguridad (PowerShell)
```powershell
# Buscar f-strings en SQL (potencial SQLi)
Select-String -Path "backend\app\**\*.py" -Pattern 'f".*WHERE|f".*INSERT|f".*UPDATE|f".*DELETE' -Recurse

# Buscar WHERE sin project_id
Select-String -Path "backend\app\**\*.py" -Pattern 'WHERE id\s*=' -Recurse

# Buscar password en respuestas
Select-String -Path "backend\app\**\*.py" -Pattern '"password"' -Recurse

# Buscar SECRET_KEY hardcodeada
Select-String -Path "backend\app\**\*.py" -Pattern 'SECRET_KEY\s*=\s*"' -Recurse
```

### Test manual de CORS
```bash
curl -v -H "Origin: https://mysite.com" -H "Authorization: Bearer <token>" \
  https://chat.azanolabs.com/api/v1/auth/me
# Response debe incluir: Access-Control-Allow-Origin: https://mysite.com
```

### Test de IDOR
```bash
# Con token de proyecto A, intentar leer ticket de proyecto B
curl -H "Authorization: Bearer <token_proyecto_A>" \
  http://localhost:8001/api/v1/tickets/<ticket_id_proyecto_B>
# Debe retornar 404, no 200
```

## 4. Performance Básica

- [ ] Queries de listado tienen índices: `idx_messages_project_room`, `idx_tickets_project`, etc.
- [ ] La migración inicial crea todos los índices
- [ ] No hay N+1 queries: usar JOINs donde sea necesario (ej: messages con username del sender)
- [ ] `compress_to_webp` corre en `asyncio.to_thread()`: no bloquea el event loop

## 5. Logging

- [ ] Formato: `%(asctime)s [%(levelname)s] %(name)s: %(message)s`
- [ ] `logger.exception()` en todos los 5xx con traceback completo
- [ ] `logger.warning()` en 4xx
- [ ] NUNCA loguear: password, token JWT, email, contenido de mensajes

## 6. Desarrollo: Pasos

1. Ejecutar greps de seguridad listados en sección 3
2. Para cada finding: corregir y volver a correr el grep
3. Test manual de IDOR con 2 proyectos diferentes
4. Test manual de CORS desde un origen externo
5. Verificar headers de seguridad con `curl -v`
6. Verificar rate limit: enviar 31 mensajes en 60s → el 31 debe ser rechazado
7. Verificar que ningún 5xx expone stack trace al cliente

## 7. Criterios de Aprobación (Done)
- [ ] Cero f-strings en SQL detectadas por grep
- [ ] Cero queries sin `project_id` detectadas por grep
- [ ] IDOR test: ticket de proyecto B retorna 404 con token de proyecto A
- [ ] CORS funciona cross-origin con credentials
- [ ] Security headers presentes en todas las respuestas
- [ ] Rate limit funciona en messages (30/60s)
- [ ] `password` nunca en ninguna respuesta de usuario
- [ ] Reviewer confirma APPROVED

## 8. Extension: control de expiracion del token en el socket abierto

Hasta ahora el JWT solo se validaba en `connect`. Un socket abierto seguia operando con un token vencido. El control vive en el BACKEND, el frontend solo obedece.

- En `connect` se guarda el `exp` del token en la sesion del socket (`save_session`).
- `app/sockets/auth_guard.py`: decorador `requires_fresh_token(evento)` aplicado a todos los eventos entrantes salvo `auth:refresh`. Si el token vencio, el evento no se procesa, se emite `error` con `{ code: "AUTH_TOKEN_EXPIRED", event }` y arranca un temporizador de gracia por socket (uno solo, los rechazos repetidos no lo reinician).
- Evento `auth:refresh` con `{ token }`: valida con `decode_token`, exige el mismo usuario y proyecto (y namespace) de la sesion, actualiza `exp`, cancela la gracia y responde por ack `{ ok: true }`. Si falla responde `{ ok: false, code }` (`AUTH_TOKEN_INVALID`, `AUTH_TOKEN_EXPIRED`, `FORBIDDEN` o `VALIDATION_ERROR`) y la gracia sigue.
- Gracia: `SOCKET_AUTH_GRACE_SECONDS` (por defecto 30, en `config.py` y `.env.example`). Al cumplirse sin token valido, `sio.disconnect`. El temporizador se limpia en `disconnect`.
- Documentado en `app/guide.py` (EN/ES) y `app/guide_ai.py`.
- Pruebas: `tests/test_socket_token_expiry.py`.

## 9. Extension: vida de la sesion controlada por env, revocacion y aviso proactivo

Sin features nuevas. Todo se opera con variables de entorno y reinicio (pensado para un futuro dashboard).

- `REFRESH_TOKEN_EXPIRE_MINUTES` (opcional): si esta definido manda sobre `REFRESH_TOKEN_EXPIRE_DAYS`, tanto en el JWT de refresh como en el `max_age` de la cookie (`core/auth.py: refresh_token_ttl`, `refresh_cookie_max_age`).
- `SESSIONS_VALID_AFTER` (epoch en segundos, 0 = off): `decode_token` rechaza todo token con `iat` anterior con `AUTH_SESSION_REVOKED` (REST, `/auth/refresh`, `/auth/session`, connect y `auth:refresh`). El guard de eventos tambien lo revisa sobre el `iat` guardado en la sesion del socket. Un token sin `iat` cuenta como revocado cuando el corte es mayor que 0. Los tokens llevan `iat` y `exp` en segundos enteros.
- La cookie de refresh pasa a `path=/api/v1/auth` (antes solo `/refresh`) para que tambien llegue a `GET /api/v1/auth/session`. Login y registro limpian la cookie del path antiguo y logout borra ambas.
- `GET /api/v1/auth/session`: token de acceso valido responde `{ valid, renewed: false, role, user_id, project_id }` sin consultar la base de datos. Si falta o vencio, renueva con la cookie igual que `/refresh` (`renewed: true` y `access_token`). Si no, 401 con `AUTH_TOKEN_EXPIRED`, `AUTH_REFRESH_EXPIRED` o `AUTH_SESSION_REVOKED` (la revocacion no intenta renovar).
- Aviso proactivo (`sockets/auth_guard.py`): `schedule_expiry` programa UN temporizador por socket al `exp` (connect y cada `auth:refresh` valido lo reemplazan). Al cumplirse, si la sesion sigue con ese `exp`, emite `session:expired` con `{ code }` y arranca la misma gracia que ya desconecta. `disconnect` limpia ambos temporizadores (`cancel_session_timers`).
- Nuevo codigo `AUTH_SESSION_REVOKED` en README, `guide.py` y `guide_ai.py`.
- Pruebas: `tests/test_session_control.py`.

## 10. Extension: registro seguro (captcha, limites, interruptor de circuito, eventos)

Extension de esta feature, sin feature nueva. Protege `POST /api/v1/auth/register`. Codigo: `core/captcha.py`, `core/signup_guard.py`, `core/security_events.py`, migracion `009_signup_security.sql`, purga en `core/cleanup.py`. Pruebas: `tests/test_signup_protection.py` (y `tests/conftest.py`, que reinicia el estado en memoria antes de cada test).

### 10.1 Orden de comprobaciones en register
1. Circuito global y limites (baratos, sin gastar desafios). 2. Captcha. 3. Validaciones y base de datos (proyecto, hash, INSERT).

### 10.2 Contrato publico (sin pistas)
Solo existen dos codigos nuevos hacia afuera. Ningun cuerpo ni cabecera expone limites, conteos, nombres de variables, IPs, ids internos ni el motivo. No se agregan cabeceras `X-RateLimit-*`.
- `RATE_LIMITED` (429), cuerpo exacto `{"error":{"code":"RATE_LIMITED"}}`, para TODO bloqueo: IP por minuto, IP por hora, global por minuto, circuito abierto, fallos de captcha por IP y generacion de desafios por IP. `Retry-After`: valor grueso, multiplo de 30 s hacia arriba, minimo 30 y maximo 300, nunca el tiempo exacto.
- `CAPTCHA_INVALID` (400), para faltante, vencido, reutilizado, inexistente o incorrecto (indistinguibles): `{"error":{"code":"CAPTCHA_INVALID","captcha":{...desafio nuevo...}}}`. El id viejo ya no sirve.
- `REGISTRATION_PAUSED`, `CAPTCHA_REQUIRED` y `CAPTCHA_EXPIRED` NO existen como codigos publicos. El motivo real solo vive en `security_events` y en los logs.
- Los 5xx usan `INTERNAL_ERROR` generico (handlers globales). Un 409 (`DATA_IN_USE`) o un 401 ya consumio el captcha: el cliente debe pedir uno nuevo.

### 10.3 Captcha de suma
- `GET /api/v1/auth/captcha` (publico, `Cache-Control: no-store`). El servidor genera `a + b` (a en 2..19, b en 2..9) y guarda en memoria `captcha_id` (`secrets.token_urlsafe`), respuesta, expiracion (`CAPTCHA_TTL_SECONDS`) e IP que lo pidio. Respuesta: `{captcha_id, width: 220, height: 80, strokes: [[[x,y],...],...], noise: [[[x,y],...],...], expires_in}`. `strokes` son las polilineas de los glifos de `a+b=?` (fuente de trazos propia en `core/captcha.py`: digitos, `+`, `=`, `?`), cada glifo con rotacion, escala y desplazamiento aleatorios, jitter por punto y orden de trazos barajado. `noise` son lineas senuelo, segmentos cortos y arcos. Coordenadas con 1 decimal. El texto y los numeros nunca salen ni se loguean.
- Un solo uso: se consume al validar, acierte o falle. El id es unico y NO esta atado a la IP (en redes moviles y NAT la IP cambia entre pedir y enviar); la IP solo se guarda para auditoria.
- Body de register: `captcha_id`, `captcha_answer` (solo digitos, max 3). Son opcionales a nivel de esquema para que su ausencia responda `CAPTCHA_INVALID` y no `VALIDATION_ERROR`. Comparacion con `hmac.compare_digest`.
- Fallos por IP: `CAPTCHA_MAX_FAILS_PER_10MIN` (todo fallo cuenta) y despues `429 RATE_LIMITED` (evento `CAPTCHA_ABUSE`). Generacion por IP: `CAPTCHA_MAX_PER_MINUTE`. Memoria acotada: `CAPTCHA_MAX_ACTIVE` desafios, limpieza de vencidos (se conservan un TTL mas) al generar y desalojo del mas viejo si sigue lleno.
- `REGISTER_CAPTCHA_ENABLED=false` lo desactiva (solo tests o desarrollo); `GET /auth/captcha` responde entonces 404 `NOT_FOUND`.
- **Limitacion honesta**: es un freno contra bots simples, no una defensa contra un bot dedicado (vision por computadora lo resuelve). Ahi mandan los limites por IP, el global y el circuito.

### 10.4 Tablas
- `account_creations(id TEXT PK uuid, ip, project_id, user_id, created_at)` (ya no es excepcion a la regla de UUID: `signup_guard.record_creation` genera `uuid4().hex`. La 009 creo la tabla con `INTEGER AUTOINCREMENT` y no se edita porque ya esta aplicada en bases existentes; la migracion `011_account_creations_uuid.sql` la reconstruye conservando filas. Idempotencia: el runner `run_migrations` soporta una primera linea `-- skip-if: <SELECT>` y omite el script si la consulta devuelve alguna fila; la 011 se omite cuando `id` ya es TEXT) con indices `(ip, created_at)` y `(created_at)`. Una fila SOLO cuando la cuenta se crea con exito, en la misma transaccion que el INSERT de `users`. Retencion `ACCOUNT_CREATIONS_RETENTION_DAYS` (7).
- `security_events(id uuid PK, kind, severity info|warning|critical, created_at, resolved_at, project_id, ip, payload JSON)` con indices `(kind, created_at)` y `(created_at)`. Retencion `SECURITY_EVENTS_RETENTION_DAYS` (180); un `REGISTRATION_CIRCUIT_OPEN` sin `resolved_at` nunca se purga.

### 10.5 Limites y circuito (`core/signup_guard.py`)
- Por IP por hora `REGISTER_IP_MAX_PER_HOUR` (10, ventana movil, desde la tabla). Estrictos por minuto: por IP `REGISTER_IP_MAX_PER_MINUTE` (2) y global `REGISTER_GLOBAL_MAX_PER_MINUTE` (30). Si la tabla falla se usa un respaldo en memoria y se loguea un warning; el registro sigue protegido.
- Interruptor de circuito: si las cuentas de los ultimos 60 min (todas las IPs y proyectos) >= `REGISTER_GLOBAL_MAX_PER_HOUR` (1000), todo registro responde el mismo `429 RATE_LIMITED`. Se reabre solo cuando la ventana baja del limite. Abierto, decide desde memoria 5 s sin tocar la base; cerrado, una consulta indexada de a lo sumo ~1000 filas por intento (mas simple y correcto que un cache). Si el proceso se reinicia con un evento abierto, se adopta (ventana aun llena) o se cierra con `closed_reason=restart_reconcile`.
- Consistencia en paralelo: un `asyncio.Lock` cubre "contar y reservar". Las reservas en vuelo cuentan contra los limites hasta liberarse, asi 10 peticiones simultaneas nunca superan un limite (un solo worker).

### 10.6 Eventos de seguridad (`core/security_events.py`)
- `REGISTRATION_CIRCUIT_OPEN` (critical) al abrir, payload `{triggered_at, window_seconds: 3600, limit, count_in_window, top_ips (10), top_projects (5), per_minute_peak, settings_snapshot, server_started_at, blocked_attempts}`. Al cerrar: `resolved_at` y `payload.closed_at`, `blocked_attempts`, `duration_seconds`. Los intentos bloqueados se acumulan en memoria y se vuelcan cada 25 intentos, cada 60 s y al cerrar (sin una fila por intento).
- `REGISTRATION_RATE_LIMITED` (warning, `payload.scope` = `ip_minute` | `ip_hour`) y `CAPTCHA_ABUSE` (warning, `scope` `captcha_fails`): una fila por IP, alcance y hora con contador `hits` (vuelco cada 10 intentos o 60 s). Memoria acotada: el agregado en memoria se poda por ventana (1 h, volcando antes lo pendiente) y tiene tope duro de 5000 claves con desalojo de la mas vieja (volcando antes sus hits). Tope de 200 filas NUEVAS agregadas por hora: superado, el intento solo se cuenta en memoria (`suppressed_total`) y en log, sin insertar fila. Los contadores de captcha por IP (generacion 60 s, fallos 600 s) barren con su propia ventana y tienen tope duro de 20000 claves.
- Toda escritura es a prueba de fallos y deja `logger.warning("security_event kind=... ip=... count=...")`.
- Lectura para el monitor futuro (sin endpoint): `list_events(db, kind=None, since=None, limit=100)` devuelve los mas recientes primero, con `payload` ya como dict (`since` acepta `YYYY-MM-DD HH:MM:SS` o ISO UTC) y vuelca antes los contadores pendientes. Circuitos abiertos: `kind='REGISTRATION_CIRCUIT_OPEN'` con `resolved_at` nulo.

### 10.7 Variables (`config.py`, `.env.example`)
Enteros positivos validados al arrancar (`0` o negativo impide arrancar): `REGISTER_IP_MAX_PER_HOUR=10`, `REGISTER_IP_MAX_PER_MINUTE=2`, `REGISTER_GLOBAL_MAX_PER_MINUTE=30`, `REGISTER_GLOBAL_MAX_PER_HOUR=1000`, `CAPTCHA_TTL_SECONDS=120`, `CAPTCHA_MAX_FAILS_PER_10MIN=10`, `CAPTCHA_MAX_PER_MINUTE=20`, `CAPTCHA_MAX_ACTIVE=5000`, `ACCOUNT_CREATIONS_RETENTION_DAYS=7`, `SECURITY_EVENTS_RETENTION_DAYS=180`; booleano `REGISTER_CAPTCHA_ENABLED=true`.

### 10.8 Riesgo: IP falseable
`_extract_client_ip` (`api/v1/auth.py`) confia en `CF-Connecting-IP` y `X-Forwarded-For` sin comprobar su origen. Si el backend quedara expuesto sin Cloudflare, un cliente podria falsearlas y evadir los limites por IP. No se cambio la funcion (podria romper produccion). Recomendacion: restringir el origen a los rangos de Cloudflare en nginx (y no exponer el puerto 8001). El limite global por minuto y el circuito no dependen de la IP.

### 10.9 Otras limitaciones
Estado en memoria (captcha, reservas, contadores): se pierde al reiniciar, valido con 1 worker. Los limites por IP y por minuto cuentan solo cuentas creadas con exito; los intentos fallidos los frena el captcha. Los contadores agregados pueden ir hasta 10 intentos o 60 s por detras de la fila hasta el siguiente vuelco.

## 11. Ajustes: registro sin pistas y login indistinguible

### 11.1 `DATA_IN_USE`
- `POST /auth/register`: un conflicto de email o de usuario responde `409 {"error":{"code":"DATA_IN_USE"}}`, sin indicar cual dato choco. El resto de IntegrityError sigue como `INTERNAL_ERROR`. El captcha ya se consumio antes del INSERT: el cliente debe pedir uno nuevo.
- `hash_password` corre ANTES del INSERT, asi que exito y conflicto gastan el mismo trabajo de bcrypt (sin filtrar por tiempo).
- `POST /users` y `PATCH /users/{id}` (solo admin) conservan `EMAIL_TAKEN` / `USERNAME_TAKEN`: ahi el detalle es util y la ruta exige rol admin.

### 11.2 Login indistinguible
- `POST /auth/login`: usuario inexistente, inactivo o contrasena erronea gastan el mismo trabajo (si no hay usuario se verifica contra un hash de relleno calculado al importar `core/auth.py` con las mismas rondas que `hash_password`, y se descarta) y responden el mismo `401 AUTH_INVALID_CREDENTIALS`, mismo cuerpo y cabeceras.
- `/auth/refresh` y `/auth/session`: los codigos de sesion (`AUTH_REFRESH_EXPIRED`, `AUTH_TOKEN_EXPIRED`, `AUTH_SESSION_REVOKED`, `AUTH_TOKEN_INVALID`) dependen de un token firmado que el cliente ya posee; ninguno revela si existe una cuenta por email.

### 11.3 `/setup` sin pistas
- `POST /setup` (publico): un conflicto de slug, correo o usuario responde `409 {"error":{"code":"DATA_IN_USE"}}`, mismo codigo y cuerpo que el registro, sin indicar cual dato choco (`SLUG_TAKEN`, `EMAIL_TAKEN` y `USERNAME_TAKEN` ya no existen en esta ruta). El resto de IntegrityError sigue como `INTERNAL_ERROR`.
- `hash_password` corre al inicio, antes de la comprobacion de slug y del INSERT: slug repetido, correo/usuario repetido y exito gastan el mismo trabajo de bcrypt.
- Se elimino `GET /setup/check-slug/{slug}`: era un oraculo publico de existencia de slugs y el wizard no lo usa.
- Se mantienen, por ser imprescindibles para el flujo legitimo: `GET /setup/branding` (logo y nombre del unico proyecto activo, necesarios en login y registro antes de autenticar), `GET /projects/verify?api_key=` (estado `not_found` / `ready` / `domain_mismatch` para decidir pantalla; exige conocer la API key, que es aleatoria de 128 bits, y no revela datos de usuarios) y `GET /setup/health` (sin datos de proyectos). Los errores de `/auth/login` y `/auth/register` por API key invalida responden `AUTH_INVALID_CREDENTIALS` sin distinguir causa.

