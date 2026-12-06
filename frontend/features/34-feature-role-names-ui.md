# f34: Nombres de rol personalizados y color de rol en el Home (frontend)

Contrato backend: `backend/features/31-feature-role-names.md`.

## Home
- La insignia de rol del Home (`app-user-role` en AppLauncher) hoy usa un gris apagado para los tres roles. Pasa a
  usar el color por rol con las recetas de `badge--role-*` / `RoleBadge` (las de Usuarios), de forma que Cliente, Agente y
  Admin se distingan. Debe salir SIEMPRE el rol del usuario. Mantener el tamano compacto actual de la franja de usuario.

## Nombres personalizados en toda la interfaz
- Un store `roleNamesStore` (zustand, memoria) con los nombres del proyecto y estado de carga. Se carga con
  `GET /projects/role-names` al iniciar sesion, se reinicia en `sessionReset` y se recarga al llegar `roles:updated`.
- Helper central `useRoleName` (o funcion pura `roleName(role, names, t, {plural})` y hook que la use): devuelve el nombre
  personalizado si existe, y si no el texto por defecto (`users.roles.*`). Plural: con nombre personalizado se arma
  automaticamente (agrega "s", o "es" si ya termina en consonante que no sea s, o nada si ya termina en "s"; regla simple,
  pura y probada, igual para es y en); sin personalizar se usan las claves plurales actuales.
- Reemplazar TODOS los usos de los nombres de rol hardcodeados: `users.roles.*` (RoleBadge, AppLauncher, UserCreateForm,
  UserEditForm, UserDetail, UserFilters, UserCard, AdminUsers), `wallet.accounts.roles.*` (WalletAccounts, WalletView,
  WalletApp) y cualquier otro texto visible que diga Cliente, Agente o Admin como rol (revisar chat, bandeja, asignacion,
  ajustes y mensajes con `grep` sobre las claves y los literales). Los valores internos (`client`, `agent`, `admin`) no
  cambian. Textos largos de i18n que mencionan un rol dentro de una frase pueden usar `fillTemplate` con el nombre.
- Mientras carga o si falla la carga, se usan los nombres por defecto (nunca bloquear la interfaz).

## Ajustes del admin: microapp "Roles"
- Nueva microapp solo admin en SettingsHub, nombre "Roles" (en: "Roles"), icono Lucide `Users` o `UserCog`, mismo estilo
  de las demas microapps.
- Tres campos (Cliente, Agente, Admin), cada uno con el nombre por defecto como placeholder, contador de 24 caracteres,
  y una vista previa en vivo con las insignias de color. Boton "Guardar" (deshabilitado sin cambios o con errores) y boton
  "Restablecer" con `ConfirmDialog` que llama a `DELETE`. Validacion en cliente igual que el backend (largo, `<` `>`,
  duplicados) con mensajes claros, y errores 422 `ROLE_NAME_INVALID` y `ROLE_NAME_DUPLICATE` localizados. Exito con feedback
  del sistema (FeedbackBanner).
- i18n es y en, atomico, aislamiento f19, iOS, cero em dash, cero estilo inline salvo custom properties.

## Pruebas
Funcion de nombre y plural (con y sin personalizacion, es y en, bordes), validacion de formulario, carga y reinicio del
store, recarga con `roles:updated`, que ningun archivo de src use ya los literales de rol sin pasar por el helper
(prueba de busqueda estatica sobre `users.roles.` y `wallet.accounts.roles.`), contrato de apps por rol si cambia.
typecheck, test, build, audit-css.
