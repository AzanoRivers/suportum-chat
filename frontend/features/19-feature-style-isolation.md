# Feature 19: Aislamiento total del widget

Estado: **en curso**. Fases 0 y 1 implementadas (light DOM, sin Shadow DOM). Fases 2 a 5 pendientes.

## 1. Requisito del usuario (literal)

El widget debe funcionar con Tailwind o con CSS puro en la pagina host y "debe contener todo lo necesario para
funcionar de manera aislada SIN INTERVENIR NI SER INTERVENIDO POR NADA de la pagina donde se instale". Entrega por
partes, pero "debes garantizar que al finalizar todo se cumpla todo lo pactado".

## 2. Decisiones (cerradas)

- **Arquitectura final:** Shadow DOM (`mode: 'open'`), host `suportum-chat-host` (elemento desconocido, no custom
  element), `createPortal` al shadow root, CSS inyectado dentro del shadow (`?inline` o string), SSR seguro,
  StrictMode seguro.
- **`rem` a `px`** (base 16). Se acepta el costo de accesibilidad: el widget ya no escala con la preferencia de
  tamano de fuente del navegador.
- **z-index** del widget al maximo practico (2147483647).
- **Alcance:** estilos Y comportamiento (historial `pushState`/`popstate` de OsShell, `localStorage`
  `suportum-theme`, listeners globales, foco, scroll, titulo, clases en body, audio, etc.).
- **Entrega por fases verificables.** El audit y los tests deben impedir regresiones.

## 3. Fases

| Fase | Contenido | Estado |
|---|---|---|
| 0 | Higiene de `@keyframes` (prefijo `suportum-`), regla ERROR en el audit y test de referencias. | Implementada |
| 1 | `rem` a `px` en el build, reset propio acotado (`all: initial` + preflight de Tailwind acotado), la demo deja de depender del preflight. Verificable en light DOM. | Implementada |
| 2 | Shadow root, inyeccion de CSS, fix de `@property --tw-*`. | Pendiente |
| 3 | Helper `lib/domScope.ts` y migracion de handlers (clic fuera con `composedPath`, `activeElement`, `getElementById`, seleccion de texto, teclado). Va junto con la fase 2. | Pendiente |
| 4 | Pagina de prueba hostil `apps/demo/isolation.html`, audit ampliado (sin `rem`, sin `@property`, sin `html/body/:root` sueltos), docs. | Pendiente |
| 5 | Aislamiento de comportamiento (historial, almacenamiento, listeners, efectos globales). | Pendiente |

## 4. Criterios de aceptacion finales

1. Con CSS hostil en el host (`* { all: unset }`, `button { display:none !important }`,
   `html { font-size: 62.5% }`, `div { border: 3px solid red !important }`, `#app button`, `body > div`, clases estilo
   Bootstrap `.badge .btn .modal .tooltip`, `:focus` globales, `font-family`, `direction: rtl`, `text-align: center`,
   `letter-spacing`), el widget se ve y funciona igual.
2. El widget no altera la pagina: ni estilos, ni historial, ni almacenamiento (solo claves propias namespaced), ni
   foco o scroll, ni `document.title`, ni clases del body.
3. Funciona en un host con Tailwind y en uno con CSS puro, sin depender de un reset del host.
4. Cero `rem`, cero `@property`, cero selectores sueltos en el CSS final; todos los keyframes con prefijo; verificado
   por `scripts/audit-css.mjs` y tests.
5. SSR y StrictMode seguros; demo con HMR; build y publicacion npm sin cambios de uso para el integrador (API
   publica intacta).
6. Documentado: este spec, README del paquete y CLAUDE.md.
7. Pruebas visuales del usuario: demo y pagina hostil, iOS Safari si es posible.

## 5. Fase 0: higiene de keyframes (implementada)

Los `@keyframes` comparten namespace global con la pagina host. Los 14 que no llevaban prefijo se renombraron a
`suportum-<nombre>` y se actualizo cada referencia (`animation`, `animation-name`, y el `animationName` que lee
`ConfirmDialog.tsx`). Los pares `-a/-b` de `lang-sparks.css` conservan el sufijo (alternan clases para reiniciar la
animacion).

| Antes | Despues |
|---|---|
| `popover-in` | `suportum-popover-in` |
| `dialog-icon-pulse` | `suportum-dialog-icon-pulse` |
| `dialog-glow-pulse` | `suportum-dialog-glow-pulse` |
| `dialog-fade-in` | `suportum-dialog-fade-in` |
| `app-launcher-grid-flow` | `suportum-app-launcher-grid-flow` |
| `app-lang-spark-a` / `-b` | `suportum-app-lang-spark-a` / `-b` |
| `app-lang-flicker-a` / `-b` | `suportum-app-lang-flicker-a` / `-b` |
| `app-tooltip-on` / `out` / `fade` / `blink` | `suportum-app-tooltip-on` / `out` / `fade` / `blink` |
| `tickets-badge-pop` | `suportum-tickets-badge-pop` |

Las clases CSS (`.popover-in`, `.app-tooltip-*`) NO cambian, solo los nombres de keyframes.

`scripts/audit-css.mjs`:

- `KEYFRAMES_UNPREFIXED` pasa de INFO a **ERROR**.
- Nueva regla **`KEYFRAME_REF_MISSING`** (ERROR): un `animation` / `animation-name` (con o sin `-webkit-`) que
  referencia un keyframe inexistente. Ignora `none/inherit/initial/unset`, keywords de timing/direccion/fill,
  funciones (`cubic-bezier`, `steps`) y `var(...)`.

## 6. Fase 1: `rem` a `px`, reset y herencia (implementada)

### 6.1 `rem` a `px`

- Plugin propio `scripts/postcss-rem-to-px.cjs` (base 16). Convierte `<n>rem` a `<n*16>px` en valores de
  declaraciones (incluidas custom properties como `--spacing` y `--text-*` de `@theme`, y dentro de
  `calc()/min()/max()/clamp()`) y en parametros de `@media`/`@container`/`@supports`. `0rem` queda `0`. Redondea a 3
  decimales. No toca `url(...)`, strings, comentarios ni nombres tipo `--remove`.
- `postcss.config.cjs` (orden): `@tailwindcss/postcss` (genera utilidades y tokens), `rem-to-px` (sobre el CSS ya
  generado), `postcss-prefix-selector`.
- El JS no tiene `rem`: las unicas lecturas con `getComputedStyle` son colores (`--color-accent`).
- Tests: `tests/remToPx.test.mts`.
- `tailwind.css` importa `tailwindcss/utilities` con `source(none)`: Tailwind ya no escanea `tests/` ni `scripts/` (sus textos, como `ease-in` o `@container`, generaban utilidades sueltas en el CSS publicado). Solo cuenta `@source "../**/*.{tsx,ts}"`.

### 6.2 Reset propio (`src/styles/reset.css`)

Importado primero en `tailwind.css`, dentro de `@layer base` (por debajo de componentes y utilidades, asi ninguna
regla del widget es pisada por el reset sin importar la especificidad).

1. **Corte de herencia:** `.suportum-root { all: initial; ... }` seguido de los valores base explicitos (`display:
   block`, `font: 400 16px/1.5 var(--font-ui)`, `color`, `direction: ltr`, `text-align`, `text-transform`,
   `letter-spacing`, `word-spacing`, `text-indent`, `white-space`, `visibility`, `cursor`, `pointer-events`,
   `quotes`, `font-synthesis`, `-webkit-text-size-adjust`, etc.). `all` no toca custom properties ni
   `direction`/`unicode-bidi` (estos dos se fijan a mano). Como `var()` se resuelve en la raiz y el tema es un hijo
   (`.theme-X`), el color de texto se recalcula en el wrapper del tema.
2. **Preflight de Tailwind v4 acotado**, **escrito a mano** (no importado). Razon: el original trae
   `html, :host` y `::file-selector-button`, que el prefijador convierte en selectores muertos
   (`.suportum-root :host`); en la demo no hay prefijado y se aplicaria a toda la pagina (anulando la prueba de que
   el widget es autosuficiente); y usa `--theme()`. Cada selector del reset ya lleva `.suportum-root`. Se omiten las
   reglas de elementos que el widget no usa (`abbr`, `hr`, `table`, `progress`, `summary`, inputs de fecha).

### 6.3 Audit y tests

Nuevas reglas ERROR en `audit-css.mjs`: `RAW_REM_UNIT`, `ROOT_RESET_MISSING`, `ROOT_BASE_VALUES_MISSING`,
`FORM_RESET_MISSING` (reset de `button, input, textarea, select` y `margin` de `*`, acotado a `.suportum-root`). Se
suman a `UNSCOPED_SELECTOR` (ya existia). Tests en `tests/cssScope.test.mts` con CSS sintetico (el test del dist se
omite si no hay dist).

### 6.4 Demo

`apps/demo/src/widget.css` ya no importa `tailwindcss/preflight`. La demo se ve solo con lo que trae el paquete.

### 6.5 Resultados

| Metrica del CSS del dist | Antes | Despues |
|---|---|---|
| Bytes | 184580 | 187668 |
| Unidades `rem` | 246 | 0 |
| `@keyframes` sin prefijo | 14 de 62 | 0 de 62 |
| Selectores sueltos | 0 | 0 |

### 6.6 Que NO queda cubierto (solo lo cierran las fases 2 a 5)

- El reset va en `@layer base`: cualquier regla sin capa del host que apunte a elementos del widget (`button {}`,
  `div {}`, `#app button`, `!important`) gana sobre el reset. En light DOM no hay forma de evitarlo: lo resuelve el
  Shadow DOM (fase 2).
- Reglas del host que apuntan directo a la raiz o a sus hijos (`body > div`, `div { border: ... !important }`).
- Herencia no cubierta por `all` (`zoom` del host, propiedades no estandar sin soporte en `all`).
- `@property --tw-*` globales, el selector muerto `.suportum-root :host` del tema de Tailwind, nombres de clase sin
  prefijo `suportum-` (`.badge`, `.dialog`, `.tooltip` del host podrian chocar hasta tener shadow root).
- Todo el aislamiento de comportamiento (fases 3 y 5): historial, `localStorage`, listeners globales, foco, scroll.
- La demo (Vite + `@tailwindcss/vite`) no pasa por `postcss.config.cjs` del paquete: no aplica prefijado ni
  `rem-to-px`. El dist si. Los tests de dist son la fuente de verdad del CSS publicado.
