# 10 - Experiencia de Chat: imagen con texto, historial paginado y comandos - Backend

> **Feature ID:** b10
> **Contraparte:** `frontend/features/10-feature-chat-experience.md` (f10)
> **Dependencias:** b00 (Foundation), b01 (Chat Core), b05 (Upload Images)
> **Estado:** implementado (2026-10-20). Pendiente de Reviewer y de prueba manual completa.
> **Origen:** sesion de mejoras y debugging del 2026-10-20. Agrupa varios cambios chicos
> que salieron de usar el widget: imagenes que no se veian, historial sin limite
> navegable, comandos de prueba para admins y fallos en salas directas.

## 1. Resumen de cambios

| # | Cambio | Archivos principales |
|---|---|---|
| 1 | Imagen con texto en el mismo mensaje | `app/api/v1/upload.py` |
| 2 | El mensaje de imagen emitido por upload usaba otros nombres de campo | `app/api/v1/upload.py` |
| 3 | El historial no traia adjuntos | `app/sockets/events.py` (`_fetch_history`) |
| 4 | Historial paginado hacia atras | `app/sockets/events.py` |
| 5 | Comandos de chat `/test` y `/testadmin` (solo admin) | `app/core/chat_commands.py`, `app/sockets/events.py`, migracion `003` |
| 6 | `.webp` servido como `text/plain` en Python 3.9 | `app/core/startup.py` |
| 7 | Subida de imagen a salas `direct:a:b` fallaba en Windows | `app/core/upload.py`, `app/api/v1/upload.py` |
| 8 | Deprecacion de pydantic en `Settings` | `app/config.py` |

## 2. Imagen con texto (`POST /api/v1/upload/{room_id}`)

- Nuevo campo de formulario opcional `content` (texto que acompana a la imagen).
- Mismo limite que `message:send`: 4000 caracteres, si no `400 MESSAGE_TOO_LONG`.
- Se guarda en `messages.content` con `content_type = 'text+image'` (o `'image'` si no hay texto).
- El `message:new` emitido incluye `content` y `content_type`.

## 3. Contrato unico de `message:new` y del historial

El frontend espera siempre `user_id`, `username`, `role`. El upload emitia
`sender_id` / `sender_username` y sin `role`, de ahi que la imagen propia pareciera de otra
persona (`isOwn` falso, avatar `?`). Ahora ambos caminos emiten el mismo contrato:

```json
{ "id", "room_id", "user_id", "username", "role", "content", "content_type", "created_at",
  "attachment": { "url", "width", "height", "size_bytes" } }
```

`attachment` solo aparece si el mensaje tiene imagen. `_fetch_history` hace
`LEFT JOIN attachments` para incluirlo (antes las imagenes desaparecian al recargar).

## 4. Historial paginado

- `room:join` responde `message:history` con la ultima pagina y `has_more`.
- Nuevo evento cliente a servidor: `message:load_more { room_id, before_id }`.
  Responde `message:history_more { room_id, messages[], has_more }` solo al emisor.
- `before_id` es el id del mensaje mas viejo que el cliente ya tiene.
- Pagina de `HISTORY_PAGE_SIZE = 50`. El servidor trae `limit + 1` para calcular `has_more`.
- **Cursor por `(created_at, id)`**: `created_at` tiene resolucion de segundos, el `id` desempata.
  Un `before_id` inexistente o de otra sala devuelve `([], false)` sin error.
- Mismo control de acceso que `room:join` (`validate_room_access`) y rate limit de
  `30` pedidos por `60 s` por usuario (`HISTORY_LOAD_MORE_RATE_*`), error `RATE_LIMITED`.
- Documentado en `app/guide.py` y `app/guide_ai.py`.

### 4.1 Historial REST unificado

`GET /api/v1/messages/{room_id}` usaba otro contrato (`sender_id`, `sender_username`, cursor por
timestamp, sin adjuntos) y mostraba el **admin real** detras de los mensajes de `/test` y
`/testadmin`. Ahora socket y REST comparten `app/core/history.py` (`fetch_history`):

- Mismo contrato: `user_id`, `username`, `role`, `attachment`, identidad simulada.
- Paginacion con `before_id` y respuesta `{ room_id, messages[], has_more }`; `limit` de 1 a 100.
- El parametro `before` (timestamp) se rechaza con `400 VALIDATION_ERROR` en vez de ignorarse en
  silencio. Es un cambio de contrato para quien integre ese endpoint (el frontend del widget no lo usa).

## 5. Comandos de chat

`app/core/chat_commands.py` es el registro unico (`COMMANDS`). Para agregar uno se declara ahi.

| Comando | Efecto | Quien |
|---|---|---|
| `/test <texto>` | Mensaje como si lo hubiera escrito un usuario normal (`Test User`, rol `client`) | admin |
| `/testadmin <texto>` | Mensaje como si lo hubiera escrito un admin (`Test Admin`, rol `admin`) | admin |

Los comandos `/testnotify`, `/testnotifyadmin` y `/changestatus` se agregaron despues: ver b12.

Reglas (todas validadas en el servidor con el rol del JWT, nunca con datos del cliente):

- Si quien escribe no es admin, el comando no se ejecuta: el texto se envia literal.
- No son comando (se envian literales): comando desconocido, sin texto (`/test`), espacio tras la
  barra (`/ test hola`), o `content_type` distinto de `text`.
- El nombre va pegado a la barra y no distingue mayusculas. El resto del mensaje se conserva
  tal cual, con o sin comillas.
- El comando en si no se guarda ni se envia, solo el texto resultante.

Persistencia: migracion `003_add_message_simulated_as.sql` agrega `messages.simulated_as`
(`'user'` | `'admin'` | `NULL`). `message:new` y el historial sustituyen la identidad por una
sintetica (`user_id` con prefijo `sim:`, que nunca coincide con un uuid real, asi el mensaje
no se considera propio). `sender_id` sigue siendo el admin real que lo creo.

## 6. Correcciones

- **`.webp` como `text/plain`**: Python 3.9 no conoce `.webp` en `mimetypes` (lo agrego 3.11) y
  con `nosniff` el navegador mostraba bytes. `startup.py` registra `image/webp` al cargar.
- **Salas `direct:a:b` en Windows**: el `:` es invalido en nombres de carpeta (`WinError 123`),
  la subida fallaba con 500 en local aunque en Linux funcione. `safe_upload_path` cambia `:`
  por `_` en el segmento de la sala y la URL publica se deriva de la ruta real en disco, no del
  `room_id`. Las carpetas ya existentes en el VPS siguen validas (su URL esta guardada en la DB).
- **`app/config.py`**: `class Config` (deprecada) migrada a `SettingsConfigDict`.

## 7. Entorno

- venv local recreado con Python 3.9.13 para igualar el VPS (3.9.25). `requirements.txt` sigue
  sin versiones fijas. Las ultimas versiones de fastapi, starlette, pillow y otras ya no soportan
  3.9, asi que pip resuelve las compatibles en cada entorno.
- `boto3` avisa que dejo de dar soporte a 3.9 desde 2026-04-29.

## 8. Tests

- `tests/test_history_pagination.py`: ultima pagina, limite exacto, cursor, empates de segundo,
  recorrido completo sin huecos, cursor ajeno, adjuntos.
- `tests/test_chat_commands.py`: parseo, autorizacion por rol, casos literales, handler
  `message:send` real con socket falso, identidad en el historial.
- `tests/test_direct_upload.py`: subida con y sin texto a sala directa, sin `:` en disco,
  usuario ajeno recibe 403.
- `tests/test_messages_rest.py`: contrato del historial REST, identidad simulada oculta, adjuntos,
  `before_id` y `has_more`, rechazo de `before`, acceso a chats de Soporte.

## 9. Deuda detectada (no resuelta aqui)

- `app/core/cleanup.py` busca adjuntos en `uploads/chat/<sala>` pero se guardan en
  `uploads/<proyecto>/chat/<sala>`: la purga borra las filas y deja los archivos en disco.
- Em dashes preexistentes en `app/guide_ai.py`, `app/services/email.py`, `app/api/v1/users.py`.

## 10. Ampliaciones posteriores

Avisos `message:notify`, comandos diferidos y de accion, `refund` final, marcas de cambio de estado e ids
ordenables: `backend/features/12-feature-chat-alerts-and-status.md` (b12).
