# b34: Nombres de rol por idioma (es y en)

Contexto: b31 guarda un solo nombre por rol (`settings.role_names.client = "Paciente"`), igual para todos los idiomas. El widget
habla es y en, asi que el admin debe poder poner un nombre para cada idioma. Esto NO esta desplegado todavia (b31 no salio al VPS),
asi que se puede cambiar el contrato, pero la lectura de lo ya guardado debe tolerar el formato viejo.

## Datos
- Idiomas soportados: `LANGS = ("es", "en")` en `app/core/role_names.py` (una sola constante; agregar un idioma despues debe ser
  agregarlo ahi).
- Nuevo formato guardado en `projects.settings.role_names`: `{client?: {es?: str, en?: str}, agent?: {...}, admin?: {...}}`.
  Idioma o rol ausente = usa el nombre por defecto de ese idioma en el frontend.
- Lectura tolerante (`from_settings`): un valor de rol que sea string no vacio (formato viejo b31) cuenta como ese nombre para
  TODOS los idiomas (`{es: v, en: v}`). Un valor que no sea texto no vacio ni dict valido cuenta como ausente. Sin migracion de
  datos: al guardar de nuevo se escribe el formato nuevo.
- Tipo interno sugerido: `RoleNames = Dict[str, Dict[str, Optional[str]]]` (rol -> idioma -> nombre o None).

## API
- `GET /projects/role-names` (cualquier rol autenticado): `{role_names: {client: {es: str|null, en: str|null}, agent: {...},
  admin: {...}}}`. Siempre los 3 roles y los 2 idiomas, `null` donde se usa el defecto.
- `PUT /projects/role-names` (solo admin): body estricto (`extra=forbid` en todos los niveles):
  `{client?: {es?: str|null, en?: str|null} | null, agent?: ..., admin?: ...}`. Rol ausente no se toca. Rol `null` borra sus dos
  idiomas. Idioma ausente dentro del rol no se toca; idioma `null` borra ese idioma. Cada nombre: se recorta, 1 a 24 caracteres,
  sin caracteres de control ni saltos de linea, sin `<` ni `>` (reglas actuales de `clean_name`, sin cambios).
- Duplicados: ahora POR IDIOMA. Dentro de un mismo idioma, los nombres propios de los tres roles no pueden repetirse (sin
  importar mayusculas ni acentos, `fold`). El mismo texto en idiomas distintos es valido (por ejemplo `es: "Admin"` y `en:
  "Admin"` del mismo rol, o el mismo nombre en rol distinto de otro idioma). Error 422 `ROLE_NAME_DUPLICATE` como hoy.
- Errores como hoy: 400 `VALIDATION_ERROR` (tipo, campo o idioma desconocido, un string donde va un objeto), 422
  `ROLE_NAME_INVALID`, 422 `ROLE_NAME_DUPLICATE`. Siempre solo `code` en 422 (regla R3). Nada se guarda si algo falla.
- Sin cambios reales (mismo resultado que lo guardado) no se guarda, no se audita y no hay broadcast, como hoy.
- `DELETE /projects/role-names`: igual, quita todo `role_names`.
- `PATCH /projects/me` con `settings.role_names`: mismas reglas y nuevo formato (`_checked_role_names`); `null` restablece. Un
  string suelto como valor de rol en este PATCH se rechaza con `VALIDATION_ERROR` (solo el formato nuevo se escribe).
- Evento de seguridad `role_names_changed`: `roles` sigue siendo la lista de roles tocados, agregar `languages` (lista de idiomas
  tocados, orden fijo de `LANGS`). Nunca los textos. `role_names_reset` igual que hoy.
- Socket `roles:updated` y todo lo demas sin cambios.

## Docs
`backend/app/guide_ai.py`, `backend/app/guide_reference.py` (EN y ES), `backend/README.md` (EN y ES): actualizar la descripcion
del endpoint y el formato. Cero em dash. CRLF: conserva los saltos de linea de cada archivo.

## Pruebas
Actualizar `tests/test_role_names.py` y cualquier otro test que use el formato viejo (por ejemplo `test_button_label.py`): GET
con el formato nuevo y con el viejo guardado (string aplica a es y en), PUT por idioma (parcial, `null` de idioma, `null` de rol,
ausente no toca), validaciones por idioma (largo 0 y 25, control, `<`, idioma desconocido, string donde va objeto, campo extra),
duplicados por idioma (mismo idioma choca con acentos y mayusculas, mismo texto en idiomas distintos pasa), sin cambios reales no
guarda ni audita, conserva otros settings, DELETE, aislamiento por proyecto, evento con `languages` y sin textos, broadcast,
PATCH /projects/me con el nuevo formato. Suite completa verde, import de `socket_app` OK. Python 3.9 (`Optional[X]`). Sin
servidores, sin commit, sin tocar `backend/data`.
