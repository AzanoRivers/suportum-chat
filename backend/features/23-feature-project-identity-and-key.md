# 23 - Identidad del proyecto (slug generado) y rotacion de la api_key - Backend

> **Feature ID:** b23
> **Contraparte:** `frontend/features/24-feature-project-key-ui.md` (f24)
> **Origen:** decision del usuario (2026-12-02), tras revisar el riesgo de enumeracion en `/setup`.

## 1. Decisiones del usuario
- El slug es una etiqueta interna. NO decide acceso. Lo que manda es la `api_key` (mas la validacion de dominio como una capa
  adicional del flujo de navegador). Si la api_key se filtra, es un riesgo aceptado.
- El slug lo genera SIEMPRE el servidor: nombre del proyecto en minusculas, normalizado (`_make_slug`), + `-` + codigo aleatorio
  (`secrets.token_hex(3)`, 6 hex). Nunca se acepta un slug del cliente. Asi no se pueden predecir ni sondear slugs, y dos proyectos
  con el mismo nombre no chocan.
- Solo una api_key activa por proyecto. Regenerable por el admin desde la configuracion del chat.

## 2. Tareas backend

### T1. Slug siempre generado (`app/api/v1/setup.py`, `app/models/setup.py`)
- Ignorar cualquier `slug` recibido (si llega, no se usa ni se valida: el modelo ya no lo declara; revisar que `extra` no rompa
  clientes que lo manden, es decir, se ignora en silencio, sin error ni pista).
- Generar `f"{_make_slug(name)[:33]}-{secrets.token_hex(3)}"`; reintentar con otro codigo si choca (maximo 5 intentos) antes de
  fallar con el error generico existente. El slug es unico por indice existente; no cambiar el esquema.
- Eliminar la rama que consulta `WHERE slug = ?` por un slug del cliente y el efecto de tiempo asociado. El slug pasa a no revelar
  nada: la respuesta de `/setup` es identica en forma exista o no un proyecto con ese nombre.
- El slug es inmutable: confirmar que `PATCH /projects/me` no lo permite (no esta en `ProjectPatchBody`).
- Documentacion `guide*.py`, README, `docs/`: quitar `slug` como parametro opcional de `/setup` y explicar que se genera.
- Tests: slug con formato `nombre-xxxxxx`; dos proyectos con el mismo nombre dan slugs distintos y ambos se crean; un slug enviado
  en el cuerpo se ignora (el slug final no es el enviado); nombre con acentos, simbolos o vacio tras normalizar (`project`); la
  respuesta no distingue nombre repetido; colision forzada reintenta.

### T2. Rotacion de la api_key (`POST /api/v1/projects/me/rotate-key`)
Ya existe y rota sin salvaguardas. Reforzar:
- Solo admin (ya), rate limit 5 por hora por proyecto (`429 RATE_LIMITED` con `Retry-After`).
- Generar con `secrets.token_urlsafe(32)` precedida de `sproj_` o mantener el formato actual `sproj_` + hex si cambiarlo rompe
  validaciones; elegir lo que no rompa nada y dejarlo escrito.
- La clave anterior deja de funcionar al instante (UPDATE atomico; la consulta `get_project_by_api_key` ya filtra por la actual).
- Registrar en `security_events` el evento `project_key_rotated` (project_id, user_id, sin la clave) y en el log sin la clave.
- NO cambia `domain` (el enlace de dominio se conserva) ni invalida JWT de usuarios (llevan `project_id`, no la key).
- Sockets ya conectados: documentar que siguen hasta reconectar; las conexiones nuevas con la clave vieja se rechazan. Verificar
  que el handshake revalida la key contra la DB y no una cache; si hay cache, invalidarla al rotar.
- La respuesta devuelve la clave nueva SOLO en ese momento (el `GET /projects/me` ya expone `api_key` al admin: dejarlo, es la
  clave publica del widget, no un secreto de servidor). Cambiar el `warning` a un codigo estable, p. ej. `"warning": "UPDATE_EVERYWHERE"`
  (el frontend resuelve el texto por i18n), manteniendo `api_key`.
- Tests: rota y la vieja deja de verificar (`/projects/verify` => `not_found`); la nueva funciona con el mismo dominio; solo admin
  (agent y client 403); rate limit; `security_events` sin la clave; otro proyecto no se ve afectado (aislamiento).

### T3. Modelo de seguridad documentado
En README y en `/guide` y `/guide-ai` (seccion de seguridad, ya existe la de b21/b22): una tabla corta con:
`api_key` publica (navegador, es la que manda en el flujo del widget, regenerable, riesgo de filtracion aceptado), validacion de
dominio (una capa adicional en el flujo de navegador, no sustituye a la clave), clave de servidor `sk_` (pagos), y el slug (etiqueta
interna sin poder de acceso). NO cambiar el comportamiento actual de `/projects/verify` ni de las comprobaciones de dominio: si al
auditar encuentras donde se exige dominio y crees que debe cambiar, reportalo, no lo cambies.

## 3. Reglas
Python 3.9, sin dependencias nuevas, sin em dash, errores genericos, sin `throw` de control de flujo, no tocar `.env`, la base
real ni `uploads` (solo bases temporales), sin commit, sin reviewers, sin servidores. Verificacion: tests nuevos y suite completa.
Agregar una seccion "Decisiones" al final de esta spec.

## 4. Decisiones (implementacion backend)
- **Slug**: `_generate_slug` en `app/api/v1/setup.py` (`_make_slug(name)[:33]` sin guiones sobrantes + `-` + `secrets.token_hex(3)`). Se
  eliminaron del modelo (`slug` y su validador ya no existen; pydantic ignora campos extra en silencio) y la consulta
  previa `WHERE slug = ?`. El reintento ocurre sobre el `IntegrityError` del indice unico (hasta `SLUG_MAX_ATTEMPTS = 5`); agotado,
  responde el error generico existente `409 DATA_IN_USE`. El hash de contrasena se sigue gastando una sola vez antes del INSERT.
- **Formato de la clave rotada**: se mantiene `sproj_` + 32 hex (ahora con `secrets.token_hex(16)`, igual que `/setup`), porque la
  clave es el nombre del namespace de Socket.IO y viaja en URLs, y `token_urlsafe` agregaria `-` y `_` sin necesidad.
- **Respuesta exacta de rotate-key**: `200 {"api_key": "sproj_<32 hex>", "warning": "UPDATE_EVERYWHERE"}`. Limite: 5 por hora por
  proyecto (`rotate_key:<project_id>`, en memoria como el resto), luego `429 {"error": {"code": "RATE_LIMITED"}}` con `Retry-After: 3600`.
  Cuenta tambien los intentos, no solo los exitos.
- **Evento**: `project_key_rotated` (severidad `info`, una fila por accion, `project_id`, `ip`, payload `{"user_id"}`), mas una linea de
  log `project_key_rotated project=... user=...`. Nunca la clave.
- **Sockets**: `on_connect` llama a `get_project_by_api_key` (consulta a la base en cada handshake), no hay cache que invalidar. Un
  socket ya conectado sigue en el namespace `/<clave_vieja>`.
- **Hallazgos (no se cambiaron)**:
  1. Tras rotar, los envios iniciados por el servidor (`orders.py`, `tickets.py`, `direct_chats.py`, `upload.py`, `users.py`) leen la
     clave vigente de la base para armar el namespace, asi que van al namespace NUEVO: los sockets viejos siguen conectados pero dejan
     de recibir esos eventos hasta reconectar. El frontend (f24) deberia forzar reconexion del admin tras rotar y avisar al resto.
  2. La validacion de dominio solo se exige en `GET /projects/verify`. `auth/login`, `auth/register` y el handshake de Socket.IO
     resuelven el proyecto por `api_key` sin comprobar dominio (la misma clave sirve desde cualquier origen si se llama directo).
  3. El `domain` se enlaza en el primer `verify` o en `/setup`; rotar la clave lo conserva (como pide la spec), asi que una clave nueva
     solo funciona en el dominio ya enlazado.
- **Documentacion**: README (EN y ES, seccion "Project Identity and Key Rotation"), `/guide` (`guide_reference.py`) y `/guide-ai`
  (`guide_ai.py`, bloque `security_model`) con la tabla de seguridad; se quito `slug` como parametro de `/setup` y el riesgo aceptado
  del oraculo de slug. `DATA_IN_USE` ya no menciona slug.
- **Tests**: `tests/test_project_identity.py` (nuevo) y `tests/test_setup_no_hints.py` (ajustado: ya no hay choque por slug).

### T4. Politica de dominio por proyecto (ampliacion, decision del usuario)
- Migracion `014_project_enforce_domain.sql` (`-- skip-if` sobre `pragma_table_info`): `projects.enforce_domain INTEGER NOT NULL DEFAULT 1`.
- Helper unico en `app/core/domain.py`: `domain_enforced(project)` y `domain_allowed(project, request_domain)`. `/projects/verify` es el
  unico punto que valida y enlaza dominio (auditado: ni `auth`, ni sockets, ni tickets, upload u orders lo comparan; `/setup` solo
  guarda el dominio del primer request al crear). Con `enforce_domain = 0`: `ready` sin comparar ni escribir `domain`.
- `GET /projects/me` devuelve `enforce_domain` como booleano. `PATCH /projects/me` acepta `enforce_domain: bool` estricto (`StrictBool`,
  otro tipo da `400 VALIDATION_ERROR`), solo admin; un cambio real registra `project_domain_policy_changed` (warning, con `user_id` y el
  nuevo valor). `/api/v1/integrations/orders*` no se toco.
- Tests en `tests/test_project_identity.py`. Documentado en README, `/guide`, `/guide-ai` y la tabla de T3 con la advertencia.
