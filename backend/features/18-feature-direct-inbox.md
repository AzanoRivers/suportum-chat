# 18 - Buzon de chats directos - Backend

> **Feature ID:** b18
> **Contraparte:** `frontend/features/18-feature-direct-inbox.md` (f18, fase 2)
> **Dependencias:** b01 (chat core), b11, b12, b15 (maquinas de estados)
> **Estado:** implementado (fase 1, 2026-11-24). Pendiente de revision y de la fase 2 (frontend).
> **Origen:** investigacion de chats directos (2026-11-24) y decisiones cerradas del usuario.

## 1. Problema que corrige

Antes un directo era solo el texto `direct:<a>:<b>` en `messages.room_id`, sin tabla de conversaciones:

- `validate_room_access` dejaba entrar a CUALQUIER agent o admin a CUALQUIER directo del proyecto.
- Un client podia escribir a un id arbitrario (la sala "existia" por escribir en ella).
- `direct:open` (socket) era codigo muerto: no validaba nada y nadie lo usaba.
- No habia conversaciones ni lecturas: los no leidos solo vivian en memoria del cliente.
- `message:notify` no excluia cuentas inactivas ni bloqueadas.
- Los directos se purgaban a los 60 dias, aunque estuvieran activos.
- Un usuario desactivado con el socket abierto seguia pudiendo escribir.

## 2. Decisiones (cerradas por el usuario)

1. Inician chats admin y agent, con cualquiera (client, agent, admin). El client NUNCA inicia, pero ve el Buzon y responde.
2. Borrar = ocultar solo para quien borra. Si el otro escribe (o el staff lo abre de nuevo) el MISMO chat reaparece. Mientras un
   client lo tiene oculto no puede enviar.
3. Visibilidad: solo los dos participantes (tampoco un admin ajeno). Lo impone el backend en REST, socket, historial y subida.
4. Cerrar (solo admin y agent participantes): solo lectura para todos, se puede reabrir (REST y comando).
5. Un solo chat directo por pareja.
6. Retencion: a los 60 dias (`MESSAGE_RETENTION_DAYS`) se purgan SOLO los chats CERRADOS (mensajes, adjuntos y fila). Los abiertos no.
7. Comandos en directos: `/close`, `/reopen` (admin y agent), `/ban`, `/unban` (admin, sobre el otro participante); se mantienen
   `/test`, `/testadmin`, `/testnotify`, `/testnotifyadmin` (admin); `/changestatus` y `/assign` siguen rechazados.
8. Nueva app "Buzon" (id `inbox`) visible para client, agent y admin; `users` solo admin (politica compartida con el frontend).

Defaults que tomo el implementador (el usuario puede vetarlos): no leidos persistidos en DB; no se abre chat con un usuario inactivo,
bloqueado ni con uno mismo; adjuntos, imagenes, borrado de mensajes por admin (solo participante) y todo lo de General y Soporte
se mantiene; `direct:open` se elimina; evento en vivo `direct:updated`; sin escalar a ticket.

## 3. Modelo de datos (`migrations/008_direct_chats.sql`)

El runner (`app/database.py`) ejecuta todos los scripts en cada arranque: la migracion es idempotente (`IF NOT EXISTS`,
`INSERT OR IGNORE` contra las UNIQUE).

`direct_chats`

| Columna | Detalle |
|---|---|
| `id` | TEXT PK, uuid v4 |
| `project_id` | FK a `projects` (cascade) |
| `user_a`, `user_b` | participantes, `user_a < user_b` por orden de texto (CHECK) |
| `room_id` | `direct:<user_a>:<user_b>`: se conserva para no perder el historial |
| `opened_by` | quien la abrio (para el backfill: primer remitente staff y participante; si no hay, el primer remitente) |
| `status` | `open` (defecto) o `closed` (CHECK) |
| `closed_by`, `closed_at` | quien y cuando cerro (NULL si esta abierta) |
| `created_at` | ISO UTC |
| `last_message_at`, `last_message_sender_id` | ultimo mensaje que no es de sistema |
| `last_message_preview` | texto truncado a 80 caracteres y con los espacios colapsados. NULL si el ultimo mensaje es solo una imagen |
| `last_message_type` | `text`, `image` o `text+image`: la interfaz rotula con esto cuando no hay vista previa. **Columna agregada por el implementador** (la spec original no la nombraba, pero el rotulo "por content_type" la necesita) |

`UNIQUE(project_id, room_id)` y `UNIQUE(project_id, user_a, user_b)`.

`direct_chat_members` (PK `chat_id, user_id`, `chat_id` FK con `ON DELETE CASCADE`): `hidden_at` (NULL = visible), `last_read_at`,
`unread_count` (defecto 0).

Indices: `idx_direct_members_user (user_id, chat_id)` (listar el Buzon), `idx_direct_chats_project`, `idx_direct_chats_purge`.

**Backfill**: una fila por cada sala `direct:%` con mensajes cuyo par existe como usuarios del proyecto. Se ignoran las salas con ids
fuera de orden (no canonicas), de cuentas inexistentes o de forma rara. `status` open, miembros sin ocultar y con 0 no leidos. Los
mensajes no se tocan. Re-correrlo no duplica ni pisa el estado personal (oculto, no leidos).

## 4. Maquina (`app/core/machines/direct_machine.py`)

Pura, sobre el motor de `engine.py`. Estados `new` (no existe), `open`, `closed`. Contrato JSON compartido con el frontend:
`frontend/packages/suportum-chat/src/lib/machines/directMachine.contract.json`, generado con
`python -m app.core.machines.export_contract` (el mismo comando escribe tambien el del ticket) y verificado por
`tests/test_direct_machine.py` y `tests/test_machine_contract.py`.

| Evento | Origen | Orden de guardas (el primer fallo gana) | Destino |
|---|---|---|---|
| `open` | new | `is_staff` FORBIDDEN, `target_exists` USER_NOT_FOUND, `same_project` USER_NOT_FOUND, `not_self` CANNOT_CHAT_SELF, `target_active` TARGET_INACTIVE, `target_not_banned` TARGET_BANNED | open |
| `open` | open, closed | las mismas (idempotente: devuelve la existente) | igual |
| `send` | open | `is_member` NOT_A_MEMBER, `sender_active` USER_INACTIVE, `sender_not_banned` USER_BANNED, `not_hidden` DIRECT_HIDDEN, `other_active` TARGET_INACTIVE | igual |
| `send` | closed | las 4 primeras y luego `chat_is_closed` DIRECT_CLOSED | (rechazado) |
| `close` | open | `is_member` NOT_A_MEMBER, `is_staff` FORBIDDEN | closed |
| `close` | closed | las dos y luego DIRECT_CLOSED | (rechazado) |
| `reopen` | closed | `is_member`, `is_staff` | open |
| `reopen` | open | las dos y luego DIRECT_NOT_CLOSED | (rechazado) |
| `delete` | open, closed | `is_member` NOT_A_MEMBER | igual |
| `read` | open, closed | `is_member` NOT_A_MEMBER, `not_hidden` DIRECT_HIDDEN | igual |
| cualquiera menos `open` | new | `chat_exists` NOT_FOUND | |

Funciones con los nombres del contrato de politica (devuelven `Allowed(destino)` o `Denied(codigo)`): `can_open(viewer_role,
target_exists, same_project, is_self, target_active, target_banned, existing_status=None)`, `can_send(chat_status, sender_is_member,
sender_hidden, sender_active, sender_banned, other_active)`, `can_close(role, is_member, chat_status)`, `can_reopen(...)`,
`can_delete(is_member, chat_status)`, `can_read(is_member, hidden, chat_status)`.

**Politica de acceso por rol** (`apps_for_role(role)`, publicada en `meta.apps` del contrato; ids de las apps del launcher):

| Rol | Apps (en orden) |
|---|---|
| client | `chat`, `support`, `orders`, `inbox`, `profile` |
| agent | `chat`, `support`, `tickets`, `orders`, `inbox`, `profile` |
| admin | `chat`, `support`, `tickets`, `orders`, `users`, `inbox`, `settings` |

`users` solo lo ve el admin (`meta.admin_only_apps`). Un rol desconocido no ve ninguna.

Hechos: `app/core/machines/facts.py::load_direct_context(db, project_id, room_id, actor_id, role)` carga la conversacion, la fila de
miembro del actor, el estado de las dos cuentas y el bloqueo del actor. El rol que usa es el vigente en la base (un agente degradado no
conserva el poder). Si la lectura falla, la conversacion se trata como inexistente (falla cerrado).

## 5. Servicio (`app/core/direct_chats.py`)

`open_chat`, `list_chats`, `chat_summary`, `change_status` (cerrar y reabrir), `hide_chat`, `mark_read`, `register_direct_message`,
`refresh_last_message`, `direct_recipients`, `search_users`, `get_member_chat`, `get_member_chat_by_id`, `emit_direct_updated`.
Todo filtra por `project_id`. Los emits no lanzan.

- Abrir: idempotente. Si existe y quien abre la tenia oculta, reaparece para el. Si no existe se crea con sus dos miembros.
- Mensaje (`register_direct_message`, desde `message:send` y `POST /upload`): actualiza `last_message_*`, suma 1 al no leido del OTRO
  participante y des-oculta la conversacion para ambos. Las marcas de sistema (cerrar y reabrir) no cuentan. Con un mensaje simulado
  (`/test`) el autor figura como `sim:user` o `sim:admin`; con `/testnotify` los dos participantes suman.
- Cerrar y reabrir: dejan una marca de sistema (`content_type: system`, `content` = `direct_closed` o `direct_reopened`) en el
  historial y emiten `direct:updated`.
- Borrar para mi: `hidden_at`, no leidos en 0, saca su socket de la sala y emite `direct:removed` a su sala personal.
- Los no leidos NO se recalculan segun quien tenga la sala abierta: siempre suman, y el cliente los pone en 0 con `POST /read` o al
  hacer `room:join`.

## 6. REST (`app/api/v1/direct_chats.py`, prefijo `/api/v1/direct-chats`)

Todo con JWT, `project_id` del token y rate limit por usuario (`check_rate_limit`): lista 60/60 s, abrir 20/60 s, buscar 30/10 s,
close/reopen/delete/read 60/60 s. `429 RATE_LIMITED`. Errores: `{ "error": { "code": "..." } }`, sin `message`.

**Forma de un chat (`DirectChat`)**, siempre vista por quien consulta:

```json
{
  "id": "uuid",
  "room_id": "direct:<min>:<max>",
  "status": "open | closed",
  "opened_by": "user id",
  "created_at": "2026-11-24T10:00:00Z",
  "closed_by": "user id | null",
  "closed_at": "ISO | null",
  "last_message_at": "ISO | null",
  "last_message_sender_id": "user id | sim:user | sim:admin | null",
  "last_message_preview": "texto de hasta 80 caracteres | null (solo imagen)",
  "last_message_type": "text | image | text+image | null",
  "unread_count": 0,
  "other": { "id": "uuid", "username": "ana", "role": "client", "is_active": true, "banned": false }
}
```

| Endpoint | Quien | Respuesta | Errores |
|---|---|---|---|
| `GET /direct-chats` | cualquiera | `200 { "chats": DirectChat[] }`: sin las ocultas, de la mas reciente (`last_message_at`, o `created_at` si no hay mensajes) a la mas vieja. Sin paginar | 429 |
| `POST /direct-chats` body `{ "target_user_id" }` | admin, agent | `201 { "chat" }` si crea, `200 { "chat" }` si existia (cerrada tambien; reaparece para quien abre) | 403 FORBIDDEN (client), 404 USER_NOT_FOUND (no existe o es de otro proyecto), 400 CANNOT_CHAT_SELF, 409 TARGET_INACTIVE, 409 TARGET_BANNED, 400 VALIDATION_ERROR (id no cumple `^[A-Za-z0-9_\-]{1,64}$`), 429 |
| `GET /direct-chats/search-users?q=` | admin, agent | `200 { "users": [{ "id", "username", "role", "banned" }] }`: maximo 10, mismo proyecto, activos, sin el propio usuario, orden alfabetico, `LIKE` normalizado (minusculas, sin acentos) con `%`, `_` y `\` escapados | 403 FORBIDDEN, 400 VALIDATION_ERROR (`q` ausente, vacio, solo espacios o de mas de 40 caracteres), 429 |
| `POST /direct-chats/{id}/close` | admin, agent participante | `200 { "chat" }` | 404 NOT_FOUND (no participa, id inexistente, mal formado o de otro proyecto), 403 FORBIDDEN (client), 409 DIRECT_CLOSED, 429 |
| `POST /direct-chats/{id}/reopen` | admin, agent participante | `200 { "chat" }` | igual, con 409 DIRECT_NOT_CLOSED |
| `DELETE /direct-chats/{id}` | participante | `204` sin cuerpo, idempotente | 404 NOT_FOUND, 429 |
| `POST /direct-chats/{id}/read` | participante | `200 { "chat" }` con `unread_count: 0` | 404 NOT_FOUND, 409 DIRECT_HIDDEN (la oculto), 429 |

IDOR: quien no es participante recibe 404 `NOT_FOUND`, igual que si no existiera. Un admin o agente ajeno tampoco la ve.

Otros endpoints con la regla nueva: `GET /messages/{room_id}` y `POST /upload/{room_id}` usan `validate_room_access` (403
`FORBIDDEN_ROOM`, o 403 `DIRECT_HIDDEN` si el participante la oculto). La subida ademas aplica el evento `send` de la maquina: 403
`DIRECT_CLOSED`, `DIRECT_HIDDEN`, `USER_INACTIVE`, `TARGET_INACTIVE`, `USER_BANNED`. Una imagen sola deja `last_message_preview: null`
y `last_message_type: "image"`.

**Correccion colateral**: `http_exception_handler` (`app/core/errors.py`) ahora desenvuelve `detail = {"error": {"code": X}}` (la
forma que usa la subida de imagenes). Antes, en produccion, esos codigos (`TICKET_CLOSED`, `USER_BANNED`...) llegaban al cliente
como `FORBIDDEN` o `INTERNAL_ERROR` genericos, porque el manejador solo entendia `detail` de tipo texto.

## 7. Socket

- `room:join` a `direct:*`: exige participante y no oculta (`FORBIDDEN_ROOM`, o `DIRECT_HIDDEN` si la oculto). Despues del historial marca
  leido y emite `direct:updated` a `user:<id>` del propio usuario. Lo mismo valida `message:load_more` y `typing:start` (en
  directos solo participantes; un typing de un ajeno se ignora en silencio).
- `message:send`: valida con el evento `send` ANTES de guardar. Error por `error { code }`: `FORBIDDEN_ROOM`, `DIRECT_HIDDEN`,
  `USER_INACTIVE`, `USER_BANNED`, `DIRECT_CLOSED`, `TARGET_INACTIVE`. Los comandos de accion (`/close`...) no pasan por `send`.
  Al guardar: ultimo mensaje, no leido del otro, reaparicion para ambos, `message:new` a la sala, `direct:updated` a
  `user:<a>` y `user:<b>` y `message:notify` solo al otro, si esta activo y no bloqueado.
- Entregas diferidas (`/testnotify`): si al cumplirse el plazo el chat se cerro, se oculto o el otro se desactivo, no se entregan.
- `message:delete` (admin): en un directo solo si es participante; recalcula `last_message_*` y emite `direct:updated`.
- `direct:open` y `room:opened` ya no existen.

Eventos nuevos hacia el cliente, ambos a la sala personal `user:<id>` (nunca a la sala del chat):

```
direct:updated  { "chat": DirectChat }          el resumen tal como lo ve ESE usuario. No se envia a quien la tiene oculta
direct:removed  { "id": "uuid", "room_id": "direct:a:b" }   a quien la borro para si (sus otras pestanas la quitan)
```

`direct:updated` se emite por: mensaje nuevo (texto o imagen), cierre, reapertura, lectura (a las pestanas del propio usuario),
reaparicion y borrado de un mensaje.

## 8. Comandos (`chat_commands.py`, `command_machine.py`)

`ChatCommand` gana `staff_only` (admin y agent; un client que lo escribe lo envia como texto) y `room_kind="direct"`.

| Comando | Quien | Pasos de validacion, en orden | Resultado |
|---|---|---|---|
| `/close` | admin, agent | `require_direct_room` NOT_A_DIRECT_CHAT, `require_no_argument` INVALID_ARGS, `direct_allows_close` (maquina: NOT_A_MEMBER, FORBIDDEN, DIRECT_CLOSED) | cierra, marca `direct_closed`, `direct:updated` |
| `/reopen` | admin, agent | `require_direct_room`, `require_no_argument`, `direct_allows_reopen` (DIRECT_NOT_CLOSED) | reabre, marca `direct_reopened`, `direct:updated` |
| `/ban`, `/unban` | admin | los de siempre, y `require_direct_target` justo despues de `resolve_target_user`: dentro de un directo el `<usuario>` debe ser el OTRO participante (`TARGET_NOT_PARTICIPANT`); un admin sigue sin poder ser bloqueado (`CANNOT_BAN_ADMIN`) | igual que antes |

`command:result` responde `{ command, ok: true }` o `{ command, ok: false, code }` (con `user` en los de `/ban` y `/unban`). `/test*` se
mantienen para admin (y pasan por `send`: un chat cerrado los rechaza). `/changestatus` y `/assign` siguen con `NOT_A_SUPPORT_CHAT`.

## 9. Notificaciones

`message:notify` en un directo lo recibe el otro miembro de la conversacion (tabla `direct_chats`), solo si su cuenta esta activa y
no tiene un bloqueo vigente. Una sala `direct:*` sin conversacion no notifica a nadie.

## 10. Retencion (`app/core/cleanup.py`)

- `ticket:*`: exentos siempre.
- Directos: se purgan SOLO los chats `closed` cuyo `COALESCE(closed_at, last_message_at, created_at)` es mas viejo que
  `MESSAGE_RETENTION_DAYS`: se borran sus mensajes, los archivos de sus adjuntos en disco y la fila (los miembros caen por cascada).
  Los abiertos no se purgan nunca. Los mensajes de una sala `direct:*` SIN conversacion (huerfanos) siguen la regla general por edad.
- General y demas salas: por edad, como antes.
- **Correccion colateral**: los archivos se buscaban en `UPLOAD_DIR/chat/<sala>` pero la subida los guarda en
  `UPLOAD_DIR/<proyecto>/chat/<sala>/<anio>/<mes>/`, asi que la purga dejaba los archivos huerfanos en disco. Ahora se borran por la
  `url` del adjunto (`/uploads/<ruta>`), comprobando que quede dentro de `UPLOAD_DIR`.

## 11. Codigos de error nuevos

| Codigo | HTTP | Donde |
|---|---|---|
| `DIRECT_CLOSED` | 409 (403 en subida) | enviar o cerrar en un chat cerrado |
| `DIRECT_NOT_CLOSED` | 409 | reabrir uno que no esta cerrado |
| `DIRECT_HIDDEN` | 409 en `/read` (403 en join, historial y subida) | la oculto el propio usuario |
| `TARGET_INACTIVE` | 409 | el otro participante esta desactivado |
| `CANNOT_CHAT_SELF` | 400 | abrir con uno mismo |
| `NOT_A_MEMBER` | solo en la maquina (REST lo traduce a 404 `NOT_FOUND`) | no participa |
| `NOT_A_DIRECT_CHAT` | resultado de comando | `/close` y `/reopen` fuera de un directo. Son comandos reservados de staff: escribirlos en General o Soporte responde `command:result` con este codigo y el mensaje NO se envia (antes se enviaba como texto literal) |
| `TARGET_NOT_PARTICIPANT` | resultado de comando | `/ban` y `/unban` sobre quien no es el otro participante |

Reutilizados: `FORBIDDEN`, `FORBIDDEN_ROOM`, `NOT_FOUND`, `USER_NOT_FOUND`, `USER_BANNED`, `USER_INACTIVE`, `TARGET_BANNED`,
`VALIDATION_ERROR`, `RATE_LIMITED`, `CANNOT_BAN_ADMIN`, `NOT_BANNED`, `REASON_REQUIRED`, `INVALID_ARGS`, `NOT_A_SUPPORT_CHAT`.

### Deuda menor de la migracion 008

Detectada en la revision completa. La 008 ya esta aplicada en la base local (y en las de produccion), por eso NO se edito:

- Indice redundante `idx_direct_chats_project (project_id, user_a, user_b)`: duplica el indice automatico de
  `UNIQUE (project_id, user_a, user_b)`. Resuelto con `migrations/010_drop_redundant_direct_index.sql` (`DROP INDEX IF EXISTS`,
  idempotente, con test). Como `run_migrations` corre todos los scripts en cada arranque, la 008 lo vuelve a crear y la 010 lo quita
  justo despues: el estado final es sin el indice.
- Preview del backfill: usa `substr(content, 1, 80)` sin colapsar espacios, mientras `preview_of` (`app/core/direct_chats.py`) si los
  colapsa. Solo afecta a las filas previas a la feature (un preview con espacios o saltos de linea repetidos en el primer mensaje
  recuperado). No se corrige: la fila se actualiza sola con el siguiente mensaje del chat. Queda como deuda menor aceptada.

**Rol vigente en REST**: todos los endpoints de `/direct-chats` usan el rol vigente de `users` (`facts.current_role`, la misma fuente que
`load_direct_context`) y no el del token. El rol vigente manda en ambos sentidos: un agente degradado con token viejo recibe 403 al buscar
y abrir, y un cliente promovido puede hacerlo sin volver a iniciar sesion. Un usuario desactivado lo rechaza `get_scoped_project` (403).

## 12. Pruebas

`tests/test_direct_machine.py` (matriz completa contra un oraculo independiente, politica de apps, contrato), `test_direct_inbox.py`
(REST, IDOR, busqueda, acceso a salas, subida, notificaciones, migracion y backfill, purga), `test_direct_socket.py` (join, envio,
reaparicion, no leidos, typing, borrado de mensajes, `direct:open` eliminado, entregas diferidas), `test_direct_commands.py`
(`/close`, `/reopen`, `/ban`, `/unban`, los que se mantienen). Ayudas: `tests/direct_helpers.py` y `tests/direct_world.py` (base en
memoria con las migraciones reales).

Pruebas existentes actualizadas: `test_banned_agent.py` (el test de `direct:open` pasa a comprobar que el evento no existe),
`test_socket_token_expiry.py` (sin `on_direct_open`), `test_direct_upload.py` y `test_support_chats.py` y `test_chat_commands.py`
(los fixtures siembran la conversacion directa, que ahora es obligatoria), `test_command_machine.py` (el catalogo gana `staff_only`
y los hechos de `/ban` se prueban fuera de un directo), `test_machine_contract.py` (escribe tambien el contrato de directos).

## 13. Fuera de alcance

Escalar un directo a ticket, grupos de mas de dos personas, recalcular los no leidos segun la sala abierta, y la interfaz (fase 2).
