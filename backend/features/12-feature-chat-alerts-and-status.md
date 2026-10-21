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

## 2. Aviso `message:notify`

`message:new` solo llega a quien esta unido a la sala. Con el widget minimizado el destinatario no
lo esta, asi que `app/core/notifications.py` emite ademas `message:notify { room_id }` a su sala
personal `user:{id}` (el socket se une a ella al conectar). El payload no lleva contenido.

- `direct:a:b`: el otro participante.
- `ticket:{id}`: el dueno, solo si escribe otra persona (staff). Nunca el remitente.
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

## 9. Deuda detectada (no resuelta aqui)

- Los avisos y entregas diferidas viven en memoria: no sobreviven a un reinicio del servidor.
- El staff no recibe `message:notify` de los chats de clientes (los ve en el tablero de Tickets).
- Pendiente de b10: `app/core/cleanup.py` busca adjuntos en `uploads/chat/<sala>` pero se guardan en
  `uploads/<proyecto>/chat/<sala>`.
