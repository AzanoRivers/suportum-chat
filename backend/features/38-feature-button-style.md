# b38: Estilo del boton flotante del chat (default del proyecto)

El boton cerrado del chat tendra 9 formas o estilos (el actual y 8 nuevos, ver `frontend/features/47-feature-chat-button-styles.md`).
El admin elige el estilo POR DEFECTO del proyecto; cada usuario puede elegir el suyo en su dispositivo (solo frontend). Mismo patron
exacto que la posicion del boton (b33: `app/core/button_position.py`, `backend/features/33-feature-public-button-position.md`) y que el
tema (b37: `app/core/theme.py`): lee esos modulos y reutiliza el estilo, la estructura y las pruebas. Es por proyecto (`project_id`), nunca
global. El front lo hace otro agente en paralelo con este contrato; no toques el front.

## Lista cerrada (R5: lo que el servidor acepta vive en el servidor)
`VALID_STYLES = ("beacon", "dot", "outline", "pill", "neon", "glass", "hex", "radar", "bubble")` en el modulo nuevo
`app/core/button_style.py`. `beacon` es el estilo actual y el valor por defecto cuando no hay ninguno guardado. No se escribe ningun valor
por defecto en la base: sin clave = `beacon`, y el endpoint publico devuelve `null` en ese caso (el front aplica el defecto).

## Almacenamiento y reglas
- `projects.settings.button_style` (JSON existente, sin migracion): texto de la lista cerrada, normalizado (recortado y en minusculas).
- Modulo `app/core/button_style.py` (mismo estilo que `button_position.py`, funciones que no lanzan, `Optional[X]` por Python 3.9):
  `SETTINGS_KEY = "button_style"`, `CODE_INVALID = "BUTTON_STYLE_INVALID"`, `VALID_STYLES`, `clean_style`, `check_for_write`,
  `apply_to_settings`, `public_value`.
- Escritura por `PATCH /api/v1/projects/me`, `settings.button_style`: valor valido lo guarda normalizado; `null`, vacio o solo espacios
  quita la clave; cualquier otra cosa (no es texto, id desconocido) responde 422 `{"error": {"code": "BUTTON_STYLE_INVALID"}}` (solo
  `code`, R3) sin guardar nada del PATCH (la validacion ocurre antes de escribir, junto a las de `button_label`, `position`, `home_title`
  y `theme`). Solo admin del proyecto (regla actual del endpoint). Filtro por `project_id` (R1).
- `GET /api/v1/setup/branding` suma `button_style`: uno de los 9 ids normalizado, o `null` si falta o es invalido (tolera un valor corrupto
  guardado a mano). Proyecto inexistente: `button_style: null` como los demas campos.
- No toques el hallazgo previo de `/setup/branding` (toma el primer proyecto activo sin `project_id`): es otra tarea.

## Docs
`backend/app/guide_ai.py` (respuesta de `/setup/branding`, ajuste `button_style` en `PATCH /projects/me` con la lista de ids, codigo
`BUTTON_STYLE_INVALID`), `backend/app/guide_reference.py` (EN y ES), `backend/README.md` (EN y ES). Cero em dash. CRLF: conserva los
saltos de linea de cada archivo (`guide_ai.py`, `guide_reference.py` y `README.md` son CRLF; el README tiene BOM).

## Pruebas
Modulo (cada id valido, mayusculas y espacios, id desconocido, no texto, `check_for_write` con null y vacio, `public_value` con basura),
`PATCH /projects/me` (guardar, cambiar, quitar, 422 sin guardar nada, otros ajustes intactos, solo admin, aislamiento entre proyectos),
`/setup/branding` (con y sin estilo, valor corrupto, y las igualdades exactas de las pruebas de branding existentes que ahora incluyen
`button_style: None`), prueba estatica del `WHERE` con `project_id`. Suite completa verde, import de `socket_app` OK. Sin servidores,
sin commit, sin tocar `backend/data`.
