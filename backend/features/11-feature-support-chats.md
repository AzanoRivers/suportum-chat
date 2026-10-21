# 11 - Chats de Soporte (rediseno del chat directo) - Backend

> **Feature ID:** b11
> **Contraparte:** `frontend/features/11-feature-support-chats.md` (f11)
> **Dependencias:** b01 (Chat Core), b02 (Tickets), b10 (Experiencia de chat)
> **Estado:** implementado (2026-10-20). Pendiente de Reviewer y de prueba manual completa.
> **Origen:** rediseno pedido por el usuario. Cada usuario (cualquier rol) puede abrir hasta 3
> chats de Soporte con un asunto. Solo el dueno ve su chat, pero cualquier agent/admin puede
> entrar a responder. La gestion de esos chats por el staff queda para un panel posterior.

## 1. Decision de arquitectura

Se reutiliza el modulo de **tickets** en lugar de crear un sistema paralelo: un chat de Soporte
es un ticket con su sala `ticket:{id}`.

- La ficha (asunto, estado, dueno, fechas) vive en `tickets`.
- Los mensajes e imagenes viven en `messages` / `attachments` como cualquier sala (paginacion,
  imagen con texto, comandos de b10 ya funcionan).
- Acceso: el dueno (`client_id`) o cualquier agent/admin (`sockets/rooms.py`, sin cambios).

## 2. Estados

| Estado | Como se asigna |
|---|---|
| `pending` | Automatico al crear: soporte aun no contesta |
| `open` | Automatico cuando contesta un agent/admin |
| `processing`, `priority`, `error`, `refund`, `resolved`, `closed` | Los marca el staff |

- `pending` no se puede fijar a mano (solo nace asi).
- **Activo** = cualquier estado salvo `resolved` / `closed` (`ACTIVE_STATUSES`, `FINAL_STATUSES`).
- El estado `priority` reemplaza al campo `priority`. La columna `tickets.priority` queda en la
  tabla (SQLite no la elimina con facilidad) pero la API ya no la expone ni la acepta.
- El staff puede mover cualquier chat a cualquier estado asignable, incluido reabrir.
- El dueno **nunca** cambia estados (`PATCH` responde 403): no puede reabrir un chat cerrado.

## 3. Migracion `004_support_chats.sql`

- Agrega `tickets.staff_replied_at` (fecha de la primera respuesta del staff, util tambien para
  medir tiempo de primera respuesta) e indice `idx_tickets_client`.
- Backfill de datos: `staff_replied_at` desde `messages`; `in_progress` pasa a `processing`;
  `open` sin respuesta del staff pasa a `pending`.
- **El `ALTER` va primero a proposito**: `run_migrations()` ejecuta todos los `.sql` en cada
  arranque y trata "duplicate column name" como ya aplicado, saltando el resto del script. Asi el
  backfill corre una sola vez (verificado ejecutandolo dos veces).

## 4. Endpoints (`app/api/v1/tickets.py`)

| Metodo | Ruta | Cambio |
|---|---|---|
| `POST` | `/tickets` | **Multipart**: `title` (1-100), `first_message` (opcional, max 4000) y `file` (imagen, opcional); hace falta texto o imagen. El primer mensaje puede ser texto, imagen, o imagen con texto (`text` / `image` / `text+image`). Crea ticket `pending` y su primer mensaje (y adjunto) en un solo commit: nunca queda un chat vacio ni una imagen huerfana (si falla la base se borra el archivo). `409 SUPPORT_LIMIT_REACHED` si ya tiene 3 activos; errores de imagen como en el upload (`413`, `415`, `422`). |
| `GET` | `/tickets` | `?mine=true` devuelve solo los creados por el usuario (app Soporte). Sin el, admin ve todos, agent los suyos y sin asignar, client los propios. Respuesta incluye `limits: { active, max_active }`. Orden por actividad reciente. |
| `GET` | `/tickets/{id}` | Misma regla de acceso que la sala; `404` (no 403) si no corresponde (IDOR). |
| `PATCH` | `/tickets/{id}` | Solo staff: `status` (cualquiera menos `pending`) y/o `agent_id`. Cliente: 403. |
| `DELETE` | `/tickets/{id}` | Sin cambios (solo admin). |

El ticket expuesto: `id, project_id, title, status, client_id, client_name, agent_id,
agent_name, created_at, updated_at, staff_replied_at`. (Antes el front esperaba
`client_username`/`agent_username`; ahora ambos lados usan `client_name`/`agent_name`.)

El limite sale de `settings.SUPPORT_MAX_ACTIVE_CHATS` (por defecto `3`).

La logica de imagen (leer, validar, comprimir a WebP, guardar, insertar mensaje y adjunto) vive en
`app/core/chat_images.py` y la comparten `POST /upload/{room_id}` y `POST /tickets`.

## 5. Reglas de mensajes (`app/core/tickets.py`)

- `register_room_message` (se llama tras guardar un mensaje, por socket o por upload): actualiza
  `updated_at`; si escribe el staff (agent/admin distinto del dueno, o un mensaje simulado como
  admin con `/testadmin`) registra `staff_replied_at` y pasa `pending` a `open`. Un estado fijado
  a mano nunca se pisa. El dueno, aunque sea admin, no abre su propio chat.
- `is_room_closed_for_sender`: si el chat esta `resolved`/`closed`, el **dueno** no puede escribir:
  socket responde error `TICKET_CLOSED`, upload `403 TICKET_CLOSED`. El staff si puede.

## 6. Tiempo real

- Al conectar, el socket entra a la sala personal `user:{user_id}`.
- `emit_ticket_updated` emite `ticket:updated { ticket }` a `ticket:{id}`, `user:{client_id}` y
  `orders:board` (al crear, cambiar estado o recibir actividad). El dueno ve su badge cambiar en
  vivo aunque este en la lista y no dentro del chat.

## 7. Retencion

Los chats de Soporte (salas `ticket:*`) quedan **exentos** de la purga por
`MESSAGE_RETENTION_DAYS` (`app/core/cleanup.py`), tanto mensajes como adjuntos. Decision del
usuario.

## 8. Tests (`tests/test_support_chats.py`, 24)

Creacion (pending + primer mensaje, o solo imagen, o imagen con texto; imagen invalida no crea nada ni deja archivo), asunto max 100 y vacios, limite de 3 y liberacion al
resolver, limite por usuario, `limits` en el listado, dueno sin permiso de estado, estados del
staff y `pending` no asignable, notificacion a la sala del dueno, visibilidad e IDOR,
`pending` a `open` solo con respuesta del staff (incluye `/testadmin`, admin dueno y estado
manual), bloqueo del dueno en chat finalizado (socket y subida de imagen, el staff si puede), imagen del
staff que abre el chat y exencion de la purga. Verificado que el test de la subida falla si se quita
la comprobacion del endpoint.

## 9. Pendiente

- Panel especializado de gestion para el staff (el usuario lo definira despues). Mientras tanto
  la app **Tickets** de agentes/admins permite ver todos los chats, responder y marcar estados.
- `ticket:updated` a `orders:board` es heredado; revisar si sigue haciendo falta.

## Ampliaciones posteriores

`last_message_at`, `refund` como estado final y la marca de cambio de estado: ver b12
(`backend/features/12-feature-chat-alerts-and-status.md`).
