# b31: Nombres personalizados de los roles (backend)

## Objetivo
El admin puede cambiar los nombres que se muestran para los roles `client`, `agent` y `admin` (los roles internos no
cambian: la logica, los tokens y la API siguen usando `client`, `agent`, `admin`). Boton de restablecer.

## Decisiones del usuario
- Aplica a los tres roles, incluido admin. Solo singular; el plural lo arma el frontend.
- Quien define: solo admin. Los nombres los leen todos los usuarios autenticados del proyecto.

## Datos
Dentro de `projects.settings` (JSON existente, como `wallet_currency`): `role_names: {client?: str, agent?: str, admin?: str}`.
Un rol ausente o vacio usa el nombre por defecto del frontend. Sin migracion (el JSON ya existe); conservar el resto de
`settings` al escribir.

## API
- `GET /projects/role-names` (cualquier rol autenticado): `{role_names: {client: str|null, agent: str|null, admin: str|null}}`.
- `PUT /projects/role-names` (solo admin): body estricto `{client?: str|null, agent?: str|null, admin?: str|null}`
  (`extra=forbid`). `null` o ausente = sin cambio para `null` explicito significa volver al por defecto; ausente no se toca.
  Cada nombre: se recorta, 1 a 24 caracteres, sin caracteres de control ni saltos de linea (`_CONTROL_RE` existente), sin `<`
  ni `>`. Nombres repetidos entre los tres roles (sin importar mayusculas ni acentos) se rechazan. Errores: 400
  `VALIDATION_ERROR` (tipo o campo desconocido), 422 `ROLE_NAME_INVALID` (largo, caracteres) y 422 `ROLE_NAME_DUPLICATE`.
  Responde el mismo objeto que el GET.
- `DELETE /projects/role-names` (solo admin): restablece los tres (quita `role_names` de settings). 204.
- Evento de seguridad `role_names_changed` y `role_names_reset` (con quien, sin los textos).
- Socket: tras un cambio o restablecimiento emitir `roles:updated` (sin payload) a todos los sockets del namespace del
  proyecto para que los clientes recarguen los nombres (si ya existe un helper de broadcast por namespace, usarlo).
- No cambia ningun otro contrato: los campos `role` de las respuestas siguen siendo `client|agent|admin`.

## Pruebas
GET para cada rol; PUT solo admin (403 resto); validaciones (largo 0 y 25, control, `<`, duplicados con acentos y
mayusculas, tipo erroneo, campo extra); `null` vuelve al defecto y ausente no toca; conserva otros settings
(`wallet_currency`); DELETE restablece; aislamiento por proyecto; eventos de seguridad sin textos; broadcast del socket.
