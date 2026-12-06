# f35: Sistema de temas (registro de temas, Crew Dragon y barrido de tokens)

Objetivo: que cambiar de tema cambie TODO el widget, y que agregar un tema nuevo sea solo agregar un archivo CSS y una
entrada en un registro. El tema actual (hoy `dark-dragon`) pasa a llamarse **Crew Dragon** y debe verse EXACTAMENTE igual
que hoy, pixel por pixel. Esta aprobado por el usuario: prohibido cambiar cualquier color, sombra, borde, animacion o medida.

## Regla de oro: Crew Dragon no cambia
- Cada literal de color que hoy esta fijo en un CSS de componente y se reemplace por un token debe resolver en Crew Dragon
  al MISMO valor exacto (mismo hex, mismo rgba, misma mezcla). Nada de "parecido".
- Prueba de equivalencia obligatoria (script o test que se queda en el repo, ej. `scripts/theme-equivalence.mjs` o un test):
  1. ANTES de tocar nada, compilar el CSS del widget por la cadena real de build y guardar el resultado normalizado como
     linea base (fuera del repo, en el scratchpad, o como fixture temporal que no se commitea).
  2. DESPUES, compilar de nuevo, sustituir cada `var(--token)` por su valor de Crew Dragon y comparar con la linea base
     normalizada (espacios, orden de declaraciones de tokens, mayusculas hex). Debe dar cero diferencias en las reglas
     de componentes. Las unicas diferencias admitidas son: declaraciones de custom properties nuevas, y selectores
     `.theme-dark-dragon` renombrados a `.theme-crew-dragon`.
  3. Reportar el resultado de la comparacion (cuantas reglas, cuantas diferencias).
- Si una sustitucion no se puede probar equivalente, no se hace y se reporta.

## 1. Registro de temas (fuente unica)
- Nuevo `lib/themes.ts` con el registro: por tema `{ id, labelKey, colorScheme: 'dark' | 'light', preview: { bg, surface,
  accent, text }, noteSurface }`. Ids: `crew-dragon` (por defecto) y `light-clean`. Exporta `THEME_IDS`, `DEFAULT_THEME`,
  `isThemeId`, `normalizeTheme(value)` y el tipo `ThemeId` (hoy duplicado en 5 sitios: ThemeProvider, projectResponse,
  ThemeCard, noteColor, PersonalScreens/ProjectScreens; todos pasan a importar de aqui).
- `normalizeTheme`: acepta el id viejo `dark-dragon` y lo devuelve como `crew-dragon` (alias heredado). Se usa al leer
  localStorage (`suportum:theme`), el ajuste del proyecto (`settings.theme`), la prop `theme` del widget y cualquier valor
  que venga de fuera. Lo desconocido cae al tema por defecto. Se escribe siempre el id nuevo. Nunca lanzar excepciones.
- Los colores de `preview` de Crew Dragon deben ser los REALES (`#030B3A`, `#0A1E72`, `#4FC3FF`, `#ffffff`), no los del
  ThemeCard viejo (`#0a0a0f`...). Los de light-clean los reales de `light-clean.css`.
- `noteColor.ts` deja de tener su propio mapa por tema: lee `noteSurface` del registro (mismos valores de hoy).
- Etiquetas i18n: `settings.themes.crew-dragon` = "Crew Dragon" (es y en), se conserva `light-clean`. Se elimina la
  clave `dark-dragon` salvo que algo la use.

## 2. Archivos de tema
- `styles/themes/crew-dragon.css` con selector `.theme-crew-dragon`: TODOS los tokens que varian por tema (los de color,
  scrim, bordes, texto, acento, estados, pagos, chispas, argumentos de comandos, scrollbar, glitch, overlay, etc.). Los
  valores son los de hoy de `tokens.css`.
- `tokens.css` conserva solo lo que NO varia por tema (z-index raiz, fuentes, radios, easings, `initial` de variables en
  linea) y mantiene en `.suportum-root` un respaldo de los tokens de color con los valores de Crew Dragon, para lo que se
  renderice fuera del div del tema (revisar, por ejemplo, el ChatButton y el lightbox: si cuelgan fuera de
  ThemeProvider, deben resolver bien). Sin duplicar mal: si se demuestra que todo cuelga bajo el div del tema, el respaldo
  puede ser un solo bloque compartido, pero el resultado computado de Crew Dragon es el mismo en ambos casos.
- Las variables derivadas (`--arg-command: var(--color-accent)` y similares) deben declararse en el mismo selector del tema
  que sus fuentes, porque un `var()` se resuelve donde se declara (ya documentado en light-clean.css).
- `light-clean.css` se completa para declarar el MISMO conjunto de tokens que Crew Dragon (hoy le faltan algunos y por eso
  hay overrides sueltos). Mantiene su apariencia actual: no se redisenia.
- Renombrar todas las clases y referencias `theme-dark-dragon` a `theme-crew-dragon` (inputs.css `color-scheme`, reset.css,
  scripts de aislamiento `isolation-run`, `isolation-live-functional.mjs`, `apps/demo/isolation/*`, auditorias y tests).
  `color-scheme` sale del registro o de un token (`--color-scheme-hint` no existe en CSS, usar la regla por clase de tema).
- La clase del div del tema sigue siendo `theme-<id>`.

## 3. Barrido de colores fijos
Hoy hay unos 150 literales de color (hex, rgb, rgba, hsl) en los CSS de componentes y overrides por tema sueltos
(`.theme-light-clean .x { color: #fff }` en wallet, notes, orders, settings, inbox, integrations, filter-panel, dialog,
message-bubble, order-exec, tooltip, lang-sparks, badges...). Tarea:
- Listar todos los literales de color en `styles/**` fuera de `tokens.css` y `themes/*` y en `.tsx/.ts` (por ejemplo
  `AzanoLogo.tsx`, `AppLauncher.tsx` `#FF5A7A`, `SettingsHub.tsx` `#4FC3FF`, `useCaptchaCanvas.ts`, `useSparkBurst.ts`).
- Clasificar cada uno: (a) color de marca/semantico que cambia por tema, va a token; (b) negro/blanco/transparencia de
  efecto que debe seguir igual en todos los temas (sombras, brillos, velos), se deja o se tokeniza como
  `--shadow-*`/`--fx-*` solo si algun tema razonablemente lo necesitaria distinto; (c) paleta de color de nota y
  muestras de familia (`FAMILY_SWATCH`), que son datos del usuario, NO son tema, se dejan.
- Para (a) crear tokens con nombre semantico y de uso (por ejemplo `--color-on-accent` ya existe, `--color-success`,
  `--color-danger`, `--color-asset`, `--color-liability`, `--color-late`, `--color-ink`...), declararlos en
  `crew-dragon.css` (valor exacto de hoy) y en `light-clean.css` (el valor del override actual). Reusar tokens que ya existan
  antes de crear otros; no multiplicar tokens casi iguales.
- Convertir los overrides `.theme-light-clean .x { ... }` que solo cambian un color en un `var(--token)` en la regla base,
  y borrar el override. Los que cambian estructura, mezclas o filtros (por ejemplo `filter` del badge admin, tooltip,
  `app-footer`) pueden quedar como override por tema, pero sin literales: usar tokens.
- Mezclas `color-mix` con colores fijos: sustituir el color fijo por token cuando el color sea de tema.
- Los TS que pintan en canvas o SVG con colores fijos (captcha, chispas, logo) leen el token con `getComputedStyle` (ya hay
  un patron con `FALLBACK_*`), conservando los mismos valores de respaldo.
- Despues del barrido, un tema nuevo se agrega con: 1 archivo `styles/themes/<id>.css` (copia del conjunto de tokens), 1
  import en `globals.css`, 1 entrada en `lib/themes.ts`, 1 etiqueta en i18n. Documentarlo en el README del paquete y en
  este spec.
- Prueba guardian: un test que falla si aparece un literal de color nuevo en `styles/**` fuera de tokens y temas (lista
  blanca explicita de los que se dejaron por la clasificacion (b)/(c)), y que verifica que todos los temas del registro
  declaran el mismo conjunto de tokens (misma lista de custom properties de color). Extender `scripts/audit-css.mjs` si es lo
  natural.

## 4. Compatibilidad
- Prop `theme` del widget acepta `'crew-dragon' | 'light-clean'` y por compatibilidad `'dark-dragon'` (marcado como obsoleto en
  README es y en, CHANGELOG, tipos). Valores guardados en `localStorage` y en el proyecto (`settings.theme`) con el id viejo
  siguen funcionando. Sin migracion en backend: `settings` es un JSON libre (verificar que no hay lista blanca de temas en
  `backend/app`; si la hubiera, aceptar ambos ids).
- README y docs: tabla de temas, `suportum:theme` valores, como agregar un tema.

## Reglas del proyecto
Aislamiento f19 (sin `rem`, sin `@property`, prefijos `suportum-`, nada global), iOS, cero em dash, cero estilo inline salvo
custom properties, atomico. No abrir navegador ni arrancar servidores.

## Pruebas
Registro (ids, `normalizeTheme` con `dark-dragon`, valores raros y nulos), ThemeProvider (lee id viejo y escribe nuevo), prueba
de equivalencia de Crew Dragon (ver arriba), paridad de tokens entre temas, guardian de literales, `noteColor` con el registro.
typecheck, test, build, `node scripts/audit-css.mjs`. Reportar tambien `pnpm smoke:consumer` si corre sin navegador; si necesita
navegador, no correrlo y decirlo.

## Implementacion (resultado)

### Como se agrega un tema
1. Copiar `styles/themes/crew-dragon.css` a `styles/themes/<id>.css`, cambiar el selector a `.theme-<id>` y los valores. El conjunto de
   tokens debe ser el mismo (`tests/themeTokens.test.mts`). Los tokens derivados van en el mismo bloque que sus fuentes.
2. `@import './themes/<id>.css';` en `styles/globals.css`.
3. Entrada en `lib/themes.ts` (`THEMES`, `THEME_IDS`, tipo `ThemeId`).
4. Etiqueta `settings.themes.<id>` en `i18n/en.ts` y `i18n/es.ts`.
Un tema claro copia ademas de `light-clean.css` las reglas de `color-scheme` de los controles nativos (fecha y lista).

### Piezas
- `lib/themes.ts`: registro, `normalizeTheme` (alias `dark-dragon`), `parseTheme` (null si no es un tema) y tipos `ThemeId` y `ThemeInput`.
- `lib/themeStorage.ts`: `resolveInitialTheme` y `storeTheme` (lee el id viejo, escribe el nuevo, respeta `persist`).
- `styles/themes/crew-dragon.css` (con el respaldo en `.suportum-root`) y `styles/themes/light-clean.css`: mismo conjunto de tokens.
- `scripts/theme-equivalence.mjs`: prueba de equivalencia por tema contra una linea base compilada antes del cambio
  (`--snapshot <css>` la guarda, `--baseline <css>` compara). Sustituye cada `var(--token)` por su valor calculado (modelando la herencia
  raiz a div del tema), pliega los overrides del tema, normaliza hex, ceros y espacios y compara regla por regla y el orden.
- Pruebas: `themes`, `themeTokens`, `colorLiterals` (guardian con lista blanca) y `themeEquivalence` (unitarias del comparador; con
  `SUPORTUM_THEME_BASELINE` tambien compara el CSS real).

### Clasificacion del barrido (literales de color en `styles/**` fuera de tokens y temas)
- Antes: 191 literales. (a) pasan a token: 148. (b) se dejan por ser efecto o marca fija: 25 (mascaras `#000` 10, visor de imagenes y anillo
  blanco del selector `#fff` 4, degradado pastel del badge 5, brillo neon de la marca 6). (c) datos del usuario: 18 (rueda cromatica y
  paleta rapida de las notas).
- Tokens nuevos (23): `--color-success`, `--color-danger`, `--color-late`, `--color-text-ok`, `--color-text-caution`,
  `--color-text-over-limit`, `--color-text-tooltip`, `--color-text-on-accent-solid`, `--color-text-on-danger`, `--color-text-on-notify`,
  `--bg-panel-glass`, `--bg-widget`, `--color-grid`, `--spark-footer` y las triadas `--rgb-accent`, `--rgb-active`, `--rgb-cancelled`,
  `--rgb-warning`, `--rgb-menu-danger`, `--rgb-ink`, `--rgb-veil`, `--rgb-shadow`, `--rgb-base`.
- TypeScript: la paleta de notas (`FAMILY_SWATCH`, `QUICK_COLORS`) y los colores de identidad de cada app del launcher (`--app-color`) son
  datos (c); `AzanoLogo` es marca (b); los respaldos de `useSparkBurst` y `useCaptchaCanvas` ya leen el token; el captcha ahora lee
  tambien `--glitch-red` y `--glitch-cyan`; las vistas previas y la superficie de las notas salen del registro.
- Pendiente a proposito: los 7 overrides `.theme-light-clean` que quedan en componentes (tooltip del home, monto del detalle de orden y
  `kind` y `op` de las tarjetas de billetera) dependen de variables locales (`--card-accent`, `--tip-c`) o mezclan colores; no llevan
  literales. Los colores de identidad de cada app no se tokenizaron porque cambiarian la apariencia de `light-clean`.
