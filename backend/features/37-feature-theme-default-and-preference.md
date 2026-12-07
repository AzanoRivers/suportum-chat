# b37: Tema por defecto del proyecto (publico) y tema personal en la cuenta de cada usuario

Hallazgo (verificado en codigo): hoy el tema que guarda el admin (`projects.settings.theme`) NO llega a los clientes ni a los agentes, porque
solo se lee por `GET /projects/me` (solo admin) y `GET /setup/branding` no lo expone. Y la eleccion personal vive solo en el `localStorage` del
dispositivo, no en la cuenta. Esta feature corrige las dos cosas. Contrato del front: `frontend/features/46-feature-theme-scope.md` (otro
agente lo hace en paralelo; no toques el front).

## Reglas de producto
- El tema que el admin guarda como GLOBAL es el tema por defecto para todos los usuarios del proyecto que no hayan elegido uno propio.
- Cualquier usuario autenticado (admin, agente, cliente) puede guardar su tema PERSONAL en su cuenta (preferencias de cuenta), que manda
  sobre el del proyecto y se sincroniza entre sus dispositivos. Quitarlo (`null`) vuelve al del proyecto. El admin tiene los dos.
- Todo es por proyecto (`project_id`, R1): un cambio nunca toca otro proyecto ni otro usuario.

## Lista cerrada de temas (R5: lo que el servidor acepta vive en el servidor)
Modulo nuevo `app/core/theme.py`: `VALID_THEMES = ("crew-dragon", "light-clean", "dark", "cyber-soft", "dusk", "matrix", "cyber-human",
"stranger-things", "light", "le-art")` y `LEGACY_ALIASES = {"dark-dragon": "crew-dragon"}` (id obsoleto que sigue valiendo). Funciones que no
lanzan, `Optional[X]` (Python 3.9), estilo de `button_position.py`: `clean_theme(value)` (texto recortado y en minusculas; el alias obsoleto
se devuelve como su id actual; None si no es texto o no esta en la lista), `check_for_write`, `apply_to_settings`, `public_value`.
`crew-dragon` es el tema por defecto del producto (el front lo aplica cuando no hay ninguno); el backend no lo escribe nunca por su cuenta.

## 1. Tema del proyecto (global)
- `PATCH /api/v1/projects/me` con `settings.theme`: hoy es JSON libre. Pasa a validarse con `theme.check_for_write` (valida antes de escribir, junto
  a las demas): valido se guarda normalizado (el id actual, nunca el obsoleto); `null`, vacio o solo espacios quita la clave; otra cosa
  (no es texto, no esta en la lista) responde 422 `{"error": {"code": "THEME_INVALID"}}` (solo `code`, R3) sin guardar nada del PATCH.
  Solo admin (regla actual). Los valores ya guardados con el id obsoleto o con basura se toleran al leer (`public_value`), no se migran.
- `GET /api/v1/setup/branding` suma `theme`: id actual normalizado o `null` si falta o es invalido. Es un dato publico y no sensible.
  No toques el hallazgo previo de ese endpoint (toma el primer proyecto activo sin `project_id`): es otra tarea.

## 2. Tema personal (cuenta)
- Migracion nueva `migrations/021_user_preferences.sql` (sigue el estilo de `019_note_color.sql` y `020_wallet_operations.sql`, idempotente como
  las demas): columna `preferences TEXT NOT NULL DEFAULT '{}'` en `users` (JSON de preferencias de cuenta; hoy solo `theme`). Verifica como
  corre `app/core/startup.py` las migraciones y que una base ya existente la aplique sin perder datos.
- Lectura: `GET /api/v1/auth/me` incluye `preferences: {"theme": id|null}` (campo nuevo del modelo de respuesta; tolera JSON corrupto o un tema
  invalido guardado: devuelve `null`). Si el login o el refresco de sesion devuelven el usuario con el mismo modelo, incluyelo ahi tambien
  (revisa `auth.py` y reportalo).
- Escritura: `PATCH /api/v1/auth/me/preferences` (cualquier rol autenticado, el usuario de la sesion, nunca otro `user_id`). Cuerpo
  `{"theme": "<id>" | null}`; una clave ausente no cambia nada; `null` o vacio la quita; el id obsoleto se guarda como el actual. Respuesta 200
  con `preferences` completo. Errores: tema invalido 422 `THEME_INVALID` (solo `code`); cuerpo que no es objeto o con claves desconocidas 422
  `VALIDATION_ERROR` segun el patron del proyecto. Filtra siempre por `id` y `project_id` del usuario de la sesion. Limite de peticiones por
  usuario con la infraestructura de `app/core/rate_limit.py` (por ejemplo 30 por minuto, 429 `RATE_LIMITED` con `Retry-After`).
- No se emite evento de seguridad (es un gusto visual, no un dato sensible), ni se transmite por socket.

## Docs
`backend/app/guide_ai.py` (respuesta de `/setup/branding` con `theme`, `PATCH /projects/me` con `settings.theme` validado y su lista, `GET /auth/me`
con `preferences`, `PATCH /auth/me/preferences`, codigo `THEME_INVALID`), `backend/app/guide_reference.py` (EN y ES), `backend/README.md` (EN y ES).
Cero em dash. CRLF: conserva los saltos de linea de cada archivo (`guide_ai.py`, `guide_reference.py` y `README.md` son CRLF; el README tiene BOM).

## Pruebas
Modulo (cada id valido, mayusculas y espacios, alias obsoleto, desconocido, no texto, `check_for_write` con null y vacio, `public_value` con basura),
`PATCH /projects/me` (guardar, cambiar, quitar, 422 sin guardar nada, otros ajustes intactos, solo admin, aislamiento entre proyectos; ajusta las
pruebas existentes que guardaban temas arbitrarios), `/setup/branding` (con y sin tema, valor obsoleto, valor corrupto, y las igualdades exactas
de las pruebas de branding existentes que ahora incluyen `theme`), `GET /auth/me` con `preferences` (sin preferencia, con tema, corrupto),
`PATCH /auth/me/preferences` (los tres roles, guardar, quitar, 422, sin sesion 401, un usuario nunca modifica a otro ni a otro proyecto,
clave desconocida, rate limit), migracion 021 sobre una base creada con las anteriores (conserva filas, usuarios existentes quedan con `{}`),
prueba estatica del `WHERE` con `project_id`. Suite completa verde, import de `socket_app` OK. Sin servidores, sin commit, sin tocar
`backend/data`.
