# 12 - Avisos de mensaje, comandos de accion y marcas de estado - Backend

> **Feature ID:** b12
> **Contraparte:** `frontend/features/12-feature-chat-alerts-and-status.md` (f12)
> **Dependencias:** b10 (Experiencia de chat), b11 (Chats de Soporte)
> **Estado:** implementado (2026-10-21). Pendiente de Reviewer completo y de prueba manual.
> **Origen:** ajustes pedidos sobre b10 y b11 al usar la app Soporte: avisos con el widget
> minimizado, comandos de prueba y de gestion, estado de reembolso y marcas de cambio de estado.

## 1. Resumen de cambios

| # | Cambio | Archivos principales |
|---|---|---|
| 1 | Aviso `message:notify` a quien no tiene el chat abierto | `app/core/notifications.py`, `app/sockets/events.py`, `app/api/v1/upload.py` |
| 2 | Comandos diferidos `/testnotify` y `/testnotifyadmin` | `app/core/chat_commands.py`, `app/sockets/events.py` |
| 3 | Comando de accion `/changestatus <estado>` y evento `command:result` | `app/core/chat_commands.py`, `app/core/tickets.py`, `app/sockets/events.py` |
| 4 | `refund` pasa a ser estado final | `app/core/tickets.py` |
| 5 | `last_message_at` y orden de la lista de Soporte | `app/core/tickets.py`, `app/api/v1/tickets.py` |
| 6 | Marca de cambio de estado (mensaje de sistema) | `app/core/tickets.py`, `app/core/history.py`, `app/api/v1/tickets.py` |
| 7 | Ids de mensaje ordenables en el tiempo (UUID v7) | `app/core/ids.py` |
| 8 | Guia de la API con los eventos nuevos | `app/guide.py` |
| 9 | Moderacion: `/ban <usuario> [dias] <motivo>`, `/unban <usuario>` e historial de bloqueos | `app/core/bans.py`, `app/core/chat_commands.py`, `app/sockets/events.py`, `app/api/v1/users.py`, `migrations/005_user_bans.sql`, `006_user_bans_log.sql`, `007_user_bans_reason.sql` |

## 2. Aviso `message:notify`

`message:new` solo llega a quien esta unido a la sala. Con el widget minimizado el destinatario no
lo esta, asi que `app/core/notifications.py` emite ademas `message:notify { room_id }` a su sala
personal `user:{id}` (el socket se une a ella al conectar). El payload no lleva contenido.

- `direct:a:b`: el otro participante.
- `ticket:{id}`: el dueno, solo si escribe otra persona (staff). Nunca el remitente.
- `general`: todos los usuarios conectados del proyecto (`app/sockets/connections.py`) salvo el remitente. No basta con
  `message:new`: el cliente hace `room:leave` de `general` al cerrar el chat y solo conserva su sala personal, asi que con el
  widget minimizado o en otra app no recibiria nada. Con `/testnotify` el remitente es `sim:user`, por eso el admin que lo
  ejecuta tambien recibe el aviso.
- Se dispara desde `message:send` y desde la subida de imagen, despues de emitir `message:new`.
- `emit_message_notify` nunca lanza: un fallo de emision no rompe el envio.
- Las marcas de estado (seccion 6) no generan aviso.

## 3. Comandos

`ChatCommand` gana dos banderas (`app/core/chat_commands.py`):

| Comando | Efecto | Quien |
|---|---|---|
| `/testnotify <seg> <texto>` | Como `/test`, entregado pasados `<seg>` segundos | admin |
| `/testnotifyadmin <seg> <texto>` | Como `/testadmin`, entregado pasados `<seg>` segundos | admin |
| `/changestatus <estado>` | Cambia el estado del chat de Soporte actual. No envia mensaje | admin |

### 3.1 Diferidos (`delayed=True`)

- `<seg>` es un entero de 0 a `MAX_DELAY_SECONDS` (300). Si es invalido o falta el texto, el mensaje se
  envia literal, como cualquier otro texto (`parse_delay`).
- El servidor agenda la entrega con `asyncio` (`_deliver_later`): maximo 20 pendientes
  (`MAX_PENDING_DELIVERIES`, error `RATE_LIMITED` si se supera) y se pierden si el servidor reinicia.
- Al entregar avisa a todos los participantes de la sala, tambien al admin que ejecuto el comando: el
  remitente del aviso es la identidad simulada (`sim:user` o `sim:admin`), no el admin real.
- Para soportarlo, guardar y emitir un mensaje quedo en `_deliver_message`, compartido por el envio normal y
  las entregas diferidas.

### 3.2 Accion (`action=True`): `/changestatus`

- No guarda ni emite mensaje del comando. Solo vale en salas `ticket:{id}`.
- Acepta los estados que el staff puede asignar (`STAFF_STATUS_ORDER`: open, processing, priority,
  error, refund, resolved, closed; `pending` es automatico), sin distinguir mayusculas.
- Cambia el estado con `set_ticket_status(db, project_id, ticket_id, status, actor_id)`, que reutiliza la
  misma notificacion `ticket:updated` que el PATCH.
- Responde solo a quien lo ejecuto con `command:result`:
  - `{ command, ok: true, status }`
  - `{ command, ok: false, code: "INVALID_STATUS", statuses: [...] }` (lista los validos)
  - `{ command, ok: false, code: "NOT_A_SUPPORT_CHAT" | "TICKET_NOT_FOUND" }`
- Como no envia mensaje, no lo frena el cierre del chat: un admin puede reabrir su propio chat cerrado.
- Un no admin envia el texto literal, igual que con los demas comandos.

## 4. `refund` es un estado final

`FINAL_STATUSES = {resolved, closed, refund}`: el dueno ya no puede escribir (mensaje ni imagen,
`TICKET_CLOSED`) y el chat deja de contar para el limite de chats activos
(`SUPPORT_MAX_ACTIVE_CHATS`). El staff si puede seguir escribiendo. No requiere migracion: el estado ya
existia, cambia su interpretacion.

## 5. `last_message_at` y orden

`TICKET_SELECT` agrega `last_message_at`: `MAX(messages.created_at)` de la sala del chat (o
`created_at` si no hubiera mensajes), excluyendo las marcas de sistema. A diferencia de `updated_at`,
no cambia con los cambios de estado. `GET /tickets` ordena por `last_message_at DESC` (mensaje mas
reciente primero) y `ticket:updated` lo incluye.

## 6. Marca de cambio de estado

Cada cambio de estado del staff (`PATCH /tickets/{id}` o `/changestatus`) deja una marca en el chat:
un mensaje con `content_type = 'system'` cuyo `content` es el codigo del estado
(`add_status_marker`). Queda en el historial en su orden y se emite en vivo como `message:new`.

- Se guarda con el id del actor (trazabilidad) pero se emite y se devuelve con identidad de sistema:
  `user_id: "sys:status"`, `username: "System"`, `role: "system"`. Nunca se revela quien cambio el estado
  (ni en `message:new` ni en el historial por socket o REST).
- Repetir el estado actual no cambia nada ni deja marca.
- No cuenta como mensaje del chat: `last_message_at` la ignora y no genera `message:notify`.
- Los cambios automaticos (`pending` a `open` al contestar el staff) no dejan marca: ya los muestra el
  propio mensaje del staff y asi el orden queda siempre claro.
- `add_status_marker` nunca propaga errores.

## 7. Ids de mensaje ordenables

El historial ordena por `(created_at, id)` y `created_at` es de segundos, asi que dos mensajes del mismo
segundo (un mensaje y la marca que le sigue, o dos mensajes seguidos) se ordenaban por un uuid4
aleatorio. `app/core/ids.py::new_message_id` genera UUID v7 (48 bits de milisegundos + aleatorio),
estrictamente creciente dentro del proceso. Lo usan `message:send`, la subida de imagen, el primer
mensaje de un chat de Soporte y las marcas de estado. Los mensajes antiguos conservan su id.

## 8. Tests

Suite completa: 94 pasan.

- `tests/test_support_chats.py`: destinatarios del aviso y subida del staff, `/changestatus` (cambio, sin
  mensaje, chat cerrado propio, estado invalido con lista, fuera de Soporte, literal para no admin),
  `refund` final y cupo liberado, orden por ultimo mensaje, marcas de estado (identidad, historial,
  sin duplicados, ignoradas por `last_message_at`).
- `tests/test_chat_commands.py`: `parse_delay`, resolucion de los diferidos y entrega diferida con
  `asyncio.sleep` simulado (usuario y admin, literal si es invalido).
- `tests/test_direct_upload.py`: aviso al otro participante de una sala directa.
- `tests/test_message_ids.py`: ids UUID v7 validos y estrictamente crecientes.

## 9. Moderacion: `/ban` y `/unban`

Un usuario bloqueado **no puede enviar mensajes en ningun chat** (general, directo ni Soporte). Puede seguir leyendo.
Esa es toda la restriccion.

| Comando | Efecto | Quien |
|---|---|---|
| `/ban <usuario> [dias] <motivo>` | Bloquea. Sin dias es permanente; con dias vence solo (1 a 3650). **El motivo es obligatorio** | admin |
| `/unban <usuario>` | Quita el bloqueo | admin |

- **Sintaxis de `/ban`:** `/ban ana spam repetido` es permanente con motivo "spam repetido". `/ban ana 7 spam repetido` es por 7 dias.
  Si lo que sigue al usuario es un entero, son los dias; todo lo demas es el motivo (`parse_ban_args`). Consecuencias a tener en cuenta:
  - `/ban ana siete` es un bloqueo **permanente** con motivo "siete" (un error de tecleo no se rechaza, queda en el historial y se
    deshace con `/unban`).
  - Un motivo no puede empezar con un numero (`/ban ana 2 cuentas falsas` son 2 dias con motivo "cuentas falsas").
  - Dias fuera de 1 a 3650 (`/ban ana 0 x`, `/ban ana 99999 x`) se rechazan con `INVALID_ARGS`.
- **Motivo obligatorio y limitado:** sin motivo (`/ban ana`, `/ban ana 7`) responde `REASON_REQUIRED`; mas de `MAX_REASON_LENGTH` (200)
  caracteres, `REASON_TOO_LONG` (con `max_length`). El motivo se limpia (espacios y saltos de linea colapsados). `ban_user` tambien
  lo exige, asi que ningun camino bloquea sin motivo. El motivo no se publica en el chat ni se le muestra al bloqueado.
- **Usuario:** nombre de usuario o correo, sin distinguir mayusculas. Los nombres de usuario no llevan espacios.
- **Un admin no puede bloquear a otro admin**, ni a si mismo (`CANNOT_BAN_ADMIN`). Si se puede bloquear a un agente.
- **Ascender a admin levanta el bloqueo.** Un admin no se puede bloquear, y ascender a alguien con el bloqueo puesto lo dejaria sin poder
  escribir ni ejecutar `/unban` sobre si mismo. `PATCH /users/{id}` con `role: "admin"` sobre alguien que no lo era y tiene un bloqueo
  VIGENTE lo desbloquea (`unban_target`): queda en el historial como un `unban` a nombre de quien ascendio, con `source: users_screen` y
  `reason: "promoted_to_admin"` (un codigo, la interfaz lo traduce), y se le avisa en vivo (`user:ban`). Sin bloqueo vigente (libre o ya
  vencido) no deja rastro. Otros cambios de rol (por ejemplo a agente) no levantan nada.
- **Un AGENTE bloqueado no puede hacer absolutamente nada** (un cliente bloqueado solo pierde la escritura y sigue leyendo). Sus
  privilegios de staff quedan suspendidos, y no solo la escritura:
  - **REST:** la guarda comun `get_scoped_project` (`app/core/guards.py`) responde 403 `USER_BANNED` a un agente bloqueado en CUALQUIER
    endpoint (tickets, pedidos, usuarios, historial...), usando el rol del token (`is_banned_agent`). Con el bloqueo vencido o levantado
    recupera el acceso. Excepcion: `GET /auth/me` usa `get_scoped_project_even_if_banned`, porque el cliente verifica la sesion con esa
    llamada y ante un 403 la cerraria en vez de mostrarle que su cuenta esta bloqueada.
  - **Sockets:** `room:join`, `message:load_more` y `direct:open` responden `USER_BANNED` (y `direct:open` tampoco mete a un agente bloqueado
    en una sala nueva si es el destinatario). Al conectar no se le une a la sala `general` (sigue conectado y por su sala personal le llega
    su estado de bloqueo). `ban:state` sigue funcionando para que se entere.
  - **Al bloquearlo** (comando o pantalla Usuarios) se le saca al instante de todas sus salas salvo la personal
    (`evict_from_rooms` en `app/sockets/connections.py`), sin esperar a que se desconecte.
- **Estado actual:** `migrations/005_user_bans.sql` agrega a `users` las columnas `banned`, `banned_until` (NULL con `banned = 1` es
  permanente), `banned_at` y `banned_by`. Un bloqueo vencido se trata como inexistente sin limpiarlo. Volver a banear reemplaza el plazo.
- **Una sola funcion decide:** `active_ban(db, project_id, user_id)` en `app/core/bans.py`. La usan:
  - `message:send` (despues de validar el acceso a la sala, antes de resolver comandos): responde `error { code: "USER_BANNED" }`.
  - `POST /upload/{room}`: 403 `USER_BANNED`.
  - `POST /tickets`: 403 `USER_BANNED` (crear un chat es enviar su primer mensaje).
  - `typing:start`: se ignora (un bloqueado tampoco aparece "escribiendo"); `typing:stop` sigue permitido.
  Si no se puede leer el estado (error de BD) no se bloquea a nadie por error; el envio fallaria igual.
- **Comandos de accion:** como `/changestatus`, no publican mensaje y responden por `command:result` solo a quien los ejecuto:
  `{ command, ok: true, user, until? }` o `{ ok: false, code, user? }` con `USER_NOT_FOUND`, `CANNOT_BAN_ADMIN`, `NOT_BANNED` (solo
  `/unban`), `REASON_REQUIRED`, `REASON_TOO_LONG`, `AMBIGUOUS_USER`, `FORBIDDEN` (el rol releido de la base ya no es admin) e `INVALID_ARGS` (falta
  el usuario, o los dias no son un entero de 1 a `MAX_BAN_DAYS`).
- **`/ban` y `/unban` sin argumento** se resuelven igual (`ChatCommand.argument_optional`) para responder el error de uso en vez de
  publicar un "/ban" a medias en el chat. Un no admin que escriba `/ban x` envia ese texto literal.
- **En vivo:** al bloquear o desbloquear se emite `user:ban { banned, until }` a la sala personal `user:{id}` del afectado, para que su
  cliente bloquee o libere el campo de texto al instante. El cliente tambien puede pedirlo con `ban:state` (al conectar y tras un
  `USER_BANNED`); el servidor responde `user:ban` solo a ese socket (`emit_ban_state` en `app/core/notifications.py`).
- **Desde la pantalla Usuarios (REST, solo admin):**
  - `POST /users/{id}/ban` con `{ "days"?: 1..3650, "reason": "..." }` (sin `days` es permanente; `reason` obligatorio) y
    `DELETE /users/{id}/ban`. Reutilizan `ban_user` y `unban_user`, asi que aplican las mismas reglas: 403 `CANNOT_BAN_ADMIN`, 404
    `USER_NOT_FOUND`, 409 `NOT_BANNED` al desbloquear a quien no esta bloqueado, 400 `VALIDATION_ERROR` con dias fuera de rango,
    400 `REASON_REQUIRED` y 400 `REASON_TOO_LONG`. Emiten `user:ban` igual que el comando.
  - Responden `{ user }`. `GET /users` y los demas endpoints de usuarios incluyen `banned`, `banned_until`, `banned_at`,
    `banned_by_username`, `banned_reason` (el del bloqueo vigente) y `ban_count` (veces que se la ha bloqueado, aunque hoy este libre). **Solo el admin recibe el detalle** (`banned_at`,
    `banned_by_username`, `banned_reason`, `ban_count`): para un agente que lista usuarios o para el propio bloqueado esos campos llegan en
    `null`. `banned` y `banned_until` los ve cualquiera que pueda ver al usuario.
    `banned` ya aplica el vencimiento (`BAN_SELECT_SQL`): un bloqueo vencido sale como libre y sin detalle.
  - `GET /users/{id}/bans`: historial de la persona, del mas reciente al mas antiguo (maximo 200 eventos):
    `{ bans: [{ action, until, username, actor_username, source, created_at, reason }] }`.
- **Historial de bloqueos (`user_bans_log`, `migrations/006_user_bans_log.sql`; la columna `reason` la agrega `007_user_bans_reason.sql`,
  aparte porque la 006 ya estaba aplicada en bases de desarrollo sin ella y `CREATE TABLE IF NOT EXISTS` no agrega columnas):**
  - Tabla de **solo agregar filas**: un evento por cada `/ban` y `/unban` y por cada boton de la pantalla Usuarios (`source`:
    `command` o `users_screen`). Guarda quien (`actor_id` y `actor_username`), cuando, el `until` y el `reason`. Los intentos
    rechazados (admin contra admin, usuario inexistente, sin motivo, dias invalidos, desbloquear a quien no estaba bloqueado) no dejan rastro.
  - **Sin clave foranea a `users`**: si una cuenta se borra o anonimiza algun dia, su historial no se va con ella. Por eso guarda copias
    del correo (en minusculas) y del nombre de usuario del momento. La persona se busca por `user_id` **o** por correo (`ban_history`),
    asi se sigue encontrando aunque un admin edite el correo, o aunque el mismo correo reaparezca como otra cuenta. Cae junto con el
    proyecto (`ON DELETE CASCADE`), como el resto de las tablas.
  - El estado actual sigue en `users` (la ruta de envio de mensajes no consulta el historial). `ban_user` y `unban_user` escriben ambas
    cosas en la misma transaccion.
  - Un bloqueo que vence solo no genera evento: se deduce de `until` al leer.
  - Es distinto del rate limit del login, que es un diccionario en memoria (`app/core/rate_limit.py`) y se pierde al reiniciar.
- **Tests:** `tests/test_support_chats.py` (bloqueo en general, directo y Soporte, imagenes y chats nuevos por REST, plazo con vencimiento,
  reemplazo de plazo, unban, por correo, admin contra admin y contra si mismo, agente, usuario inexistente y usos invalidos sin publicar
  el comando, motivo obligatorio y limite de largo, texto literal para no admin, `ban:state`, endpoints REST y sus permisos, lista de
  usuarios con y sin vencimiento, que un bloqueado no aparezca escribiendo, historial: eventos, intentos rechazados sin rastro,
  sobrevive a cambio de correo y a la desaparicion de la cuenta, aislamiento por proyecto, `ban_count`) y `tests/test_chat_commands.py`
  (`resolve_command`, `parse_ban_args`, `parse_unban_args`). Ademas se verifico contra el esquema real: las siete migraciones corren dos
  veces seguidas sin error, tambien partiendo de una base con la 006 aplicada sin `reason` y la consulta de usuarios con los campos de bloqueo funciona. Tras la revision del reviewer se agregaron pruebas del detalle solo para admin (agente y propio bloqueado), de la ambiguedad
  (incluido el bloqueo por id con nombres parecidos), del fallo cerrado y de que `ban:state` no acuse por un fallo de lectura, del rol
  releido (degradado, desactivado y restituido), del aislamiento por proyecto del aviso al chat general, de las migraciones sobre una
  base existente (`tests/test_migrations.py`) y del flujo de `deploy.sh` (`tests/test_deploy_script.py`). Para el agente bloqueado y el ascenso a admin: `tests/test_banned_agent.py` (la guarda REAL de REST con un agente bloqueado, libre, con el
  bloqueo vencido, cliente bloqueado y admin; `/auth/me` sin bloquear; sockets; conexion sin la sala general; expulsion de salas) y, en
  `tests/test_support_chats.py`, el ascenso a admin con y sin bloqueo vigente y la expulsion al bloquear a un agente. Suite completa: 165 pasan.
- **Resolver a la persona (`resolve_user`):** nombre de usuario o correo, sin distinguir mayusculas. La unicidad de `users` si distingue
  mayusculas ("Ana" y "ana" pueden coexistir) y un nombre puede coincidir con el correo de otro. Con mas de una coincidencia solo se acepta
  la que sea IGUAL a lo escrito (con sus mayusculas); si no, `AMBIGUOUS_USER` y no se bloquea a nadie. Los endpoints REST ya conocen el
  id: bloquean a esa cuenta exacta (`ban_target`, `unban_target`) sin pasar por el nombre.
- **Falla cerrado:** si `active_ban` no puede leer el estado (por ejemplo la base esta bloqueada un instante) reintenta una vez y luego
  responde "bloqueado": un envio que no se puede verificar no pasa. Lo que solo informa (`ban:state`, el chequeo de `/unban`) pasa
  `fail_closed=False` y no acusa a nadie por un fallo de lectura.
- **Rol releido al moderar:** el rol de un socket se fija al conectar. `/ban` y `/unban` vuelven a leerlo de la base
  (`is_active_admin`): un admin degradado o desactivado despues de conectarse recibe `FORBIDDEN` al instante, no al reconectar.
- **`deploy.sh`:** si `pip install --upgrade` falla, si el upgrade introduce conflictos de dependencias NUEVOS (se compara `pip check` con
  el de antes, asi uno que ya existia no bloquea todos los despliegues) o si la app deja de importar, revierte los paquetes **y el
  repositorio** al commit anterior y no reinicia el servicio. Revertir el repositorio es necesario: el `git pull` ya ocurrio y, sin eso,
  el siguiente despliegue vera "nada que actualizar" y el codigo nuevo no arrancaria nunca. El rollback reinstala las versiones previas;
  los paquetes recien agregados quedan instalados (inofensivo). Probado con un entorno simulado (`tests/test_deploy_script.py`).
- **Despliegue:** las migraciones corren solas al arrancar el servicio (`run_migrations`).

## 10. Deuda detectada (no resuelta aqui)

- Los avisos y entregas diferidas viven en memoria: no sobreviven a un reinicio del servidor.
- El staff no recibe `message:notify` de los chats de clientes (los ve en el tablero de Tickets).
- Moderacion: el historial no se purga nunca (solo cae con el proyecto) ni se puede borrar un evento. Si hiciera falta una retencion
  con limite de tiempo, habria que agregarla (hoy guarda correos mas alla de la vida de la cuenta).
- Moderacion: el motivo es solo para el admin; al bloqueado no se le muestra.
- Moderacion: el rol de la guarda de REST es el del token (como en el resto del backend): un agente degradado a cliente conserva su
  token de agente hasta que expire o se renueve.
- Pendiente de b10: `app/core/cleanup.py` busca adjuntos en `uploads/chat/<sala>` pero se guardan en
  `uploads/<proyecto>/chat/<sala>`.
