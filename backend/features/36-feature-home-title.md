# b36: Titulo personalizable de la pantalla de inicio (por idioma)

Hoy la cabecera de la ventana del widget dice "Soporte - NombreDelProyecto" en el inicio (el "Soporte" es una traduccion fija del front,
`widget.support`). Dentro de cada app el titulo es el de la app y NO se puede cambiar. Esta feature deja que el admin cambie SOLO el texto
del inicio, uno por idioma (es y en), con el mismo criterio que los nombres de rol (b34): vacio = el texto por defecto de ese idioma.
Es por proyecto (`project_id`), nunca global. Contrato del front: `frontend/features/44-feature-home-title.md` (otro agente lo hace en paralelo; no
toques el front).

## Almacenamiento y reglas
- `projects.settings.home_title` (JSON existente, sin migracion): objeto `{"es": "...", "en": "..."}` con solo los idiomas que tienen texto.
  Sin ningun idioma, la clave no existe. Idiomas: la constante `LANGS` de `app/core/role_names.py` (no dupliques la lista).
- Modulo nuevo `app/core/home_title.py` (mismo estilo que `button_label.py`, funciones que no lanzan): `SETTINGS_KEY = "home_title"`,
  `TITLE_MAX = 30`, `CODE_INVALID = "HOME_TITLE_INVALID"`, `clean_title`, `check_for_write`, `apply_to_settings`, `public_value`.
- Validacion de un texto (igual que `button_label.clean_label` pero con `TITLE_MAX`): recortado, 1 a 30 caracteres, sin caracteres de control ni
  saltos de linea, sin `<` ni `>`. Largo medido en caracteres Unicode tras recortar.
- Escritura (por `PATCH /api/v1/projects/me`, `settings.home_title`, que reemplaza TODO el mapa, igual que `button_label`):
  - `null`, `{}` o un objeto con todos sus idiomas vacios: quita la clave.
  - objeto `{es?: str|null, en?: str|null}`: cada idioma con texto valido se guarda recortado; `null`, vacio o solo espacios lo quita.
  - cualquier otra forma (no es objeto ni null, clave de idioma desconocida, valor que no es texto ni null, texto invalido o mas largo que 30):
    422 `{"error": {"code": "HOME_TITLE_INVALID"}}` (solo `code`, R3) y no se guarda nada (la validacion ocurre antes de escribir, junto a
    las de `button_label` y `button_position`).
- Solo admin del proyecto (misma regla actual de `PATCH /projects/me`). Filtro por `project_id` (R1): nunca leer ni escribir otro proyecto.

## Endpoint publico de marca
`GET /api/v1/setup/branding` suma `home_title`: `{"es": str|null, "en": str|null}` con cada texto recortado y cortado a `TITLE_MAX`, o `null`
(todo el campo) si ningun idioma tiene texto. Proyecto inexistente: `home_title: null` como los demas campos. Es un dato publico y no
sensible (se ve en la cabecera del widget).

## Docs
`backend/app/guide_ai.py` (respuesta de `/setup/branding`, ajuste `home_title` en `PATCH /projects/me`, codigo `HOME_TITLE_INVALID`),
`backend/app/guide_reference.py` (EN y ES), `backend/README.md` (EN y ES). Cero em dash. CRLF: conserva los saltos de linea de cada archivo
(`guide_ai.py`, `guide_reference.py` y `README.md` son CRLF; el README tiene BOM).

## Pruebas
Modulo (`clean_title` con limites 1 y 30, control, `<`/`>`, Unicode, recorte; `check_for_write` con null, `{}`, idiomas vacios, forma
invalida, clave desconocida; `public_value` con basura guardada), endpoint `PATCH /projects/me` (guardar los dos, uno solo, quitar, 422 sin
guardar nada, otros ajustes intactos, solo admin 403 al resto, aislamiento por proyecto: cambiar uno no toca otro), `/setup/branding`
(los dos idiomas, uno, ninguno, ajuste corrupto), prueba estatica de que el WHERE lleva `project_id`. Suite completa verde, import de
`socket_app` OK. Python 3.9 (`Optional[X]`). Sin servidores, sin commit, sin tocar `backend/data`.
