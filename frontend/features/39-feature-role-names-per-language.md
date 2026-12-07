# f39: Nombres de rol por idioma, con una pantalla de Roles mas comoda

Contrato backend: `backend/features/34-feature-role-names-per-language.md` (cada rol tiene `{es, en}`). Parte de f34
(`lib/roleNames.ts`, `RoleNamesForm`, `roleNamesStore`, `roleNamesApi`, `useRoleName`, `i18n/index.tsx`): leelos y reutiliza.

## Problema
Hoy el admin escribe un solo nombre por rol y se ve igual en es y en. El widget es bilingue, asi que el admin debe poder poner el
nombre de cada rol en cada idioma, y la pantalla debe ser comoda para eso (hoy son 3 campos en filas separadas con contador y
etiqueta propios cada uno).

## Comportamiento de los nombres
- Tipos: `RoleNames` pasa a `Record<RoleId, Record<Locale, string | null>>` (rol, idioma, nombre o null). `Locale` es el de
  `i18n/index.tsx` (`'en' | 'es'`). Exportar una constante `ROLE_LOCALES` con los idiomas que se editan (es, en) para que sumar un
  idioma sea agregarlo a un solo lugar (junto a `LOCALES` de i18n si ya existe una lista reutilizable).
- Resolucion por idioma activo: cada idioma es independiente. Sin nombre propio para el idioma activo se usa el texto por defecto
  de ESE idioma (`users.roles.*` / `wallet.accounts.roles.*`), aunque el otro idioma tenga nombre propio. Documentar esta regla en
  el texto de ayuda de la pantalla y en README es y en.
- Para no tocar los muchos consumidores, las funciones puras que ya existen (`roleName`, `fillRoleTokens`, `pluralize`) siguen
  trabajando con nombres planos (`Record<RoleId, string | null>`, tipo nuevo `LocalRoleNames`). Agrega una funcion pura
  `localizedNames(names, locale): LocalRoleNames` y llamala en los dos puntos donde se conoce el idioma: `useRoleName` (con
  `useI18n().locale`) y `I18nProvider` (el `t` que rellena los marcadores). Cambiar de idioma re-renderiza con los nombres del
  idioma nuevo. Verifica con grep que no queden otros lectores del store.
- `parseRoleNames` lee la nueva forma de GET y de la respuesta de PUT. Tolerante: si un rol llega como string (servidor viejo) vale
  para los dos idiomas; ausente, vacio o no texto = null; sin objeto `role_names` devuelve null (como hoy).
- `roleNamesApi`: PUT envia solo lo que cambio, con el formato del backend: `{rol: {es?: ..., en?: ...}}` (idioma `null` = volver al
  defecto, ausente = no tocar). Restablecer sigue siendo DELETE.
- Validacion del cliente repite la del backend por idioma: recortado, 1 a 24 caracteres, sin caracteres de control ni `<` `>`, y
  sin repetidos entre los tres roles DENTRO de cada idioma (sin importar mayusculas ni acentos). El mismo texto en idiomas
  distintos es valido. Los problemas se marcan por celda (rol, idioma). `canSaveRoleNames`, `buildRoleNamesPatch`,
  `hasCustomNames`, `previewName` y `issueKey` se adaptan.
- Texto en ambos idiomas distintos: no se exige completar los dos. Dejar un idioma vacio es valido (usa el defecto de ese idioma).

## Pantalla de Roles (microapp de Ajustes, solo admin)
Reemplazar las 3 filas de un input por una MATRIZ compacta, rol por fila e idioma por columna:
- Encabezado de columnas una sola vez: "Español" y "English" (clave i18n, no hardcode; los nombres de idioma se escriben en su
  propio idioma en ambos locales). Cada fila: a la izquierda la insignia `RoleBadge` del rol con el nombre por defecto del idioma
  activo (identifica la fila, sin etiqueta de texto repetida), y a la derecha dos inputs lado a lado (es | en).
- Cada input: placeholder = nombre por defecto de ESE idioma (no del idioma activo), `aria-label` completo ("Cliente, Español"
  con el nombre del rol y del idioma, localizado), contador compacto `n/24` discreto dentro o debajo del input que solo destaca
  (color de aviso) cuando se acerca al limite y de error al pasarse, y el mensaje de error de la celda debajo de ese input.
  Un solo contador por celda, nada de bloque de texto grande por campo.
- Movil (ancho chico): cada rol es una tarjeta con la insignia arriba y los dos inputs apilados, cada uno con su etiqueta de
  idioma visible; en escritorio los encabezados de columna hacen de etiqueta. Inputs a 16 px minimo (iOS), targets de 44 px.
- Vista previa en vivo: dos filas "Español" y "English", cada una con las tres insignias con lo que se veria en ese idioma
  (nombre escrito si es valido, si no el defecto de ese idioma). Reemplaza la vista previa de una fila actual.
- Guardar (solo con cambios y sin errores) y Restablecer con confirmacion se mantienen; el resto de textos se actualizan para
  hablar de "en cada idioma". Texto de ayuda breve: vacio usa el nombre por defecto de ese idioma; maximo 24 caracteres.
- No agregar mas controles de los descritos (sin botones de copiar entre idiomas).
- Atomico (la matriz puede ser una molecula nueva, p. ej. `RoleNameRow`, o un organismo propio; el organismo de pantalla sigue
  siendo `RoleNamesForm`), tokens de tema (el guardian de literales de color y la equivalencia de f35 con `--allow-additions`
  deben seguir pasando), estilos en el CSS del modulo (`role-names.css` o el equivalente de f34), cero estilo inline salvo custom
  properties, `rem` prohibido, hover solo en `@media (hover: hover)`, aislamiento f19.

## i18n
es y en completos, sin em dash, Title Case en espanol en etiquetas de campo. Claves nuevas: nombres de idioma, `aria-label` de celda
con marcadores, ayuda actualizada, vista previa por idioma. Quitar las claves que queden sin uso (hay prueba de claves es/en
simetricas). El mensaje de `ROLE_NAME_DUPLICATE` aclara que se repite dentro del mismo idioma.

## Pruebas
`parseRoleNames` (forma nueva, string viejo, parciales, invalido), `localizedNames`, `roleName` y `fillRoleTokens` con nombres
distintos por idioma y con un idioma sin nombre propio, validacion por idioma (duplicados por idioma si, entre idiomas no, largo,
caracteres), `buildRoleNamesPatch` por idioma, `previewName`, cambio de idioma cambia el nombre mostrado, claves es/en simetricas,
la matriz (por lectura de fuente como en f36: encabezados, aria-label por celda, vista previa por idioma). Actualizar
`tests/roleNames.test.mts`, `assignees.test.mts` y lo que use el formato viejo. typecheck, test, build,
`node scripts/audit-css.mjs`, equivalencia de f35 con `--allow-additions` si tocas CSS. Sin navegador, sin servidores, sin commit.
