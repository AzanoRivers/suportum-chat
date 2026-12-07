# Feature 19: Aislamiento total del widget

Estado: **implementada, pendiente solo de la aprobacion del revisor y del commit**. Todas las fases (0 a 5) estan implementadas, los residuos de fuente y capa superior estan cerrados (seccion 10), la verificacion con sesion iniciada contra un backend real temporal esta hecha (seccion 11) y la ronda de revision (hallazgos M1 a M3: verificador vacuo, `::backdrop` y JavaScript hostil del host) esta corregida (seccion 13). La fase 4 trae paginas de prueba y un runner automatico en Chrome headless (seccion 9). Numeracion: las secciones van en orden (1 a 13); la fase 5 es la seccion 12 y la ronda de revision la 13. Puerta de publicacion recomendada y alcance real de lo medido: 13.8.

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

| Fase | Seccion | Contenido | Estado |
|---|---|---|---|
| 0 | 5 | Higiene de `@keyframes` (prefijo `suportum-`), regla ERROR en el audit y test de referencias. | Implementada |
| 1 | 6 | `rem` a `px` en el build, reset propio acotado (`all: initial` + preflight de Tailwind acotado), la demo deja de depender del preflight. Verificable en light DOM. | Implementada |
| 2 | 8 | Shadow root, inyeccion de CSS, fix de `@property --tw-*`, z-index maximo, SSR/StrictMode, DX de la demo. | Implementada |
| 3 | 7 | Helper `lib/domScope.ts` y migracion de handlers (clic fuera con `composedPath`, `activeElement`, `getElementById`, seleccion de texto, teclado). Va junto con la fase 2. | Implementada |
| 4 | 9 | Paginas de prueba de aislamiento (`apps/demo/isolation/`), verificador en la pagina, runner automatico (`scripts/isolation-run.mjs`), audit ampliado (regla `CUSTOM_PROP_NOT_DEFINED`), docs. | Implementada |
| 5 | 12 | Aislamiento de comportamiento (historial, almacenamiento, listeners, efectos globales). | Implementada |
| Cierre de residuos | 10 | Pila de fuentes solo genericas (se quita `Inter`) y host en la capa superior (Popover API) con respaldo. | Implementada |
| Verificacion con sesion | 11 | Backend real temporal, siembra determinista, recorrido de los tres roles y checks funcionales (`live-*`). | Implementada |
| Ronda de revision | 13 | Hallazgos M1 (verificador vacuo), M2 (`::backdrop`) y M3 (JavaScript hostil del host) y menores. | Implementada |

**Estado final:** todas las fases implementadas, pendiente solo de la aprobacion del revisor y del commit.

## 4. Criterios de aceptacion finales

1. Con CSS hostil en el host (`* { all: unset }`, `button { display:none !important }`,
   `html { font-size: 62.5% }`, `div { border: 3px solid red !important }`, `#app button`, `body > div`, clases estilo
   Bootstrap `.badge .btn .modal .tooltip`, `:focus` globales, `font-family`, `direction: rtl`, `text-align: center`,
   `letter-spacing`), el widget se ve y funciona igual. Incluye un `@font-face` del host que redefina `Inter`, `Roboto`,
   `Arial`... (el widget solo usa palabras clave genericas) y un ancestro del widget con `transform`/`filter`/`contain`/
   `will-change` o contexto de apilamiento bajo (el widget esta en la capa superior del navegador).
2. El widget no altera la pagina: ni estilos, ni historial, ni almacenamiento (solo claves propias namespaced), ni
   foco o scroll, ni `document.title`, ni clases del body.
3. Funciona en un host con Tailwind y en uno con CSS puro, sin depender de un reset del host.
4. Cero `rem`, cero `@property`, cero selectores sueltos en el CSS final; todos los keyframes con prefijo; verificado
   por `scripts/audit-css.mjs` y tests.
5. SSR y StrictMode seguros; demo con HMR; build y publicacion npm sin cambios de uso para el integrador (API
   publica intacta).
6. Documentado: este spec, README del paquete y CLAUDE.md.
7. Pruebas visuales del usuario: demo y pagina hostil, iOS Safari si es posible.
8. Ninguna familia tipografica concreta en el CSS ni en los SVG del widget (`FONT_FAMILY_NAMED` en el audit) y un host en la
   capa superior donde el navegador tenga la Popover API, con respaldo de `z-index` maximo (seccion 10). Verificados por los
   checks `no-font-leak` y `top-layer` y las variantes `inter`, `ancestor`, `ancestor-stack` y `overlay`.
9. Un manejador GLOBAL de JavaScript del sitio en fase de burbuja (atajos de teclado, `preventDefault`, anti-copia, robo de foco,
   bloqueo de scroll) no rompe teclear, pegar, seleccionar texto ni hacer scroll dentro del widget y no se dispara con sus eventos
   (seccion 13). Un manejador en fase de CAPTURA sobre `window` o `document` corre antes que el widget y queda como residuo documentado.
10. Una regla `::backdrop` global de la pagina no tiñe ni desenfoca la pagina cuando el widget esta en la capa superior (seccion 13, M2).
11. Un PASS no puede ser vacuo: el verificador exige por pagina y variante que el CSS y el JavaScript del host esten APLICADOS de verdad
    (check `host-probe-active`, seccion 13, M1).

Que cubre cada criterio, con que check y con que evidencia, esta en cada seccion de verificacion (9.4, 11.6, 13) y en los residuos
declarados (10.5, 11.10 y 13.5): ninguna frase de este documento afirma mas de lo que esas pruebas miden.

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
  `rem-to-px`. El dist si. Los tests de dist son la fuente de verdad del CSS publicado. (Resuelto en la fase 2: ver 8.3.)

## 7. Fase 3: handlers compatibles con Shadow DOM (implementada, activa solo con la fase 2)

Los handlers se migraron sin cambiar la arquitectura: en el DOM normal el comportamiento es identico, y dentro de un
shadow root siguen siendo correctos (alli `e.target` llega retargeteado al host y `document.activeElement` devuelve el
host).

### 7.1 Helper unico: `src/lib/domScope.ts`

Funciones estructurales (sin tipos DOM concretos, sin `throw`), probadas con objetos simulados en
`tests/domScope.test.mts`: `eventPath` (`composedPath()` con respaldo por `parentNode`/`host`), `pathIncludes`,
`pathFindMatch` (reemplaza `closest` sobre `e.target`), `isInsideWidget`, `getScopeRoot` (`.suportum-root` mas cercano,
cruzando shadow roots), `isEventFromScope` (filtro para teclas), `activeElementOf` (usa el `activeElement` del root del
nodo y desciende por shadow roots anidados), `rootNodeOf`, `selectionTextOf`.

### 7.2 Sitios migrados

| Sitio | Cambio |
|---|---|
| `hooks/useMenuDismiss.ts` | Clic fuera con `pathIncludes(eventPath(e), wrap)`. Escape solo con el foco dentro del widget. |
| `molecules/EmojiPicker.tsx` | Idem (clic fuera y Escape). |
| `molecules/MessageBubble.tsx` | Idem (clic fuera, Escape) y seleccion de texto con `selectionTextOf(rootNodeOf(...))`. |
| `organisms/AdminUsers.tsx`, `InboxList.tsx`, `MessageList.tsx` | Deseleccion de tarjeta con `pathFindMatch(eventPath(e), '[data-...-id]')`. |
| `AdminUsers.tsx`, `InboxList.tsx`, `MessageInput.tsx`, `ConfirmDialog.tsx`, `PageSizeMenu.tsx` | `document.activeElement` por `activeElementOf(<nodo del widget>)`. |
| `ConfirmDialog.tsx` | Comparacion con `document.body` por `opener.ownerDocument.body`. |
| `hooks/useHoverTooltip.ts`, `molecules/ImageLightbox.tsx` | Escape solo con el foco dentro del widget. |
| `organisms/SetupWizard.tsx` | `document.getElementById` por busqueda acotada a un ref del propio asistente. |
| `hooks/useVirtualKeyboard.ts` | Elemento activo shadow-aware; solo actua sobre campos dentro del widget y fuera de la vista; desplaza solo ancestros con scroll del widget (ya no `scrollIntoView`, que podia mover la pagina anfitriona). |

Decisiones: los "clic fuera" y las teclas escuchaban en `document` (un clic en la pagina cierra menus). Las teclas se filtran con
`isEventFromScope` en vez de escuchar en la raiz del widget: un listener nativo en la raiz correria antes que el handler React del
contenedor y el `stopPropagation` de `ConfirmDialog` dejaria de proteger a los menus. **Actualizado en la ronda de revision (13.3):**
como el host detiene esos eventos en burbuja, los handlers escuchan ahora con `lib/scopeEvents.ts` (`addScopedListener`): en el shadow
root los eventos del widget (Escape, teclas) y ademas en `document` solo los de la PAGINA (clic fuera). El filtro `isEventFromScope`
se conserva como respaldo para el modo sin shadow. El
visor de imagen toma el foco al abrir (`tabIndex=-1`, sin anillo) para que Escape siga funcionando aunque el clic que lo
abrio fuera sobre un elemento no enfocable. Efecto colateral buscado: un Escape en la pagina (foco fuera del widget) ya no
cierra nada del widget. Un tooltip de hover con el foco en la pagina no se cierra con Escape.

### 7.3 Usos que se dejan sin cambio

- `document.visibilityState` / `visibilitychange` / `document.hidden` (`useCaptcha`, `useCaptchaCanvas`, `useSessionWatch`,
  `useTodayKey`) y `window` `focus` de `useTodayKey`: eventos de la pagina, no dependen de la frontera. Los de
  comportamiento global son de la fase 5.
- `window.visualViewport`, `window.innerWidth/innerHeight` (`MessageBubble`, `InboxCard`, `UserCard`, `PageSizeMenu`),
  `matchMedia`, `window.location.href` / `window.open`, `navigator.clipboard`, `ResizeObserver`, `new Audio`: APIs del
  viewport o de ventana, iguales dentro y fuera del shadow.
- `document.createElement('canvas'|'a')` (`useCaptchaCanvas`, `ImageLightbox`): el `a` se agrega al overlay del widget y
  se retira; el canvas no se inserta en el documento. Crear elementos con `document` es valido para cualquier root.
- `ImageLightbox.legacyCopy` (`execCommand('copy')`): el textarea temporal se crea y se agrega DENTRO del overlay del
  widget (no en `document.body`) y se retira de inmediato. Es seguro.
- `closest('[data-menu-bounds]')` (`InboxCard`, `UserCard`, `PageSizeMenu`) y `canvas.closest('[class*="theme-"]')`:
  parten de un elemento del widget y buscan un ancestro dentro del mismo arbol (sin cruzar la frontera).
- `FloatingWidget`, `OsShell`, `ThemeProvider`, almacenamiento: fase 5.

### 7.4 Verificado en Chrome real y lo que sigue requiriendo ojos

Todo lo siguiente se mide ahora en Chrome con entrada real (seccion 11.6 y 13): menus, deseleccion, emoji picker, foco de dialogos y Tab
atrapado, Escape con el foco en la pagina, visor de imagen, foco al primer campo con error. Lo que NO se mide (sin dispositivo ni
navegador): teclado virtual de iOS sin mover la pagina anfitriona. La lista original, para referencia:

Menus (tarjetas, pagina, mensaje) se cierran con clic fuera y NO con clic interno; deseleccion de tarjetas/mensajes al
tocar fuera pero no al tocarlas; emoji picker (clic fuera y Escape); foco devuelto al cerrar dialogos y Tab atrapado;
Escape con el foco en la pagina no cierra nada; visor de imagen cierra con Escape; teclado virtual en iOS sin mover la
pagina anfitriona; foco al primer campo con error en el asistente de configuracion. Todo con el shadow root de la fase 2.

## 8. Fase 2: Shadow DOM con el CSS adentro (implementada)

### 8.1 Arquitectura del montaje

`SuportumChat` (`templates/FloatingWidget.tsx`) renderiza `<ShadowHost css={WIDGET_CSS}><div class="suportum-root">...providers...</div></ShadowHost>`.

`atoms/ShadowHost.tsx` (atomo: no importa de capas superiores, recibe el CSS por prop):

- Renderiza el elemento host `<suportum-chat-host>` (guion en el nombre, elemento desconocido, NO se registra como custom element).
- En un `useLayoutEffect` crea el shadow root de forma **idempotente** (`el.shadowRoot ?? el.attachShadow({ mode: 'open' })`, dentro de try/catch: StrictMode ejecuta el efecto dos veces y `attachShadow` lanza la segunda), lo guarda en estado y renderiza `createPortal(<><style>{css}</style>{children}</>, shadowRoot)`.
- Es un **portal**, no un segundo `createRoot`: los contextos de React del integrador que envuelven a `SuportumChat` se conservan, y los eventos de React funcionan dentro del shadow (React registra sus listeners en el shadow root del portal).
- **SSR seguro:** el render del servidor emite solo `<suportum-chat-host></suportum-chat-host>` (el portal solo existe tras montar). Sin `window`/`document` en el render.
- **StrictMode seguro:** efecto idempotente, la limpieza solo suelta el estado; el shadow root vive con el elemento.
- Si el navegador no puede crear el shadow root, el contenido se renderiza en el propio host (sin aislamiento, pero funcional) en vez de desaparecer.

### 8.2 Proteccion del elemento host

(La logica sin DOM vive en `lib/hostGuard.ts`: `HOST_PROTECTED_STYLES`, `protectHost`, `ensureShadowRoot` y el escudo de eventos de 13.3; `atoms/ShadowHost.tsx` solo la orquesta.) El host lleva estilo inline con prioridad `important`, fijado con `el.style.setProperty(prop, value, 'important')` desde el efecto (un `style={{}}` de React no puede fijar `!important`, y el inline-important es lo unico que gana al `!important` del sitio, incluso dentro de `@layer`): `all: initial`, `display: block`, `position: static`, `width: 0`, `height: 0`, `overflow: visible`, `contain: none`, `isolation: auto`. Asi el host no crea contexto de apilamiento ni recorta el contenido `position: fixed`. Excepcion explicita a la regla de "cero estilos inline". Respaldo en CSS: la regla `:host { all: initial; display: block; ... }` de `reset.css` (pierde contra el CSS de la pagina, por eso lo importante es el inline).

### 8.3 Inyeccion del CSS (una sola cadena, dos entornos)

El CSS llega al componente como **string**: `lib/widgetCss.ts` hace `import css from '../styles/tailwind.css?inline'`. `src/index.ts` ya no importa `tailwind.css` y `tsup.config.ts` ya no usa `injectStyle`. Nada va a `document.head`.

La unica fuente de verdad es `postcss.config.cjs` (tailwind con `optimize: false` fijo, rem a px, prefijado `.suportum-root`, plugin `--tw-*`) mas un minificado final con esbuild, todo en `scripts/compile-widget-css.cjs` (`compileWidgetCss(file)`, sin `throw`: devuelve `{ ok, css | error }`). El CSS lleva la marca `/*! suportum-widget-css */` que usan `audit-css.mjs` y `ssr-smoke.mjs` para ubicarlo en el bundle.

| Entorno | Mecanismo |
|---|---|
| Build del paquete (tsup) | `scripts/esbuild-plugin-widget-css.cjs` (en `esbuildPlugins`): resuelve `*.css?inline` en un namespace propio y devuelve `export default "<css>"`. El path conserva `?inline` porque los plugins internos de tsup filtran `\.css$` en cualquier namespace y habrian emitido un `dist/index.css`. |
| Dev y build de la demo (Vite) | `scripts/vite-plugin-widget-css.mjs`: intercepta el mismo import (`enforce: 'pre'`, id virtual que NO termina en `.css`) y llama a la misma funcion. El `postcss` de la demo no se toca (no tiene prefijado ni rem a px y aplicarlo al `demo.css` lo prefijaria). |

Alternativa descartada: script de pre-build que genere un modulo TS con el string. Exigia un paso previo, dejaba un archivo generado en el arbol y no servia al dev de la demo.

Hallazgo: `@tailwindcss/postcss` optimiza con lightningcss cuando `NODE_ENV=production` (lo fija `vite build`) y reordena el CSS. Se fijo `optimize: false` y hay un test que compila con `NODE_ENV=production` y exige el mismo resultado. Verificado: el CSS dentro del bundle de `vite build` de la demo es identico byte a byte al del `dist` del paquete (185169 bytes).

**HMR de la demo:** el modulo virtual no se auto-acepta, asi que el cambio sube a `FloatingWidget.tsx` (frontera de React Fast Refresh). `hotUpdate` del plugin invalida el modulo virtual y lo incluye en la actualizacion al cambiar cualquier `.css/.ts/.tsx` de `packages/suportum-chat/src` (Tailwind escanea las clases de los tsx).

**Correccion (HMR roto en Windows):** la afirmacion original de que el HMR estaba verificado era inexacta. Se habia comprobado solo a nivel de mensajes de Vite (un `js-update`), nunca en un navegador, y en la practica no funcionaba: tras editar el paquete el `<style>` del shadow quedaba viejo, incluso tras recargar, hasta reiniciar Vite. Causa raiz: `hotUpdate` comparaba `options.file` (Vite lo entrega con `/`, p. ej. `C:/DevCode/...`) con `PKG_SRC` construido con `path.sep` (`\` en Windows), asi que `startsWith` era siempre falso y el hook salia sin invalidar el modulo virtual. Vite seguia sirviendo el resultado de transformacion en cache (`load` nunca volvia a ejecutarse) y los mensajes `hot updated` de `FloatingWidget.tsx` llegaban pero con el CSS viejo. Ademas el id virtual se partia en dos (uno con `\` y otro con `/`). El test unitario no lo detecto porque usaba `path.join` (rutas nativas). Solucion: el plugin normaliza todo a `/` (`slash()`), el test ahora usa la forma de Vite, y se agrego una comprobacion en navegador real.

**`pnpm hmr:check`** (`scripts/hmr-check.mjs`, verificacion de desarrollo, NO parte de la puerta de publicacion): levanta un Vite propio en un puerto alto libre desde `apps/demo`, abre la demo en Chrome headless propio (CDP, perfil temporal, API a una direccion muerta) y, sin recargar, edita un `.css`, un `.tsx` y un `.ts` del paquete (marcador CSS y clases Tailwind nuevas `bg-[#123456]`) comprobando el `<style>` del shadow, que no hay recarga de pagina, y que tras `Page.reload` el `<style>` sigue con el cambio. Restaura los archivos byte a byte, cierra Chrome y Vite, libera puertos y borra el perfil. Antes de la correccion: 5 de 7 comprobaciones fallaban (`<style>` sin cambio en 10 s). Despues: todas pasan, con el `<style>` actualizado en 0,3 a 0,7 s y sin recarga.

**Demo:** `apps/demo/vite.config.ts` usa el plugin y ya no usa `@tailwindcss/vite`; `src/widget.css` se elimino y `main.tsx` no importa CSS del widget. El build de la demo trae un solo `<link rel="stylesheet">` (el `demo.css` de la pagina, sin una sola regla del widget) y el CSS del widget va dentro del JS.

### 8.4 `--tw-*` sin `@property` (`scripts/postcss-tw-properties.cjs`)

Dentro de un shadow root `@property` se ignora, y el respaldo de Tailwind (`@layer properties { @supports (...) }`) solo se activa en navegadores SIN soporte. El plugin (corre despues del prefijado): (a) quita todos los `@property --tw-*` (cero `@property` en el CSS publicado); (b) reemplaza el bloque condicional por una regla incondicional `.suportum-root, .suportum-root *, ::before, ::after, ::backdrop { --tw-x: <initial-value del @property o initial> }`. Sigue dentro de `@layer properties` (la capa de menor prioridad, declarada primero con `@layer properties;`): fuera de capa ganaria a las utilidades. Una capa no es una condicion. Verificado: 43 `--tw-*` inicializados; toda lectura `var(--tw-x)` sin respaldo (ring, shadow, translate/rotate/skew, space-y, divide, border-style, leading, ring-offset...) encuentra su valor; `--tw-duration` se lee siempre con respaldo. Nada se mueve al `document`. El prefijador ahora deja pasar los selectores con `:host` (el `:root, :host` del tema queda como `.suportum-root, :host`).

### 8.5 z-index

Token `--suportum-z-root: 2147483647` en `tokens.css` (bajo `.suportum-root`). Los tres elementos raiz `position: fixed` lo usan con `z-(--suportum-z-root)`: contenedor flotante y barra minimizada (`FloatingWidget.tsx`) y boton (`ChatButton.tsx`). Los z-index internos (dialogos 35, aviso de sesion 40, tooltip 10, emoji 100, etc.) no cambian: son relativos al contexto de apilamiento del widget. Desde el cierre de residuos (10.2) el z-index maximo es el respaldo para navegadores sin Popover API: el host vive en la capa superior.

### 8.6 IDs y SVG

Los `id` fijos (`aznl-grad`, `login-email`, ...) no se cambian: viven dentro del shadow y no colisionan con la pagina. `aria-labelledby`, `aria-describedby`, `htmlFor`, `<label for>` y los `id` referenciados apuntan a nodos del mismo shadow. `url(#aznl-grad)` se resuelve dentro de la misma raiz.

### 8.7 Validacion automatizada

- `scripts/audit-css.mjs` (el extractor lee el literal JS con la marca, con cualquier comilla y escapes): reglas ERROR nuevas `PROPERTY_AT_RULE`, `TW_PROPS_UNINITIALIZED`, `TW_PROPS_CONDITIONAL`, `HOST_RULE_MISSING`; `RAW_REM_UNIT` y `UNSCOPED_SELECTOR` ya existian (`:host` es el unico selector valido fuera de `.suportum-root`).
- `scripts/ssr-smoke.mjs` (`node scripts/ssr-smoke.mjs` tras `pnpm build`): `renderToString` desde el dist CJS y ESM en Node sin `window`/`document`; exige que el HTML sea exactamente el host vacio. Lo llama `tests/ssrSmoke.test.mts` (se omite sin dist).
- Tests: `tests/twProperties.test.mts` (plugin PostCSS), `tests/widgetCssBuild.test.mts` (cadena, plugin esbuild, plugin Vite, igualdad dev/build, independencia de `NODE_ENV`), `tests/cssScope.test.mts` (reglas nuevas, extractor).

### 8.8 Que cambia para el integrador

Nada en la API: mismos props de `SuportumChat`, `ThemeProvider`, `I18nProvider` y `persist`. Ya no hay CSS que cargar ni dependencia de Tailwind. `ThemeProvider` e `I18nProvider` exportados siguen siendo providers de contexto; fuera de `SuportumChat` su div `.theme-X` no tiene estilos (el CSS vive en el shadow).

### 8.9 Verificacion

Hecho aqui con Chrome headless (pagina de prueba propia, sin tocar la demo del usuario): el host tiene shadow `open` con `<style>` como primer hijo y `.suportum-root` adentro, ninguna regla del widget en `document.styleSheets`, el boton y el panel son `position: fixed` con `z-index: 2147483647`, los `--tw-*` resuelven (`--tw-shadow: 0 0 #0000`), y tras inyectar CSS hostil (`* { all: unset !important }`, `button/input { display: none !important }`, `suportum-chat-host { display: none !important }`, `div { border/background/padding !important }`, `html { font-size: 62.5% }`, `direction: rtl`, `:focus`, `.btn/.modal/...`) la geometria y los estilos calculados de todos los nodos del widget son identicos a los de antes (solo cambia la posicion de la raiz de 0x0 en el flujo de la pagina). Solo se probo la pantalla de error de conexion (sin backend).

Pendiente de ojos del usuario (fase 4, pagina hostil): flujo logueado completo (chat, tickets, ordenes, menus, dialogos, emoji picker, visor de imagen, captcha), foco y teclado dentro del shadow, teclado virtual y safe areas en iOS Safari, Firefox y Safari (`@layer` y `color-mix`), `backdrop-filter` y animaciones dentro del shadow, seleccion de texto y copiar, HMR en el navegador real.

### 8.10 Tamano

| | Antes (fase 1) | Despues |
|---|---|---|
| `dist/index.mjs` | 620613 bytes | 618421 bytes |
| `dist/index.js` | 639809 bytes | 637686 bytes |
| CSS | 187668 bytes (inyectado en el head) | 185169 bytes (string dentro del JS, sin `@property`) |

## 9. Fase 4: paginas de prueba y verificador automatico (implementada)

La fase 2 solo se probo a mano con una pagina desechable. La fase 4 deja la prueba EN EL REPOSITORIO, repetible y con un veredicto
automatico: cuatro paginas, un verificador que corre dentro de cada una y un runner que las recorre en Chrome headless.

### 9.1 Piezas

| Archivo | Que hace |
|---|---|
| `apps/demo/isolation/clean.html` | Pagina LIMPIA sin CSS del host. Referencia de comparacion. |
| `apps/demo/isolation/hostile.html` + `hostile-setup.js` | CSS hostil extremo (todo a la vez) y variables CSS hostiles generadas desde el CSS real del widget. |
| `apps/demo/isolation/host-tailwind.html` + `host-tailwind.src.css` + `host-tailwind-css.js` + `vite-plugin-host-tailwind.mjs` | Host con Tailwind v4 real (preflight, theme y utilidades) generado en local con el mismo `@tailwindcss/postcss` del paquete. El CSS es un archivo virtual (no se versiona). |
| `apps/demo/isolation/host-plain.html` + `host-plain.css` | Host con CSS puro estilo sitio normal. |
| `apps/demo/isolation/instrument.js` | Primer modulo de cada pagina: foto "antes", listeners, historial, WebSocket, backend de prueba, `Math.random` determinista. |
| `apps/demo/isolation/mount.tsx` | Monta el widget como la demo (StrictMode, `SuportumChat`), `apiUrl` falsa y `apiKey` de prueba. |
| `apps/demo/isolation/check.js` | El verificador: escenario, huella, integridad, listeners, panel y `window.__ISOLATION_RESULT__`. |
| `apps/demo/isolation/fingerprint.js`, `compare.js` | Huella y comparacion. `compare.js` es puro (sin DOM): lo usan la pagina y el runner, una sola definicion de "igual". |
| `apps/demo/isolation/host-probe.js` | Sonda del host (M1): mide que el CSS y el JavaScript de la pagina estan aplicados y decide si lo medido coincide con lo esperado (`evaluateHostProbe`, pura: la usan la pagina y el runner). |
| `packages/suportum-chat/scripts/isolation-run.mjs` | Runner: build, servidor estatico, Chrome headless por CDP, tabla y codigo de salida. |
| `packages/suportum-chat/scripts/cdp-input.mjs` | Entrada real por CDP (teclas con texto, ordenes de edicion, `insertText`, raton, rueda, toques) y pixeles de la pantalla; candado del portapapeles. |
| `packages/suportum-chat/scripts/isolation-mutation.mjs` | Prueba de mutacion de la sonda del host (`--mutation-test`). |
| `apps/demo/vite.config.ts` | Entradas multipagina (`build.rollupOptions.input`) y el plugin del host Tailwind. |

Sin dependencias nuevas: el runner habla CDP con el `WebSocket` global de Node 22+ (sin puppeteer ni playwright) y usa `vite`, que ya es
devDependency del paquete.

### 9.2 Las paginas

Todas montan el widget como la demo (`SuportumChat`, `apiUrl` falsa, `apiKey` de prueba, `locale="en"`, tema oscuro por defecto y
`?theme=light` para el claro) y comparten el mismo marcado: un `#root` donde se monta, un elemento enfocable `#host-focus` y un
espaciador `#host-spacer` de 3000 px para tener scroll. La query `?scenario=login|register|error|register-error|connection` deja el
widget en esa vista de forma determinista (el script simula los clics y rellena los campos).

| Escenario | Vista |
|---|---|
| `login` | Formulario de login abierto. |
| `register` | Formulario de registro con el desafio del captcha dibujado (trazos fijos). |
| `error` | Login enviado y rechazado: aviso `AUTH_INVALID_CREDENTIALS`. |
| `register-error` | Registro enviado y rechazado: aviso `CAPTCHA_INVALID` con desafio nuevo. |
| `connection` | Fallo de red al verificar el proyecto: pantalla de error con boton de reintento. |

**Backend de prueba** (`instrument.js` sustituye `window.fetch` y `WebSocket` antes de cargar el bundle): `/projects/verify` responde
`ready`, `/setup/branding` el nombre, `/auth/refresh` 401, `/auth/captcha` un desafio con trazos fijos, `/auth/login` 401
`AUTH_INVALID_CREDENTIALS`, `/auth/register` 400 `CAPTCHA_INVALID` con otro desafio fijo, y todo lo demas 404. Las respuestas salen en
una microtarea. `WebSocket` es un stub que registra el intento y falla sin ruido (el widget deslogueado no debe conectar nada: es un
check). `Math.random` es determinista (semilla fija; el widget lo usa para el ruido del glitch del captcha).

**`hostile.html`** reune lo pedido: `* { all: unset !important }`, `button, input, textarea, select, svg, canvas` ocultos, `div, span, p,
label, form` con borde, fondo, padding, margen, color, `font: 40px/3 serif`, `letter-spacing`, `text-transform`, `text-align`,
`direction: rtl`, `html { font-size: 62.5%; zoom: 1.5 }`, `body` con `font-family`, `line-height` y color, `#root button`, `body > div`,
`[role=button]`, `input[type=text]`, `:focus` y `:focus-visible` con outline, `::before/::after { content: "X" }`, scrollbar y
`::selection`, clases estilo Bootstrap y WordPress (`.btn .badge .modal .tooltip .popover .pagination .dialog .captcha .card .alert
.active .open .hidden .show`, y tambien clases propias del widget como `.glass-panel`, `.lang-btn` o `.view-header`), `animation: none`
y `transition: none` globales, `@font-face` y `font-family` del host, y `@keyframes` del host con los nombres VIEJOS del widget
(`popover-in`, `dialog-fade-in`...) y los nuevos `suportum-*` redefinidos hostilmente. `hostile-setup.js` extrae del CSS compilado del
widget TODAS las custom properties (declaradas o leidas) y las define con valores hostiles en `:root, html, body` (los pedidos:
`--color-accent: red`, `--color-bg-base: lime`, `--color-text-primary: black`, `--spacing: 100px`, `--font-ui: monospace`,
`--font-mono: serif`, `--radius-md: 50px`, `--tw-ring-shadow`, `--tw-shadow`, `--tw-translate-x: 500px`, y el resto con un valor segun
su nombre). Desde la ronda de revision (13) suma una regla `::backdrop` global (`background`, `backdrop-filter: blur(9px)`, `box-shadow`, `border`, `opacity`, `filter`, tambien con `suportum-chat-host::backdrop`) y manejadores globales de JavaScript (13.4). Variantes por query `?hostile=`: `all` (defecto), `css` (solo reglas), `vars` (solo variables y keyframes), `js` (solo los manejadores de JavaScript, en burbuja), `inter`, `ancestor`, `ancestor-stack` y `overlay` (antes residuos, ahora pasan: ver 10.3) y, como residuos, `display-none` y `js-capture` (13.5). En la pagina el `zoom` lleva `!important`: sin eso, `all: unset !important` lo anula y el
zoom no se aplicaria.

### 9.3 Que mide el verificador

Orden: esperar al widget, comprobar el foco, llevarlo al escenario, estabilizar (se esperan las animaciones de entrada, las finitas se
terminan con `Animation.finish()` y las infinitas se congelan en el instante 0, asi la huella no depende del reloj), tomar la HUELLA,
interactuar (enfocar campos, minimizar, restaurar, expandir, contraer, registro, volver, idioma ES y EN, cerrar, abrir, cambiar de tema
re-montando con el otro tema), medir la INTEGRIDAD del host y por ultimo DESMONTAR y comprobar los listeners.

**Huella** (`fingerprint.js`): para cada elemento del shadow root (recursivo, incluidos shadow roots anidados), con `getComputedStyle`:
`display position width height`, margin, padding, border (ancho, estilo y color de los 4 lados), `font-family font-size font-weight
font-style line-height letter-spacing word-spacing text-align direction text-transform text-indent white-space color background-color
background-image opacity visibility z-index box-sizing overflow-x overflow-y transform box-shadow filter backdrop-filter
animation-name transition-property cursor outline-width outline-style outline-color border-top-left-radius pointer-events zoom
content`, mas `content display color width height position` de `::before` y `::after`, el hash del dibujo de cada `canvas` y el
`getBoundingClientRect`. Cada nodo se indexa por una ruta estable: `etiqueta[indice].clases`. La huella completa tiene un hash (cyrb53).

**Normalizacion de la geometria** (documentada tambien en la cabecera de `fingerprint.js`): el rectangulo es RELATIVO al ancla del widget
(el primer elemento `position: fixed`, el panel o el boton), asi que la posicion absoluta en la pagina no cuenta (una pagina hostil puede
mover el host en el flujo). Solo los descendientes del ancla llevan posicion: los ancestros (raiz del widget, contenedor del tema,
`<style>`) viven en el flujo de la pagina y de ellos solo se compara el tamano. Un cuadro de 0 x 0 (`defs`, `stop`, no renderizados) se
normaliza a `[0,0,0,0]`. Los valores se dividen por el zoom efectivo (ancho del ancla entre su `width` calculado) y se redondean a 1
decimal; la tolerancia es 0.06 px, y 1 px si algun zoom efectivo es distinto de 1 (hoy siempre es 1: ver el contrazoom en 9.7). Los
valores de `getComputedStyle` NO se normalizan: cualquier diferencia es una fuga.

**Comparacion**: contra `clean.html` con el mismo escenario y tema. El runner (que pasa `?compare=none`) compara con `compare.js`;
abierta a mano, la pagina carga `clean.html` en un iframe protegido, compara ella misma y pinta el resultado. Cada diferencia es
`{ path, prop, expected, actual }`.

**Integridad del host** (la pagina se fotografia en `instrument.js` ANTES de cargar el bundle del widget, que entra por `import()`
despues de la foto): `document.title`, `history.length`, `location.href` y llamadas a `history.*`; hijos de `document.head`,
`document.styleSheets.length`, `adoptedStyleSheets`; atributos de `html` y `body`; hijos de `body`;
`Object.getOwnPropertyNames(window)` (se ignoran `__isolation*`, `__ISOLATION*`, el hook de React DevTools y los globales de Vite y
React Refresh); `localStorage` solo con claves `suportum:*`, `sessionStorage` y `document.cookie` vacios; el foco; `window.scrollY` (la
pagina arranca scrolleada a 400 px) en 14 momentos; la huella de estilos y geometria de TODOS los elementos de la propia pagina antes y
despues (el widget no la altera); y `EventTarget.prototype.addEventListener/removeEventListener` instrumentados para listar los
listeners sobre `window`, `document`, `body` y `html` que registra el widget (los que React registra al crear la raiz son de la pagina)
y comprobar tras desmontar que no queda ninguno (cero fugas; un `signal` abortado cuenta como retirado) y que el host, el head y las
hojas vuelven a su estado inicial. Se ignoran los `<link rel="modulepreload">` del head (defensa en profundidad): el build de la demo los
desactiva con `build.modulePreload: false` porque, agregados tras la foto "antes", un `<link>` vacio podia mover un salto de linea del
`<head>` que la pagina hostil renderiza como texto y cambiar la altura de `html` sin que el widget interviniera (variante `inter`).

**Resultado**: el panel `#isolation-report` (en su propio shadow root con estilos inline `!important`, legible aun en la pagina hostil)
con la tabla PASS/FAIL por check y las diferencias, y `window.__ISOLATION_RESULT__ = { page, scenario, theme, hostile,
fingerprintHash, checks: [{ id, ok, detail }], diffs: [...], fingerprint, extras }`. `ok: null` significa pendiente (lo resuelve el
runner).

### 9.4 Mapeo de checks a criterios de aceptacion (seccion 4)

| Check (id estable) | Criterio | Que comprueba |
|---|---|---|
| `host-css-no-effect` | 1 | `hostile.html` (all, css): huella identica a `clean.html`. |
| `host-vars-no-effect` | 1 | `hostile.html` (all, vars): idem con variables CSS y keyframes hostiles. |
| `widget-no-leak-styles` | 2 | Los elementos de la pagina y sus hojas no cambian con el widget montado. |
| `no-history` | 2 | Historial, `location.href`, cero llamadas a `history.*`. |
| `no-storage-foreign` | 2 | Solo claves `suportum:*`, sin `sessionStorage` ni cookies. |
| `no-globals` | 2 | Sin propiedades nuevas en `window`. |
| `no-head-changes` | 2 | Titulo, head, hojas, atributos de `html` y `body`, hijos de `body`. |
| `no-focus-steal` | 2 | El foco de la pagina sigue donde estaba tras montar. |
| `no-scroll-change` | 2 | `scrollY` intacto al abrir, enfocar campos, minimizar, expandir, etc. |
| `listeners-cleaned` | 2 y 5 | Todos los listeners globales del widget retirados al desmontar. |
| `no-font-leak` | 1 | La fuente calculada de todos los nodos es una pila generica y, midiendo texto, no usa la que el host redefine con `@font-face` (10.1). |
| `top-layer` | 1 | Host en `:popover-open` y 0 x 0, `elementFromPoint` y clic real sobre lanzador y panel pese a un `fixed` hostil o un ancestro con contexto de apilamiento, `fixed` anclado al viewport, reafirmado, popover y dialogo del sitio, re-montaje (10.2). |
| `host-probe-active` | todos | El CSS y el JavaScript de cada pagina estan APLICADOS de verdad (M1, 13.1): sin esto un PASS seria vacuo. Lo reevalua el runner. |
| `top-layer-backdrop` | 1 y 10 | El `::backdrop` del host es transparente y sin filtro, y el pixel de la pagina es el mismo con y sin el widget en la capa superior (M2, 13.2). |
| `host-js-isolation` | 9 | Teclear, flechas, `insertText`, copiar, cortar, pegar, Tab, Escape, seleccion y rueda con entrada real dentro del widget, con los manejadores hostiles instalados; ningun manejador del sitio ve eventos del widget (M3, 13.3). |
| `works-with-tailwind-host` | 3 | `host-tailwind.html`: huella identica a `clean.html`. |
| `works-with-plain-host` | 3 | `host-plain.html`: huella identica a `clean.html`. |

Checks extra (ademas de los tres de la ronda de revision): `scenario-reached` (el escenario y las interacciones se ejecutaron), `no-network-leak` (cero `WebSocket` deslogueado),
`self-test` (dos cargas de `clean.html` dan la misma huella: el verificador es determinista). Los criterios 4 (audit) y 5 (SSR) los
cubren `audit-css.mjs`, `ssr-smoke.mjs` y los tests. Los checks que no aplican a una pagina salen PASS con "no aplica".

### 9.5 Como correrlo

```powershell
cd frontend\packages\suportum-chat
node scripts\isolation-run.mjs                       # build temporal de la demo + servidor propio + Chrome headless
node scripts\isolation-run.mjs --dist ..\..\apps\demo\dist
node scripts\isolation-run.mjs --base-url http://localhost:<puerto-alto>   # contra un servidor ya levantado
node scripts\isolation-run.mjs --pages hostile,clean --scenarios login --themes dark --screenshots .\shots --verbose
node scripts\isolation-run.mjs --residue             # suma los residuos documentados, que DEBEN fallar (ancestro con display none y manejadores en captura, ver 10.5 y 13.5)
node scripts\isolation-run.mjs --mutation-test       # vacia el CSS del host en una copia temporal: la sonda debe hacer fallar al runner (13.1)
```

Nota: el ejemplo de `--base-url` usa un marcador. NO apuntes el runner a los puertos de tu entorno (5173 de la demo, 8001 del backend): usa un `vite` propio en un puerto alto libre.

El runner construye la demo con `vite build` en una carpeta temporal (o usa `--dist`), levanta un servidor estatico en un puerto alto
libre asignado por el sistema (nunca el 5173 ni el 8001), lanza Chrome headless con un perfil temporal y `--remote-debugging-port=0`,
abre cada pagina en un contexto de navegador nuevo (storage limpio) con viewport 1280 x 800, y sale con codigo 1 si falla algun check.
Cierra Chrome y el servidor aunque haya un error y comprueba que los puertos quedan libres. Chrome se busca en `CHROME_PATH`, Program
Files y rutas de Linux y macOS. Duracion: unos 2 minutos y medio con 4 paginas en paralelo (`--jobs`). Abierta a mano en el servidor
de desarrollo de la demo, cada pagina muestra su informe: `/isolation/hostile.html?scenario=register&theme=light`.

### 9.6 Resultados de la corrida

Chrome 157 headless. Todas las paginas PASS (resultados finales tras el cierre de residuos en 10.4; las variantes `inter` y `ancestor` ya no son residuos).

| Pagina (tema oscuro y claro) | login | register | error | register-error | connection |
|---|---|---|---|---|---|
| `clean` (referencia) | PASS PASS | PASS PASS | PASS PASS | PASS PASS | PASS PASS |
| `hostile` | PASS PASS | PASS PASS | PASS PASS | PASS PASS | PASS PASS |
| `host-tailwind` | PASS PASS | PASS PASS | PASS PASS | PASS PASS | PASS PASS |
| `host-plain` | PASS PASS | PASS PASS | PASS PASS | PASS PASS | PASS PASS |

| Otras ejecuciones | Resultado | Diferencias de huella |
|---|---|---|
| `hostile?hostile=css` (login, oscuro) | PASS | 0 |
| `hostile?hostile=vars` (login, oscuro) | PASS | 0 |
| `clean` repetida (5 escenarios, oscuro): autoprueba | PASS | 0 |
| `hostile?hostile=inter` (antes residuo, ver 10) | PASS | 0 (antes 51) |
| `hostile?hostile=ancestor` (antes residuo, ver 10) | PASS | 0 |

Las huellas coinciden por pares: mismo hash en `clean`, `hostile`, `host-tailwind` y `host-plain` para cada escenario y tema (el hash
incluye el zoom efectivo, que es 1 en todas). Pruebas de que el verificador no es vacuo: el host de Tailwind se aplica de verdad
(`body` con `oklch(0.208 ...)`, `h1` de 36 px), el hostil tambien (`h1` de 10 px por el 62.5%, `direction: rtl`, zoom 1.5, el CSS
completo se pinta como texto de la pagina) y antes de las correcciones de 9.7 las mismas paginas fallaban (zoom, `direction`, orden de
la foto "antes"); las dos variantes de residuo fallan como se espera.

### 9.7 Fugas encontradas y como se corrigieron

| Fuga | Direccion | Correccion |
|---|---|---|
| `html { zoom: 1.5 }` escalaba el widget entero (el panel de 600 px salia de la pantalla): el `zoom` de CSS es multiplicativo y `all: initial` en el host no lo cancela. | host hacia widget | `lib/hostZoom.ts` (con `tests/hostZoom.test.mts`): `ShadowHost` calcula el producto del `zoom` calculado de los ancestros y fija en el host `zoom: 1 / producto` con `!important`, al montar y en `resize` (el listener se retira al desmontar). El zoom efectivo del widget queda en 1. |
| `direction: rtl` de la pagina llegaba al host y a lo que cuelga del shadow root fuera de `.suportum-root` (el `<style>`): `all` no toca `direction` ni `unicode-bidi`. | host hacia widget | `direction: ltr` y `unicode-bidi: normal` en los estilos protegidos del host (`ShadowHost.tsx`) y en la regla `:host` de `reset.css`. Sin efecto visible (el `<style>` no se renderiza), pero cierra la via de herencia. |
| 21 custom properties que el CSS lee y que el codigo fija en linea (`--tc-bg`, `--app-color`, `--tip-x`, `--lb-x`, `--glitch-shift`, `--feedback-out-ms`...) no estaban declaradas en el CSS: si la pagina definia una con el mismo nombre en `:root`, el widget la leia (con respaldo, el respaldo no se usaba). | host hacia widget | Se declaran `initial` en `.suportum-root` (`styles/tokens.css`). `initial` las deja sin valor y corta la herencia; el estilo en linea del elemento, mas cercano, sigue ganando. El audit lo exige (9.10). La huella no lo detectaba porque el widget siempre las fija en linea donde las usa, pero era una puerta abierta. |
| Artefactos del propio verificador (no del paquete): el `<style>` hostil se agregaba despues de la foto "antes"; los `<link rel=modulepreload>` de Vite; el foco movido por el propio test; la posicion de la raiz en el flujo; los cuadros de 0 x 0. | verificador | Carga ordenada por `import()` con `await` antes de la foto, `build.modulePreload: false` en la demo (y filtro de `modulepreload`), el foco se devuelve a la pagina antes de medirla y la normalizacion de 9.3. |

Cambios al paquete en esta fase: `src/atoms/ShadowHost.tsx`, `src/lib/hostZoom.ts` (nuevo), `src/styles/reset.css`,
`src/styles/tokens.css`, `scripts/audit-css.mjs`.

### 9.8 Residuos conocidos (actualizado: ver seccion 10)

Los dos residuos principales de esta fase se cerraron despues con decision del usuario (seccion 10). Estado:

- **`@font-face` del host con la misma familia que usa el widget (`Inter`): cerrado** (10.1). El widget solo usa palabras clave genericas y `?hostile=inter` pasa (antes 51 diferencias).
- **Un ancestro del host con `transform`, `filter`, `perspective`, `contain` o `will-change`: cerrado** (10.2). El host esta en la capa superior y `?hostile=ancestor` pasa.
- **Contextos de apilamiento de ancestros: cerrado** (10.2). `?hostile=ancestor-stack` y `?hostile=overlay` pasan.
- **Ancestro con `display: none`**: sigue siendo imposible (10.5). `?hostile=display-none` con `--residue`.
- **`::before` y `::after` del propio elemento host** (`*::before { content: "X" }` de la pagina): el host mide 0 x 0, pero un `content` sobre sus pseudo-elementos se pintaria en el flujo de la pagina (en la pagina hostil se ve como una `X` suelta). Son estilos de la pagina sobre su propio elemento, no tocan al widget.
- **Preferencias del usuario ajenas a la pagina** (zoom del navegador, `prefers-reduced-motion`, `prefers-color-scheme`, escala de fuente del sistema): llegan al widget por diseno, igual que a cualquier pagina.
- **Efectos de la capa superior** (popover y dialogo del sitio abiertos despues, navegadores sin la API): ver 10.2 y 10.5.

### 9.9 Que NO se pudo cubrir

- **Flujos con sesion iniciada**: CERRADO en la seccion 11 (`node scripts/isolation-run.mjs --live`): backend real temporal, siembra determinista, todas las apps de los tres roles medidas nodo a nodo (24 de 24 recorridos, 0 diferencias) y 44 checks funcionales con Socket.IO real. Esa pasada encontro y corrigio una fuga real (`ui-monospace`, 11.8). Lo que sigue sin cubrirse esta en 11.10.
- **Safari, iOS Safari y Firefox**: el runner usa Chrome. `@layer`, `color-mix`, `zoom` (Firefox lo soporta desde la 126), el teclado
  virtual y las areas seguras requieren un dispositivo.
- **Teclado virtual dentro del shadow**: no medible sin dispositivo. El foco por teclado (Tab, Escape con el foco en la pagina, teclear,
  portapapeles) SI se mide ahora en Chrome con entrada real (13.3 y el check `live-input-isolation`); en la fase 3 solo se habia probado con
  objetos simulados.
- **Apariencia fina** (sombras, glow, backdrop-filter, animaciones en curso): se comparan los valores calculados y la geometria; como se
  PINTAN esos efectos se ve con ojos (capturas con `--screenshots`).
- **HMR** de la demo: no se reverifico en esta fase (si se comprobo que las paginas de aislamiento cargan en el servidor de desarrollo).

### 9.10 Audit: `CUSTOM_PROP_NOT_DEFINED`

`scripts/audit-css.mjs` (regla ERROR, con tests sinteticos en `tests/cssScope.test.mts`): detecta `var(--x)` SIN valor de respaldo cuyo
`--x` no este declarado en ningun sitio del CSS del widget (las `--tw-*` se excluyen: ya las inicializa `postcss-tw-properties` y las
cubre `TW_PROPS_UNINITIALIZED`), porque ese token se heredaria de la pagina host. Regla hermana ERROR `CUSTOM_PROP_FALLBACK_INHERITS`:
`var(--x, valor)` con `--x` sin declarar, porque el respaldo solo vale si la pagina NO declara la variable. Basta declarar `--x:
initial` bajo `.suportum-root`. Antes de la correccion de 9.7 las reglas senalaban 21 variables.

### 9.11 Totales

`pnpm typecheck` sin errores, `pnpm test` 620 pruebas (613 mas 3 de `hostZoom` y 4 de la regla nueva), `pnpm build` y
`node scripts/audit-css.mjs` sin hallazgos ERROR (CSS 185653 bytes), `node scripts/ssr-smoke.mjs` OK en CJS y ESM y
`node scripts/isolation-run.mjs` sin fallos. Totales tras el cierre de residuos: ver 10.7.

## 10. Cierre de residuos: `Inter` y capa superior (implementada)

Decisiones cerradas del usuario sobre los dos residuos conocidos de 9.8 (fuente `Inter` y ancestros con `transform`, `filter`, `contain`, `will-change`, `perspective` o contexto de apilamiento). Los dos pasan ahora el verificador.

### 10.1 Fuente: solo palabras clave genericas

**Problema.** Las fuentes declaradas con `@font-face` en el documento son visibles dentro de un shadow root. Si el widget nombra una familia (`Inter`) y el host la redefine, el widget usa la del host. Un `@font-face` dentro del shadow root no se registra en ningun navegador, asi que no hay forma de fijar la fuente desde el widget.

**Decision.** El widget no nombra ninguna familia que el host pueda redefinir. Ni siquiera `Segoe UI`, `Roboto` o `Helvetica Neue` sirven: un `@font-face` del host tambien puede llamarse asi. La unica pila inmune es la de palabras clave genericas, porque un `@font-face` no puede redefinirlas (con el nombre sin comillas es invalido, y con comillas define un nombre de familia, no la palabra clave; la pagina hostil lo prueba con `"sans-serif"`, `"system-ui"`, `"monospace"`...).

| Variable | Antes | Despues |
|---|---|---|
| `--font-ui` | `'Inter', system-ui, sans-serif` | `system-ui, ui-sans-serif, sans-serif` |
| `--font-mono` | `'JetBrains Mono', 'Fira Code', monospace` | `monospace` (solo la palabra clave real: `ui-monospace` NO es palabra clave en Chrome fuera de Apple, ver 11.8) |

Justificacion del orden: `system-ui` es la fuente de interfaz del sistema (Segoe UI en Windows, San Francisco en macOS e iOS, Roboto en Android, la del escritorio en Linux), la que el visitante ya ve en todo el sistema. `ui-sans-serif` es respaldo para navegadores sin `system-ui`, y `sans-serif` es el respaldo final garantizado. Para monoespaciada, solo `monospace`: `ui-monospace` NO sirve, porque en Chrome fuera de Apple es un nombre de familia y un `@font-face "ui-monospace"` del host lo redefine (fuga hallada y medida en 11.8; la recomendacion de usarlo de la primera version de este apartado se retira). Visualmente es aceptable: casi nadie tenia `Inter` instalada, asi que en la practica el widget ya se veia con la fuente del sistema. **Cambio visual:** donde alguien tenia `Inter` (o `JetBrains Mono`) instalada, el widget pasa a la fuente del sistema, con metricas ligeramente distintas (anchos de texto). No hay cambio para quien no la tenia. No se descarga ninguna fuente.

**Sitios revisados** (grep de `font-family`, `font:`, `Inter`, `Roboto`, `Segoe`, `Helvetica`, `Arial`, `Menlo`, `Consolas`, `ctx.font`, `fontFamily`):

| Sitio | Cambio |
|---|---|
| `styles/tokens.css` | `--font-ui` y `--font-mono` genericas. |
| `styles/tailwind.css` | `@theme { --font-sans, --font-mono }` genericas: el tema por defecto de Tailwind traia `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace` y la utilidad `font-mono` lo emitia. |
| `styles/molecules/tooltip.css`, `styles/organisms/tickets.css` | Listas con `SFMono-Regular`, `Menlo`, `Consolas` sustituidas por `var(--font-mono)`. |
| `atoms/AzanoLogo.tsx`, `assets/azanolabs-logo.svg` | `fontFamily="Inter, system-ui, sans-serif"` sustituido por `system-ui, ui-sans-serif, sans-serif` (SVG). |
| `hooks/useCaptchaCanvas`, `lib/captchaDraw` | No usan `ctx.font` (solo trazos). Sin cambio. |
| `reset.css` | `font: 400 16px/1.5 var(--font-ui)`, `code, kbd, samp, pre` con `var(--font-mono)`. Sin cambio. |

**Audit.** Nueva regla ERROR `FONT_FAMILY_NAMED` (`scripts/audit-css.mjs`, con `namedFontFamilies` y `GENERIC_FONT_FAMILIES` exportadas): toda declaracion `font-family`, la parte de familia de `font:` y toda custom property `--font-*` / `--*font-family` debe usar solo la lista blanca `system-ui, ui-sans-serif, sans-serif, monospace` (`ui-monospace` ya no esta: es ERROR; mas `var(--font-*)`, que se revisa en su propia declaracion, y los valores CSS-wide `inherit`, `initial`, `unset`, `revert`, `revert-layer`). Un nombre concreto, una palabra clave entre comillas o una familia en el respaldo de `var(--x, Arial)` es ERROR. El codigo fuente (SVG `fontFamily`, `ctx.font`) lo vigila `tests/fontFamilies.test.mts`. Pruebas sinteticas en `tests/cssScope.test.mts`.

**Verificador.** Check `no-font-leak` (en todas las paginas): (a) la fuente calculada de TODOS los nodos del widget es una de las dos pilas genericas; (b) midiendo texto real con sondas dentro del shadow, la pila de la interfaz NO mide como la fuente del host. La pagina hostil redefine con `@font-face` (todas apuntan a `Courier New`) `Inter`, `Roboto`, `Segoe UI`, `Arial`, `Helvetica`, `Helvetica Neue`, `SF Pro Text`, `JetBrains Mono`, `Fira Code`, `Menlo`, `Consolas`, `SFMono-Regular`, `Liberation Mono`, `Noto Sans`, `Ubuntu`, `Open Sans` y, entre comillas, `sans-serif`, `system-ui`, `ui-sans-serif`, `monospace`, `ui-monospace`. Para que el PASS no sea vacuo, el check exige que un control con `Inter`, `Roboto`, `"Segoe UI"`, `Arial` y `Helvetica` mida como Courier New (el `@font-face` del host se aplico de verdad): 186 px la interfaz del widget contra 460.88 px la fuente del host. Ademas, la huella (`font-family` y la geometria de los 163 nodos) es identica a la de `clean.html`. Prueba de que el check muerde: con `--font-ui: 'Inter', system-ui, sans-serif` temporalmente, `no-font-leak` falla en todas las paginas hostiles ("la pila de la interfaz mide como la fuente del host (460.88px = Courier New)").

### 10.2 Capa superior (Popover API) con respaldo

**Problema.** Un ancestro del host con `transform`, `filter`, `perspective`, `contain` o `will-change` cambia el bloque contenedor de los descendientes `position: fixed` (el widget se posicionaba y hacia scroll relativo a ese ancestro), y un contexto de apilamiento ancestro (`z-index`, `opacity`, `isolation`) puede quedar por debajo de un hermano posterior aunque el widget tenga `z-index: 2147483647`.

**Decision.** El host `suportum-chat-host` se promueve a la capa superior del navegador. Un elemento de la capa superior se pinta sobre todo el documento, sin importar los ancestros, y su bloque contenedor es el viewport: los `position: fixed` de su shadow se anclan al viewport y los efectos del ancestro (`transform`, `filter`, `opacity`, `overflow`, `contain`) no lo alcanzan.

**Implementacion.**

- `lib/topLayer.ts` (nuevo, sin React ni tipos DOM concretos, sin `throw`): `supportsTopLayer` (deteccion de caracteristica: `showPopover` y `hidePopover` son funciones), `isInTopLayer` (`matches(':popover-open')` con try/catch), `promoteToTopLayer` (`popover = 'manual'`, comprueba `:popover-open` antes para no lanzar `InvalidStateError` en el doble efecto de StrictMode, `showPopover()` dentro de try/catch, devuelve false si no hay API, el host no esta conectado o falla), `demoteFromTopLayer` (`hidePopover()` solo si esta abierto) y `reassertTopLayer` (`hidePopover(); showPopover()`). Pruebas en `tests/topLayer.test.mts` (objetos simulados, 7 pruebas).
- `atoms/ShadowHost.tsx`: en el `useLayoutEffect` llama a `promoteToTopLayer(el)` junto a `protectHost` y `applyCounterZoom`, y en la limpieza a `demoteFromTopLayer(el)`. Seguro en SSR (el efecto solo corre en el cliente), en StrictMode (idempotente) y en el re-montaje (el efecto vuelve a mostrar el host). `popover="manual"`: sin cierre por clic fuera (light dismiss), sin cierre con Escape y sin foco automatico.
- Respaldo: sin la API, o si `showPopover()` falla, queda el `z-index` maximo (`--suportum-z-root`, 8.5) como antes. El audit y el verificador lo aceptan ("no aplica").
- Estilos del user agent para `[popover]` (`position: fixed`, `inset: 0`, `margin: auto`, `border: solid`, `padding: 0.25em`, `background: Canvas`, `color: CanvasText`, `overflow: auto`, `width` y `height: fit-content`): `all: initial` con `!important` inline ya los anula, y se agregan de forma explicita `inset: auto`, `margin: 0`, `padding: 0`, `border: 0`, `background: transparent`, `max-width: none`, `max-height: none` a `HOST_PROTECTED_STYLES`. El check `top-layer` mide en Chrome real que el host mide 0 x 0, sin borde, relleno, margen ni fondo, con `display: block` y `overflow: visible`. La regla `:host` de `reset.css` (`all: initial`, `position: static`...) sigue como respaldo y no hizo falta `:host(:popover-open)` (para el `::backdrop` ver 13.2).
- `atoms/TopLayerContext.ts` (nuevo): `ShadowHost` expone `reassert` y `SuportumChatInner` (`templates/FloatingWidget.tsx`) lo llama en `handleOpen`.

**Reafirmar la posicion al abrir (decision).** Si el sitio abre despues su propio popover o dialogo no modal, ese queda encima del widget (la pila de la capa superior es por orden de apertura). Se decidio llamar a `hidePopover(); showPopover()` solo cuando el usuario abre el widget desde el lanzador (`handleOpen`), nunca mientras escribe ni al restaurar. Es un solo turno sin pintado intermedio (`display` del host esta fijado en `block !important`, asi que el host no desaparece del arbol de cajas) y no mueve el foco (lo cubre `no-focus-steal` y el clic real sobre `#login-email`). Coste cero, beneficio real: un popover del sitio ya abierto deja de tapar al widget. Medido: con un popover manual del sitio cubriendo el viewport, el widget cerrado queda debajo (residuo aceptado) y al abrirlo recupera el primer plano.

**Efectos secundarios y su estado.**

| | Efecto | Estado |
|---|---|---|
| (a) | Un `<dialog>.showModal()` o popover que el sitio abra DESPUES queda encima del widget en la pila. Un modal del sitio deja al widget inerte mientras esta abierto (comportamiento estandar del navegador para todo lo que queda fuera del modal) y recupera el foco al cerrarse. | Residuo aceptado, medido por el verificador (`siteTopLayerProbe`). Un popover no modal se supera reafirmando al abrir. |
| (b) | Los hijos del host (dentro del shadow) no heredan los estilos `[popover]` del user agent: solo el elemento con el atributo. | Verificado (huella identica, host 0 x 0). |
| (c) | El host en la capa superior tiene un `::backdrop`. Sin estilos de la pagina es transparente, pero un `::backdrop { background; backdrop-filter }` GLOBAL de la pagina se aplica a ese pseudo-elemento y tiñe y desenfoca TODA la pagina (un estilo inline del host no alcanza a los pseudo-elementos). | RESUELTO en la ronda de revision (13.2): la regla `:host::backdrop` dentro del shadow, con `!important`, lo neutraliza (un `!important` del arbol interno vence al del externo). Medido en Chrome con `getComputedStyle` y con pixeles. |
| (d) | `document.querySelector(':popover-open')` de la pagina encuentra al host del widget. El widget no usa otros atributos globales ni abre mas popovers. | Verificado: `:popover-open` devuelve solo el host y ninguno tras desmontar. Es inevitable si se usa la API. |
| (e) | React desconecta y reconecta el host (StrictMode, re-montaje del widget). | El efecto vuelve a promoverlo: el verificador remonta el widget (cambio de tema) y comprueba el host nuevo. |
| (f) | `inert` y foco dentro del widget. | Verificado con clic real: `#login-email` recibe el foco dentro del host de la capa superior. El `inert` del propio widget (`Collapse`, `SlideStack`, dialogos) es por subarbol del shadow y no depende de la capa superior; el verificador mide ademas el `inert` que impone un `<dialog>` modal del sitio. |
| (g) | `hostZoom` (zoom inverso de ancestros). | Se calcula sobre `parentElement`/`getComputedStyle().zoom`, que no cambian con la capa superior. Con `html { zoom: 1.5 }` el zoom efectivo sigue en 1 y la huella es identica (`hostile` en todos los escenarios). |

**Verificador.** Check `top-layer` (en todas las paginas, con el runner): (1) el host esta en `:popover-open`, es `popover="manual"` y mide 0 x 0 sin borde, relleno, margen ni fondo; (2) `document.elementFromPoint` en el centro del lanzador devuelve el host (el widget esta encima), y dentro del shadow devuelve el boton; (3) los `position: fixed` miden desde el viewport su `right`, `bottom`, `left` y `top` calculados (con un ancestro con `transform: translate(50px, 50px)` y `filter` sin capa superior fallaba: `right: calculado 24, medido -14`); (4) **clic real** (CDP `Input.dispatchMouseEvent`, hit-testing de verdad, no `el.click()`) sobre el lanzador abre el widget, y otro sobre `#login-email` (o el panel) le da el foco; (5) un popover manual del sitio abierto despues queda encima (residuo aceptado) y al abrir el widget recupera el primer plano; (6) un `<dialog>` modal del sitio deja al widget inerte y debajo, y al cerrarlo el foco funciona; (7) tras re-montar el host nuevo esta en la capa superior y `:popover-open` devuelve solo ese host; (8) tras desmontar no queda ningun popover abierto. Sin la API en el navegador, el check sale PASS "no aplica". Sin el runner (pagina abierta a mano) los clics reales se omiten y el resto se mide igual.

Prueba de que el check muerde: con `promoteToTopLayer` forzado a devolver `false` temporalmente fallan `ancestor` (el scroll de la pagina pasa de 400 a 5610, el widget queda en el flujo y `elementFromPoint` devuelve `nada`), `ancestor-stack` y `overlay` (`elementFromPoint` devuelve `div#host-cover`, "el clic real sobre el lanzador no abrio el widget"), y se rompe la huella.

### 10.3 Variantes y paginas nuevas del verificador

`?hostile=` en `hostile.html` (todas corren ahora en la corrida normal salvo los residuos `display-none` y `js-capture`):

| Variante | Que hace | Resultado |
|---|---|---|
| `css`, `vars` | Solo reglas, solo variables y keyframes. | PASS |
| `inter` | `@font-face` de `Inter` (ademas del bloque de nombres del CSS hostil). Antes residuo. | PASS |
| `ancestor` | `#root` con `transform: translate(50px, 50px)`, `filter`, `contain: layout paint`, `will-change`, `perspective`, `opacity`, `overflow: hidden`. Antes residuo. | PASS |
| `ancestor-stack` | `#root` con `position: relative; z-index: 1; isolation: isolate; opacity: .95` y un `div#host-cover` hermano posterior `position: fixed` con `z-index: 2147483647` que cubre el viewport. | PASS |
| `overlay` | Solo el `div#host-cover` de la pagina (fixed, z-index maximo) sobre el widget. | PASS |
| `js` | Solo los manejadores globales de JavaScript hostiles, en burbuja (13.4). | PASS |
| `js-capture` | Los mismos manejadores en fase de CAPTURA sobre `window`. Solo con `--residue`. | RESIDUO (esperado: falla `host-js-isolation`, 13.5) |
| `display-none` | `#root { display: none }`. Solo con `--residue`. | RESIDUO (esperado) |

En `ancestor-stack` y `overlay` el clic real sobre el lanzador y sobre el panel pasan por encima del `div#host-cover`: el widget gana por estar en la capa superior.

El runner pasa `?runner=1`, y atiende `window.__ISOLATION_MOUSE__` con `Input.dispatchMouseEvent` (mover, pulsar, soltar). Efectos de usar el raton real en el verificador: tras un clic real Chrome deja de tratar el `focus()` por script como `:focus-visible`, asi que el anillo de `#host-focus` (elemento de prueba de la pagina) cambia por la modalidad de entrada del navegador y se ignora solo ese anillo en la comparacion de la pagina (`check.js`, `compareHost`). El raton se aparta a (2, 2) antes de la huella para que ningun `:hover` la contamine. `fingerprint.js` anade `id` a los nodos de la pagina.

### 10.4 Resultados de la corrida

Chrome 157.0.8103.79 headless. `node scripts/isolation-run.mjs` (corrida normal): **51 de 51 paginas PASS**, 0 diferencias de huella. `node scripts/isolation-run.mjs --residue`: las mismas 51 mas `hostile?display-none`, que falla como se espera (RESIDUO).

| Pagina (tema oscuro y claro) | login | register | error | register-error | connection |
|---|---|---|---|---|---|
| `clean` (referencia) | PASS PASS | PASS PASS | PASS PASS | PASS PASS | PASS PASS |
| `hostile` | PASS PASS | PASS PASS | PASS PASS | PASS PASS | PASS PASS |
| `host-tailwind` | PASS PASS | PASS PASS | PASS PASS | PASS PASS | PASS PASS |
| `host-plain` | PASS PASS | PASS PASS | PASS PASS | PASS PASS | PASS PASS |

| Variante (login, oscuro) | Resultado | Diferencias de huella |
|---|---|---|
| `hostile?hostile=css` | PASS | 0 |
| `hostile?hostile=vars` | PASS | 0 |
| `hostile?hostile=inter` | PASS (antes residuo) | 0 (antes 51) |
| `hostile?hostile=ancestor` | PASS (antes residuo) | 0 |
| `hostile?hostile=ancestor-stack` | PASS (nueva) | 0 |
| `hostile?hostile=overlay` | PASS (nueva) | 0 |
| `hostile?hostile=display-none` (solo `--residue`) | RESIDUO: falla `no-font-leak`, `top-layer` y `host-css-no-effect` (el widget no se renderiza) | 346 |
| `clean` repetida (5 escenarios, oscuro): autoprueba | PASS | 0 |

Las huellas coinciden por pares como antes (mismo hash en las cuatro paginas y en todas las variantes para cada escenario y tema, por ejemplo `095ae129def8b7` en login oscuro) y `no-font-leak` y `top-layer` pasan en todas. Detalle medido en `hostile?ancestor`: `no-font-leak`: "163 nodos, solo pilas genericas; el host redefine Inter, Roboto, Segoe UI, Arial y Helvetica como Courier New (460.88px) y el widget mide 186px"; `top-layer`: "fixed anclado al viewport; clic real abre el widget; clic real enfoca #login-email; un popover del sitio abierto despues queda encima del widget (residuo aceptado); al abrir, el widget recupera el primer plano (reafirmado); un <dialog> modal del sitio abierto despues deja al widget inerte y debajo; al cerrarlo el foco funciona de nuevo (residuo aceptado, estandar); re-montaje: el host nuevo vuelve a la capa superior".

Capturas con `--screenshots` (revisadas a ojo): en `ancestor` el widget queda anclado abajo a la derecha del viewport pese al `translate(50px, 50px)` del ancestro; en `overlay` el widget se pinta por encima de la cortina magenta de la pagina que cubre el viewport; no se ve ningun cuadro, borde ni fondo del host.

**Fugas encontradas en esta tarea y como se corrigieron** (todas del verificador, ninguna del paquete):

| Hallazgo | Correccion |
|---|---|
| `position: fixed no se ancla al viewport (right: calculado 24, medido 39)` en la pagina limpia: `window.innerWidth` incluye la barra de desplazamiento (15 px) y `right` se mide desde la zona visible. | Se mide con `visualViewport.width` y `height`. |
| El anillo de foco de `#host-focus` cambiaba tras los clics reales (Chrome deja de tratar `focus()` por script como `:focus-visible` cuando la ultima interaccion fue con el raton). | Se ignora solo el `outline-*` de ese elemento de prueba cuando hubo raton real (10.3). |
| El `<dialog>` de la sonda del popover del sitio, en la pagina hostil (`* { all: unset }` lo deja en linea), hacia que `showModal()` desplazara la pagina de 400 a 0. | La sonda se posiciona `fixed` fuera del flujo con estilo en linea `!important`. |

### 10.5 Residuos finales

Lo que sigue siendo imposible o es por diseno, y por que:

- **Ancestro del host con `display: none`** (o `visibility: hidden` en un ancestro, `content-visibility: hidden`): el host no se renderiza y, con el, nada de su shadow. La capa superior no cambia eso: un elemento dentro de un subarbol `display: none` no genera cajas. `?hostile=display-none` (con `--residue`) lo prueba y falla como se espera. Si el sitio oculta el nodo donde monta el widget, el widget no se ve.
- **`@font-face` con el nombre de una palabra clave generica**: no aplica. Sin comillas es invalido y con comillas define un nombre que el widget no usa (probado en la pagina hostil).
- **Popover y dialogo del sitio abiertos despues** (efecto (a)): quedan encima del widget hasta que el usuario lo abre de nuevo; un `<dialog>.showModal()` lo deja inerte mientras esta abierto. Es el modelo estandar de la capa superior. Si el sitio necesita otro orden debe abrir su elemento antes de montar el widget.
- **`::before` y `::after` del propio elemento host** (`*::before { content: "X" }`): el host mide 0 x 0 y un `content` sobre sus pseudo-elementos se pintaria en el flujo de la pagina (en la pagina hostil se ve una `X` suelta). Sin cambio, estilos de la pagina sobre su propio elemento.
- **Navegadores sin Popover API** (Chrome y Edge anteriores a 114, Firefox anterior a 125, Safari anterior a 17): vuelve el comportamiento anterior (respaldo `z-index` maximo) con los residuos de ancestros con `transform`/`filter`/contexto de apilamiento. Recomendacion al integrador en esos navegadores: montar el widget bajo un nodo sin esas propiedades (por ejemplo directamente bajo `body`).
- **Preferencias del usuario ajenas a la pagina** (zoom del navegador, `prefers-reduced-motion`, `prefers-color-scheme`, escala de fuente del sistema): llegan al widget por diseno.

### 10.6 Que no se pudo cubrir

- Safari, iOS Safari y Firefox (el runner usa Chrome): la capa superior y `popover="manual"` en `hidePopover`/`showPopover` consecutivos, el teclado virtual de iOS dentro de un elemento de la capa superior y `system-ui` en cada plataforma requieren dispositivo.
- Navegadores sin la Popover API: el respaldo es el comportamiento anterior y se probo solo con la API desactivada de forma simulada (pruebas con objetos simulados, `tests/topLayer.test.mts`), no en un navegador real antiguo.
- Los flujos con sesion iniciada se midieron despues, ver seccion 11.

### 10.7 Totales

`pnpm typecheck` sin errores. `pnpm test`: 630 pruebas (620 anteriores mas 7 de `topLayer`, 2 de `FONT_FAMILY_NAMED` y 1 de `fontFamilies`). `pnpm build` y `node scripts/audit-css.mjs` sin hallazgos ERROR (CSS 185483 bytes, 0 fuentes concretas). `node scripts/ssr-smoke.mjs` OK en CJS y ESM (el servidor sigue emitiendo solo el host vacio: la capa superior se activa en el efecto del cliente). `node scripts/isolation-run.mjs` 51 de 51 PASS y con `--residue` solo `display-none` como residuo.

## 11. Verificacion con sesion iniciada (implementada, cierra 9.9)

Los flujos con sesion (chat, Soporte, tickets, pedidos, usuarios, buzon, ajustes, menus, dialogos, emoji, visor, Socket.IO) se miden ahora contra un backend REAL temporal, en Chrome real, con eventos reales por CDP.

### 11.1 Como correrlo

```powershell
cd frontend\packages\suportum-chat
node scripts\isolation-run.mjs --live                    # 24 recorridos (3 roles x 4 paginas x 2 temas) + 4 ejecuciones funcionales
node scripts\isolation-run.mjs --live --roles admin --pages hostile,clean --themes dark --screenshots .\shots
node scripts\isolation-run.mjs --live --no-functional    # solo huellas
node scripts\isolation-run.mjs --live --no-walk --pages hostile,clean --verbose   # solo checks funcionales (ids live-*), con tiempos
node scripts\isolation-run.mjs --live --base-url http://127.0.0.1:<puerto>        # contra un `vite` propio (nunca el 5173)
```

Duracion: unos 20 minutos (cada recorrido son 17 a 29 estados con esperas para que las animaciones terminen; hay un backend por recorrido). Sale con codigo 1 si hay una diferencia de huella, un estado no alcanzado, un check fallido, errores de consola o un puerto ocupado. Archivos: `scripts/isolation-live-seed.py` (siembra), `scripts/isolation-live.mjs` (entorno, backend, pagina CDP, recorrido, informe), `scripts/isolation-live-functional.mjs` (checks `live-*`), `apps/demo/isolation/live.js` (medidas dentro de la pagina), `instrument.js` y `mount.tsx` (modo live).

### 11.2 Seguridad del entorno (no negociable)

- El backend temporal NUNCA usa `backend/.env`, `backend/data/suportum.db`, `backend/uploads`, el puerto 8001 ni el 5173. Se lanza con el Python de `backend/.venv` (`python -m uvicorn app.main:socket_app --app-dir backend`, sin `--reload`) con `cwd` en una carpeta temporal SIN `.env` (mas estricto que `cwd=backend/`: pydantic ni siquiera abre el `.env` del usuario) y con un entorno minimo (solo `SystemRoot`, `PATH`, `TEMP`: nada del entorno del usuario).
- Variables explicitas que mandan sobre cualquier dotenv: `DATABASE_URL` y `UPLOAD_DIR` en la carpeta temporal, `SECRET_KEY` aleatoria por corrida, `ENVIRONMENT=development`, `PORT` alto libre (18011 en adelante, nunca 8001 ni 5173), `CORS_ORIGINS` con el origen de la demo, `MESSAGE_RETENTION_DAYS=36500` (la limpieza no borra la siembra), limites de login altos, `AWS_SES_*` EN BLANCO (el validador de `config.py` los convierte en `None`: `ses_enabled()` es falso y no se crea ningun cliente de correo).
- Verificacion ANTES de arrancar (`verifyEnvironment`): un script importa `app.config.settings` con ese entorno y comprueba que `DATABASE_URL` y `UPLOAD_DIR` resuelven dentro de la carpeta temporal y no dentro de `backend/data` ni `backend/uploads`, que `ses_enabled()` es falso y que el puerto no esta reservado. Si algo falla el runner aborta sin arrancar nada. La siembra repite la comprobacion y aborta por su cuenta.
- Cada recorrido copia la base sembrada a su propia carpeta y arranca su propio backend (determinismo: lo que un recorrido cambia, como leer un chat directo, no afecta al siguiente). Al terminar se mata el arbol de ESE proceso por PID (`taskkill /T /F`), se comprueba que el puerto queda libre y el runner borra la carpeta temporal. Cuentas y contrasenas de prueba (`iso-admin`, `iso-agent`, `iso-client`) se generan en cada corrida con `crypto.randomBytes`; nunca se imprimen.
- Correo: ningun flujo usado (login, mensajes, tickets) envia correo, y SES esta desactivado de todos modos. No se ejecuta registro ni setup.

### 11.3 Siembra determinista

`scripts/isolation-live-seed.py` aplica las migraciones reales (`run_migrations`), borra el proyecto de siembra (cascada) y lo recrea con ids `uuid5` y marcas de tiempo fijas (idempotente: misma orden, mismos datos; los hashes bcrypt tienen sal aleatoria pero no se ven). Contenido: un proyecto con `api_key` fija y dominio `127.0.0.1`; 33 usuarios (admin, dos agentes, cliente, uno inactivo, uno bloqueado, uno con bloqueo temporal y 26 `member-NN`); 75 mensajes de General en 5 dias (texto largo y corto, emojis, mensajes de los tres roles, dos imagenes WebP generadas con Pillow, mas de una pagina de historial); 45 tickets en los 8 estados (el filtro por defecto muestra 30, asi hay pagina 2), con respuestas de staff y marcas de estado; 12 pedidos en los 5 estados; 17 chats directos (abiertos, cerrados, con no leidos, con un usuario inactivo y uno bloqueado, uno oculto, uno con ultima imagen). Tiempo congelado en el navegador 30 minutos despues de la ultima marca (`2026-11-20T11:54:41Z`).

### 11.4 Modo live de las paginas

`?live=<apiUrl>&apiKey=<key>&user=<rol>&now=<ISO>` en cualquiera de las 4 paginas: `instrument.js` NO sustituye `fetch` ni `WebSocket` (red real). Si congela `Date.now` y `new Date()` en `now` (los textos relativos y los separadores de fecha son identicos entre paginas), mantiene `Math.random` determinista y cuenta `setTimeout` y `setInterval` (solo para medir fugas al desmontar). `mount.tsx` monta con la apiUrl y apiKey reales. En lugar de `check.js` se carga `live.js`, que expone `window.__live` con medidas (localizar elementos del shadow, huella con `fingerprint.js`, foto de la pagina, listeners, desmontaje); el que conduce es el runner. Chrome corre con `TZ=UTC` y `Emulation.setTimezoneOverride`/`setLocaleOverride` (UTC, en-US), asi la hora local es la misma. Los checks se publican en `window.__ISOLATION_RESULT__.checks` (ids `live-*`) y el runner los lee de vuelta.

### 11.5 Estados fingerprinteados por rol

Login REAL (clic real en el lanzador, `Input.insertText` en `#login-email` y `#login-password`, clic real en Enviar). Antes de cada huella el raton se aparta a (2, 2), se espera, se terminan las animaciones finitas, se congelan las infinitas en 0, se esperan las imagenes y se toma la huella (mismas reglas de `fingerprint.js` y `compare.js`) mas un hash del texto visible. Cada estado verifica ademas que se alcanzo (selector de control). Comprobado por rol: el escritorio ofrece exactamente su lista de apps (admin: General, Support, Tickets, Orders, Users, Inbox, Settings; agent: General, Support, Tickets, Orders, Inbox, Profile; client: General, Support, Orders, Inbox, Profile; mas Sign Out).

| Estado | admin | agent | client |
|---|---|---|---|
| `launcher-closed`, `home`, `home-tooltip` (hover real 800 ms), `home-lang-sparks` (clic real en ES, huella a los 0 ms) | si | si | si |
| `chat-general`, `chat-emoji-picker`, `chat-general-scrolled` (rueda real) | si | si | si |
| `chat-message-menu`, `chat-delete-dialog` (solo roles que pueden borrar) | si | no | no |
| `chat-image-viewer` | si | si | si |
| `support-home`, `support-form`, `support-chat` (si hay chats propios) | si | si | si |
| `tickets-list`, `tickets-filters`, `tickets-search`, `tickets-size-menu`, `tickets-page2`, `ticket-detail` | si | si | no |
| `orders`, `order-detail` | si | si | `orders` |
| `users-list`, `users-card-menu`, `users-deactivate-dialog` | si | no | no |
| `inbox-list`, `inbox-start-menu`, `inbox-chat-open`, `inbox-chat-closed`, `inbox-delete-dialog` | si | parcial (sin chat cerrado ni menu de inicio si no aplica) | parcial |
| `settings` / `profile` | settings | profile | profile |

Totales por recorrido: admin 29 estados, agent 23, client 17. Aviso de sesion vencida: se provoca con una respuesta 401 a la proxima peticion de la API (`__live.expireSession`, unico uso de un `fetch` envuelto, solo en ese check) y se verifica funcionalmente (11.6), no por huella.

### 11.6 Verificaciones funcionales (checks `live-*`)

Corren en `hostile` y `clean`, tema oscuro y claro (4 ejecuciones, cada una con un backend, dos usuarios con Socket.IO real: A admin y B client, y una tercera pagina tactil). 46 checks por ejecucion: **45 medidos mas 1 no medible** (`live-virtual-keyboard`, que sale con estado `N/M` y NO cuenta como PASS: antes era un PASS fijo).

| Id (prefijo `live-`) | Que prueba |
|---|---|
| `login`, `login-second-user`, `apps-by-role` | Login real por CDP de los dos usuarios; cada rol ve su lista de apps. |
| `page-focus`, `page-focus-moves-inside` | (l) Tras montar, la pagina conserva el foco en su `#host-focus`; al abrir con un clic real el widget no enfoca ningun campo por su cuenta; un clic dentro del widget lleva el foco al campo del shadow. Aclaracion: el clic real sobre el lanzador mueve el foco de forma NATIVA (cualquier boton enfocable lo hace), eso no cuenta como robo. |
| `scroll-stable` | (m) `scrollY` de la pagina igual (400) en 13 muestras: abrir, enfocar, login, navegar por apps, teclear, menus, dialogos. |
| `send-message`, `composer-clears`, `realtime-delivery`, `unread-indicator`, `unread-cleared`, `realtime-reply` | (e) A escribe con `insertText` y Enter real; B, en el escritorio, ve el punto de no leido sobre General, recibe el mensaje en vivo y el punto se apaga al abrirlo; B responde y A ve el punto. |
| `draft-per-room` | (e) El borrador de General se conserva al ir a un chat directo y volver; la otra sala empieza vacia. |
| `text-selection` | (f) Clic simple alterna la seleccion de la burbuja; arrastrar para seleccionar texto selecciona y NO alterna la burbuja (`selectionTextOf`). |
| `emoji-insert`, `outside-click-emoji`, `escape-emoji` | (g) y (a) El emoji se inserta en el campo del shadow; clic dentro no cierra, fuera si; Escape cierra. |
| `outside-click-message-menu`, `escape-message-menu`, `outside-click-card-menu`, `outside-click-size-menu`, `escape-size-menu` | (a) y (c) Clic dentro (en el relleno del menu, hit-test real) no lo cierra; clic fuera si; Escape con el foco en el widget cierra. |
| `escape-page-focus-ignored` | (c) Con el foco en un elemento de la PAGINA, Escape no cierra el menu del widget. |
| `dialog-focus`, `dialog-trap`, `dialog-escape`, `dialog-focus-return`, `dialog-inert`, `dialog-inert-released` | (d) ConfirmDialog: foco inicial en Cancelar; Tab y Shift+Tab quedan dentro; Escape cancela; el foco vuelve a la lista; el resto queda `inert` mientras esta abierto y se libera al cerrar. |
| `image-viewer` | (h) Abre, mide la imagen, tiene sus 3 botones, Escape cierra. El visor no tiene control de zoom propio: el "zoom" es la apertura animada desde la miniatura. |
| `tickets-search-filters-pagination`, `users-search-filters-pagination`, `inbox-filters` | (i) Busqueda flotante (foco al abrir, filtra, limpiar restaura), filtros plegables (Pending), pagina 2 con otra primera tarjeta; en Buzon, el filtro cambia el conteo. |
| `selection-touch` | (b) Con toques reales (`Input.dispatchTouchEvent`): la tarjeta y el mensaje se seleccionan al tocar, siguen seleccionados al tocar su menu o chevron y se deseleccionan al tocar fuera. |
| `session-expired-notice`, `session-expired-ok` | (j) Con un 401 aparece el aviso, el foco entra en Ok y Ok lo cierra y vuelve al login. |
| `history-storage`, `no-globals` | (n) Tras navegar por todas las apps: `history.length` y `location.href` iguales, cero llamadas a `history.*`, `localStorage` solo `suportum:*`, `sessionStorage` y `document.cookie` vacios (el refresh token es HttpOnly de otro origen), `window` sin propiedades nuevas. |
| `listeners-cleaned`, `unmount-clean` | (o) Tras desmontar con sesion: 0 listeners del widget sobre window/document (4 tipos, 14 registros durante el montaje), host fuera del documento, sin popover abierto. |
| `sockets-closed`, `timers-cleaned` | (p) El WebSocket al backend (Network.webSocketClosed por CDP) se cierra, 0 peticiones nuevas en 3,5 s y 0 `setInterval` vivos. No se rastrean los `setTimeout` unicos uno a uno. |
| `theme` | (q) Clase `theme-crew-dragon` o `theme-light-clean` y color de texto contrario al fondo; todo el recorrido se repite en los dos temas. |
| `virtual-keyboard` | (k) NO medible sin dispositivo: sale `N/M` (no medible), no cuenta como PASS ni como FAIL. |
| `host-probe-active` | (M1) El CSS y el JavaScript de la pagina estan aplicados de verdad (13.1). |
| `input-isolation` | (M3) En el compositor y el chat de General, con los manejadores hostiles: teclear `a b/c` con texto, flechas, `insertText`, copiar, cortar y pegar, Tab, Escape, seleccion por arrastre de una burbuja, rueda sobre el chat; la pagina no se mueve y ningun manejador del sitio dispara (13.3). |

### 11.7 Normalizaciones, exclusiones y limites

- Se comparan los mismos valores calculados y la misma geometria que en 9.3 (con la misma normalizacion): 0 diferencias exigidas. Nada se ignora salvo lo no determinista: animaciones (se terminan o se congelan, se comparan estados finales), la hora local (UTC), el tiempo (congelado), el parpadeo del cursor (no es un valor calculado) y `Math.random` (determinista).
- Tiempo: `Date` esta congelado en la pagina, no en el servidor; los mensajes que se envian en vivo salen con la fecha real y solo se miden en checks funcionales, nunca por huella.
- Teclado virtual de iOS y Android: no medible (sin dispositivo; `N/M`). Safari, iOS Safari y Firefox: no cubiertos (Chrome 157). La emulacion tactil de Chrome no cambia `(hover: hover)`; se comprobo en la pagina tactil que `canHover` es falso y los toques se envian con `Input.dispatchTouchEvent`.
- La pagina de desarrollo (`vite` propio) agrega un WebSocket y un `setInterval` de HMR: `sockets-closed` mira solo los WebSocket al puerto del backend y `timers-cleaned` descarta los intervalos de `@vite/client`. En la corrida con build no existen.
- Los efectos de `html { zoom: 1.5 }` ya estaban neutralizados (9.7); en esta pasada no aparecieron diferencias nuevas por zoom.

### 11.8 Fugas halladas y corregidas

| Fuga | Direccion | Correccion |
|---|---|---|
| `ui-monospace` NO es una palabra clave generica en Chrome fuera de Apple: se trata como un nombre de familia, y el `@font-face "ui-monospace"` de la pagina hostil (a Courier New) reemplazaba la fuente mono del widget (tooltips, titulos glitch de los dialogos, el contador del formulario de Soporte, el tipo de pedido). 11 diferencias en `home-tooltip`, 7 por dialogo, 2 en Soporte, 24 y 27 en Pedidos. Antes no se veia porque las pantallas deslogueadas no usan la fuente mono. Se reprodujo aislado con una pagina de prueba: `@font-face "monospace"` no afecta a `monospace`, `@font-face "ui-monospace"` si afecta a `ui-monospace`. | host hacia widget | `--font-mono: monospace` (solo la palabra clave real) en `styles/tokens.css` y `styles/tailwind.css`. `ui-monospace` se quita de la lista blanca del audit (ahora es ERROR, con pruebas en `tests/cssScope.test.mts` y `tests/fontFamilies.test.mts`) y de las pilas que acepta `check.js`. Corrige lo dicho en 10.1: `ui-monospace` no es inmune. |

Artefactos de la prueba corregidos (no del paquete): el selector de la pantalla de chat cerrado (`.chat-composer-notice`), el segundo clic sobre el boton de emojis (el boton abre y cierra el selector en mousedown y click, se cierra con Escape), la comprobacion de `inert` (el panel de detalle oculto de una lista es inerte por diseno: se compara contra la linea base), la medicion del tema, el filtro de WebSocket de HMR, y la definicion de `live-page-focus` (el foco nativo del clic en el lanzador no es robo).

### 11.9 Resultados

Chrome 157 headless, build real de la demo, `node scripts\isolation-run.mjs --live`: **24 de 24 recorridos sin fallos, 0 diferencias de huella** en todos los estados de los tres roles, las cuatro paginas y los dos temas (`hostile`, `host-tailwind` y `host-plain` identicas a `clean`); **44 de 44 checks funcionales PASS** en `hostile` y `clean`, oscuro y claro; sin errores de consola; puertos del backend y de Chrome libres al cerrar; carpeta temporal borrada. `node scripts\isolation-run.mjs` (sin `--live`): 51 de 51. `pnpm typecheck` sin errores, `pnpm test` 630 de 630, `pnpm build`, `node scripts\audit-css.mjs` (sin hallazgos ERROR) y `node scripts\ssr-smoke.mjs` OK.

### 11.10 Que sigue sin cubrirse

Safari, iOS Safari, Firefox; teclado virtual (`N/M`); el efecto por defecto de `touchmove` (bloqueo de scroll tactil: solo se mide que el evento no llega al sitio, no el scroll real con un dedo); composicion de IME (`compositionstart/update/end`: se detienen igual que el resto pero no hay IME en el navegador de prueba); manejadores del sitio en fase de captura sobre `window` o `document` (residuo, 13.5); el arbol de React del integrador (los manejadores de React en ancestros reciben los eventos sinteticos del portal, 13.5); el estado de chispas depende de que la huella se tome antes de 500 ms (dos corridas completas sin parpadeos); sesiones largas con refresco automatico del token (el token de prueba dura 4 horas); HMR; registro de cuentas y setup con backend real (usan captcha y limites propios, y el flujo de setup envia correo).

## 12. Fase 5: comportamiento (implementada)

Decision del usuario: el widget no interviene ni es intervenido por la pagina host, tambien en comportamiento.

### 12.1 Tabla de efectos auditados

| Archivo:linea (antes) | Tipo | Decision | Estado |
|---|---|---|---|
| `templates/OsShell.tsx:60,73,91` | `history.pushState` / `history.back` | Eliminado. La navegacion "atras" es estado interno (`lib/backNav.ts` + `useBackHandler`). | Eliminado |
| `templates/OsShell.tsx:79` | `window popstate` | Eliminado, sin listener. El atras fisico de Android sale de la pagina como en cualquier sitio. | Eliminado |
| `providers/ThemeProvider.tsx:33,43` | `localStorage` (`suportum-theme`) | Via `safeStorage`, clave `suportum:theme`, migra la antigua una vez. Solo escribe cuando el usuario cambia el tema. | Acotado |
| `i18n/index.tsx:56,66` | `localStorage` (`suportum-locale`) | Via `safeStorage`, clave `suportum:locale`, migra la antigua una vez. Solo escribe cuando el usuario cambia el idioma. | Acotado |
| `lib/pagination.ts:74-91` | `localStorage` (`suportum:pageSize`) | Via `safeStorage`. Los stores ya no leen al importar el modulo: `store/hydratePrefs.ts` aplica el valor al montar. | Acotado |
| `lib/safeStorage.ts` (nuevo) | Unico acceso a storage | Prefijo `suportum:` obligatorio, try/catch, resultados controlados, `setPersistence(false)` apaga lecturas y escrituras. Prop `persist` en `SuportumChat`. | Nuevo |
| `store/*` | zustand `persist` | No existe. Tokens y estado en memoria. | Verificado |
| (todo `src/`) | `sessionStorage`, `indexedDB`, `document.cookie`, service workers | No se usan. El refresh cookie lo pone el backend (httpOnly). | Verificado |
| `hooks/useCaptcha.ts:174`, `useSessionWatch.ts:91`, `useTodayKey.ts:37` | `document visibilitychange` | Lectura pasiva, se limpia al desmontar. Se mantiene. | Mantenido |
| `hooks/useTodayKey.ts:38` | `window focus` | Lectura pasiva, se limpia. Se mantiene. | Mantenido |
| `hooks/useVirtualKeyboard.ts:11` | `visualViewport resize` | Lectura pasiva, se limpia. Fase 3 (otro agente). | Fase 3 |
| `useMenuDismiss`, `useHoverTooltip`, `EmojiPicker`, `MessageBubble`, `MessageList`, `AdminUsers`, `InboxList`, `ImageLightbox` | `document pointerdown/mousedown/keydown/scroll` | Listeners temporales (solo con el menu abierto), se limpian. Ninguno hace `preventDefault`/`stopPropagation` sobre eventos de la pagina. Migracion a `composedPath` en fase 3. | Fase 3 |
| `lib/captchaApi.ts:53` | `AbortSignal abort` | Listener sobre una senal propia, se limpia. | Mantenido |
| (todo `src/`) | `document.title`, `body.style`/clases, `documentElement`, favicon, `<link>`/`<meta>`, scroll lock, `window.scrollTo/By` | No se usan. Los `scrollTo`/`scrollTop` son sobre contenedores propios del widget. | Verificado |
| `molecules/*`, `organisms/*` (`.focus()`) | Foco | Todos responden a una accion del usuario dentro del widget (abrir menu, cerrar dialogo, error de formulario). Ninguno roba el foco al montar. `SupportRequestForm autoFocus` solo existe al abrir el formulario. | Mantenido |
| `molecules/ImageLightbox.tsx:151,165` | `window.open(href, '_blank', 'noopener,noreferrer')` | `noreferrer` agregado en la fase 2. | Resuelto |
| `templates/WidgetShell.tsx:35` | `<a target="_blank">` | Lleva `rel="noopener noreferrer"`. | Verificado |
| (todo `src/`) | `alert/confirm/prompt`, `console.*`, `Notification`, `navigator.vibrate`, `postMessage`, `dispatchEvent`, globales en `window` | No existen. | Verificado |
| `lib/chatAlert.ts:12` | `Audio` | Un `HTMLAudioElement` perezoso (no se agrega al DOM, sin `AudioContext`). Solo suena con el widget minimizado y sesion activa; si el navegador bloquea el autoplay, `play()` rechaza y devuelve `false`. | Mantenido |
| `lib/api.ts`, `lib/socket.ts`, `hooks/useAutoRefreshOnMount.ts`, `useSessionWatch.ts`, `useSessionVerifier.ts`, `useProjectBrandingPublic.ts` | Red | Solo `apiUrl` configurada (`fetch` y `io(apiUrl/apiKey)`). Cabeceras: `Content-Type` y `Authorization` del propio widget. Sin datos del host. | Verificado |
| `styles/tokens.css:63` | `--font-ui: 'Inter', system-ui` | Solo nombre de familia: no hay `@font-face` ni `@import` remoto, no se descarga nada. Si el host tiene Inter, la usa. | Reemplazado en el cierre de residuos (10.1): solo palabras clave genericas |
| (todo `src/`) | CDN, scripts, estilos o fuentes de terceros | Ninguno. | Verificado |

### 12.2 IDs fijos en el DOM (para la fase 2)

En light DOM pueden colisionar con la pagina. Con Shadow DOM (fase 2) dejan de colisionar.

`aznl-grad` (`atoms/AzanoLogo.tsx:20`, referenciado por `url(#aznl-grad)`), `support-subject`, `login-email`,
`login-password`, `register-email`, `register-username`, `register-password`, `session-notice-body`, `order-details`,
`ban-days`, `ban-reason`, `setup-project-name`, `setup-logo-file`, `setup-admin-email`, `setup-admin-username`,
`setup-admin-password`. `SetupWizard` busca varios con `document.getElementById` (fase 3).

### 12.3 Navegacion sin historial

`lib/backNav.ts` expone `resolveBackAction(hasActiveApp, hasInnerHandler)`: `inner` (cierra el nivel interno de la app con
el manejador que registra `useBackHandler`), `launcher` (vuelve al launcher) o `none`. `OsShell` no usa `pushState`,
`back()` ni `popstate`. Efecto aceptado: en Android el boton atras del sistema ya no cierra el modo ventana, navega la
pagina host.

### 12.4 Almacenamiento

Claves finales: `suportum:theme`, `suportum:locale`, `suportum:pageSize`. Las claves antiguas `suportum-theme` y
`suportum-locale` se leen una vez, se copian a la nueva y se borran (solo con `persist`). Prop `persist` (defecto `true`):
con `false` no hay lecturas ni escrituras. No se guarda ningun token ni dato sensible: el access token vive en memoria
(zustand sin `persist`) y el refresh en cookie httpOnly puesta por el backend.

### 12.5 Criterios cubiertos y como se verifican (criterio 2 de la seccion 4)

| Afirmacion | Como se verifica | Alcance |
|---|---|---|
| El widget no toca el historial del navegador ni escucha `popstate`. | Check `no-history` (historial, `location.href`, cero llamadas a `history.*`) y `live-history-storage` en sesion; revision del codigo (`OsShell` sin `pushState`). | Medido en Chrome. |
| Solo escribe claves `suportum:*`, siempre dentro de `safeStorage` (nunca lanza). | Checks `no-storage-foreign` y `live-history-storage` (claves, `sessionStorage` y cookies); `tests/safeStorage.test.mts`. | Medido en Chrome. |
| Con `persist={false}` no toca el storage. | `tests/safeStorage.test.mts` (storage falso, por instancia y global). No hay una pagina de prueba con `persist={false}` en navegador. | Solo pruebas unitarias. |
| No cambia `document.title`, clases ni estilos del body, favicon, ni usa scroll lock. | Check `no-head-changes` (titulo, head, hojas, atributos de `html` y `body`, hijos de `body`) y `no-scroll-change`. Favicon, `<link>` y `<meta>`: el head se compara entero. | Medido en Chrome. |
| Sin `alert/confirm/prompt`, `console.*`, permisos del navegador, `postMessage`, eventos ni globales en `window`. | `no-globals` y `live-no-globals` miden las propiedades nuevas de `window`; el resto es revision del codigo (busqueda en `src/`), sin check automatico. | Globales medidos; el resto, revision. |
| Solo habla con `apiUrl`, sin recursos de terceros. | `no-network-leak` (cero WebSocket deslogueado, todas las peticiones atendidas por el backend de prueba) y el `Network` de CDP en el modo live; revision del codigo. | Medido en las paginas del runner. |
| Los listeners globales que quedan son pasivos o temporales y se limpian al desmontar. | Checks `listeners-cleaned` y `live-listeners-cleaned` (listeners sobre `window`, `document`, `body` y `html` registrados por el widget, todos retirados). Los listeners del host y del shadow root se van con el host al desmontar (`live-unmount-clean`). | Medido en Chrome. |

### 12.6 Pruebas

`tests/safeStorage.test.mts`: storage falso, prefijo, `persist` apagado, storage que lanza, SSR, migracion de claves,
tamano de pagina y `resolveBackAction`.

## 13. Ronda de revision (implementada)

Dos revisores completos rechazaron la feature (sin bloqueantes de seguridad ni de publicacion). Los hallazgos mayores fueron tres: el verificador daba PASS con el CSS del host vacio (M1), un `::backdrop` global de la pagina tiñe y desenfoca toda la pagina por culpa del widget (M2) y el JavaScript global del sitio rompe lo que se escribe en el widget (M3). Este apartado recoge cada hallazgo, la evidencia y su resolucion. Los residuos que quedan estan en 13.5.

### 13.1 M1: el verificador daba PASS con el host vacio

**Hallazgo.** Un revisor reemplazo el `<style id="hostile-css">` de `hostile.html` por uno vacio y el runner dio PASS: la huella era identica porque la pagina "hostil" no hacia nada. `extras.hostProbe` se calculaba y nadie lo consumia, asi que ningun check dependia de que el host estuviera activo.

**Correccion.** `apps/demo/isolation/host-probe.js` mide (`measureHostProbe`, DOM) y decide (`evaluateHostProbe`, PURA, sin DOM). El check `host-probe-active` falla, separado de los de aislamiento, si lo medido no coincide con lo que la pagina y la variante declaran. La pagina lo calcula en `check.js` y el runner lo REEVALUA sobre `extras.hostProbe` con la pagina y la variante que el conoce (no se confia en el veredicto de la pagina; sin datos, falla). El modo live usa la misma funcion (`live-host-probe-active` en cada ejecucion funcional y `host-probe-active` en cada recorrido).

| Pagina | Lo que la sonda EXIGE |
|---|---|
| `hostile` (CSS) | `direction: rtl` en `body`, zoom efectivo de `html` 1.5 (una caja de 100 px mide 150), `h1` de 10 px (62.5 %), `@font-face` de `Inter` hostil aplicado (un texto con `Inter, sans-serif` mide como Courier New y distinto de `sans-serif`), `::backdrop` hostil activo (`rgba(255, 0, 0, 0.6)` y `blur(9px)` en un popover del sitio). |
| `hostile` (variables) | Las 8 variables hostiles resuelven a su valor en `:root` (`--color-accent: red`, `--spacing: 100px`, `--font-ui: monospace`, `--radius-md: 50px`...). |
| `hostile` (JavaScript) | Un `keydown` de Escape sintetico sobre `body` es cancelado por los manejadores hostiles. |
| `host-tailwind` | `body` con fondo y color `oklch(...)`, `h1` de 36 px (`text-4xl`), padding de `body` 32 px (`p-8`), borde de input 6 px (`rounded-md`). |
| `host-plain` | `html` de 18 px, fondo `rgb(244, 239, 230)`, `h1` en mayusculas, `button` con fondo `rgb(184, 50, 50)`. |
| `clean` (control) | La AUSENCIA de todo lo anterior: `ltr`, zoom 1, `h1` de 32 px, sin variables, sin `Inter` redefinida, `::backdrop` por defecto, sin JS hostil. Las demas paginas tambien exigen no traer lo hostil. |

Cada variante exige solo lo que lleva (`css` sin variables ni JS, `vars` sin CSS ni JS, `js` solo JS, etc.).

**Pruebas que muerden.** (1) `tests/hostProbe.test.mts`: el evaluador con datos sinteticos completos y vacios, parte por parte y por variante (todas con resultados opuestos). (2) `node scripts/isolation-run.mjs --mutation-test`: construye la demo, hace una COPIA temporal y vacia el CSS del host (el `<style>` de `hostile.html`, `host-plain.css` y la hoja de Tailwind), corre las cuatro paginas y exige que `host-probe-active` FALLE en las tres mutadas y PASE en la limpia (control). Resultado medido: las tres FALLAN con mensajes claros (`el CSS hostil no se aplico: direction de body es "ltr" (esperado rtl)...`) y la huella seguia siendo identica (`095ae129def8b7`), que es exactamente la vacuidad que el revisor encontro. Si una mutacion no se aplica (no encuentra el CSS que vaciar) o no hace fallar al runner, la prueba termina con codigo 1.

### 13.2 M2: `::backdrop` global del host

**Hallazgo.** Con `::backdrop { background: rgba(255, 0, 0, .6); backdrop-filter: blur(9px) }` en la pagina, el widget (popover manual en la capa superior) tiñe y desenfoca TODA la pagina. El estilo inline del host no alcanza a los pseudo-elementos.

**Investigacion** (Chrome 157 real, pagina de prueba propia: host con shadow root y popover manual; un tablero de franjas negras y blancas y fondo verde; se mide `getComputedStyle(host, '::backdrop')` y el color de un pixel detras del widget, y se compara con la pagina limpia).

| Mitigacion | `::backdrop` calculado del host | Pixel sobre franja negra (limpia: `0,0,0`) | Pixel sobre fondo verde (limpia: `0,255,0`) | Funciona |
|---|---|---|---|---|
| Ninguna | `rgba(255, 0, 0, 0.6)`, `blur(9px)` | `153,0,0` | `153,102,0` | no |
| `::backdrop { ... !important }` dentro del shadow (sin `:host`) | igual | `153,0,0` | `153,102,0` | no (ese selector no apunta al host) |
| `:host::backdrop { background: transparent; backdrop-filter: none }` SIN `!important` | igual | `153,0,0` | `153,102,0` | no (gana la pagina) |
| `:host::backdrop { background: transparent !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important }` | `rgba(0, 0, 0, 0)`, `none` | `0,0,0` | `0,255,0` | **si** |
| `:host(:popover-open)::backdrop { ... !important }` | `rgba(0, 0, 0, 0)`, `none` | `0,0,0` | `0,255,0` | si (equivalente; no hace falta) |
| La misma regla dentro de `@layer base` | `rgba(0, 0, 0, 0)`, `none` | `0,0,0` | `0,255,0` | si |

Con un `::backdrop` aun mas hostil (`box-shadow: 0 0 0 99999px`, `border`, `opacity`, `filter: invert(1)`, `mix-blend-mode`) tambien funciona, y la version con `display: none !important` mas el resto de propiedades neutralizadas es la que se adopto.

**Decision.** Chrome SI aplica el `::backdrop` de un host con popover desde su hoja de estilos del shadow, y la cascada da prioridad al `!important` del arbol interno sobre el `!important` del externo (aunque la pagina nombre el host o use mas especificidad). La regla `:host::backdrop` (`display: none`, `background: transparent`, `backdrop-filter` y `-webkit-backdrop-filter: none`, `box-shadow`, `border`, `outline`, `opacity`, `filter`, `mix-blend-mode`, `pointer-events`, todo `!important`) esta en `styles/reset.css`, dentro de `@layer base`, junto a la regla `:host`. **No es un residuo.**

**Verificacion.** Audit: regla ERROR `HOST_BACKDROP_MISSING` (exige `display: none`, `background: transparent` y los dos `backdrop-filter` con `!important`; el selector `:host::backdrop` es valido sin prefijo), con pruebas en `tests/cssScope.test.mts`. Verificador: `hostile.html` suma la regla `::backdrop` global (tambien `suportum-chat-host::backdrop`, `[popover]::backdrop` y `:popover-open::backdrop`) y el check `top-layer-backdrop` mide (1) el `::backdrop` calculado del host (transparente y `none`) y (2) con el runner, el pixel (200, 400) de la pantalla con el host en la capa superior frente al mismo pixel con el host fuera de ella (`hidePopover()`), que deben ser iguales. Control de sensibilidad: un popover del propio SITIO abierto en la pagina hostil SI tiñe ese pixel (`255,255,255` pasa a `19,156,156`); si no lo tiñera la sonda no seria concluyente y el check falla. Detalle tecnico: el `clip` de `Page.captureScreenshot` va en coordenadas de documento y NO pinta los efectos de la capa superior (`backdrop-filter`, `filter`: salian blancos), por eso se captura la pantalla entera y se decodifica el PNG (`scripts/cdp-input.mjs`). **Mutacion:** sin la regla `:host::backdrop` el check falla en la pagina hostil (`background rgba(255, 0, 0, 0.6), backdrop-filter blur(9px)` y pixel `17,154,154` contra `255,255,255`).

### 13.3 M3: JavaScript hostil del host

**Hallazgo.** Un `document.addEventListener('keydown', e => { if (!/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && (e.key === ' ' || e.key === '/')) e.preventDefault() })` rompe lo que se teclea en un input del widget: el reencuadre del Shadow DOM hace que `e.target` sea `suportum-chat-host`, que no es un campo. Teclear `a`, espacio, `b`, `/`, `c` daba `"abc"` en vez de `"a b/c"`, y ademas se disparaban los atajos del sitio (por ejemplo `/` para buscar) mientras el usuario escribia en el widget.

**Solucion.** `lib/hostGuard.ts`: `shieldHostEvents(host)` instala en el ELEMENTO HOST, en fase de burbuja y pasivos, un listener por evento que hace `stopPropagation`. Corre despues de todos los manejadores internos del shadow y de React (que escucha en el shadow root del portal), asi que no les quita nada, y antes que cualquier manejador del sitio en burbuja sobre `document`, `window` o un ancestro. Solo se instala cuando hay shadow root (en el modo de respaldo React escucha en un ancestro del host y detener alli romperia los eventos del propio widget). `ShadowHost` lo instala y lo retira con el efecto.

**Decision evento por evento** (evidencia medida en Chrome 157: un manejador hostil en burbuja sobre `document` que hace `preventDefault`, con y sin el escudo):

| Evento | Decision | Evidencia | Trade-off |
|---|---|---|---|
| `keydown` | Detener | Sin escudo: tecleo `"abc"` (se pierden espacio y `/`) y el atajo se dispara. Con escudo: `"a b/c"` y 0 disparos. | Los atajos globales del sitio no ven las teclas pulsadas en el widget (es lo buscado). |
| `keyup`, `keypress` | Detener | `keypress` cancelado: no se inserta el caracter (`"seed"` en vez de `"a"`). | Idem. |
| `beforeinput` | Detener | Cancelado en burbuja: el campo queda vacio, incluso con `Input.insertText` (`""` en vez de `"pasted x"`). Con escudo funciona. | El sitio no ve las ediciones de texto del widget. |
| `input` | Detener | Sin accion por defecto ni cancelable; se detiene por coherencia y para que el sitio no lea lo que se escribe en el widget. | Un sitio que escuche `input` global no ve el widget. |
| `compositionstart/update/end` | Detener | Son `composed`; mismo motivo que `beforeinput` (IME). No medible: el navegador de prueba no tiene IME. | Idem. |
| `paste`, `cut` | Detener | Con `preventDefault` del sitio el campo no cambia (pegar) y no se corta; con escudo funcionan. Verificado con portapapeles real (`selectAll`, `copy`, `paste`, `cut`). | Los scripts anti-copia del sitio no ven pegar ni cortar en el widget. |
| `copy` | Detener | `composed`: llega al sitio, que puede cancelarlo. | Idem. |
| `contextmenu` | Detener | `composed`: llega al sitio; los scripts anti clic derecho bloquean el menu nativo de edicion del campo. | El sitio no puede cerrar sus menus con el menu contextual abierto sobre el widget. |
| `mousedown` | Detener | Con `preventDefault` del sitio: no se enfoca el campo del widget (`focus: no:BODY`) ni se puede seleccionar texto (`""`). Con escudo: foco y seleccion (`"hello wo"`). | Los cierres "clic fuera" del sitio basados en `mousedown` no ven las interacciones con el widget. |
| `pointerdown` | Detener | Igual que `mousedown` (medido: tambien impide enfocar y seleccionar). | Idem para los basados en `pointerdown`. |
| `click`, `dblclick`, `auxclick` | Detener | Con `preventDefault` del sitio en `click`: la casilla no se marca, el formulario no se envia y el enlace no navega; con escudo funcionan. | La analitica y los cierres del sitio basados en `click` en burbuja no ven los clics del widget. La analitica en CAPTURA (la tipica de GTM) no se ve afectada. |
| `wheel` | Detener | Un `wheel` no pasivo con `preventDefault` bloquea el scroll interno (`scrollTop` 0); con escudo desplaza (120). | Las librerias de scroll-jacking no ven la rueda sobre el widget. |
| `touchstart`, `touchmove`, `touchend` | Detener | Llegan al sitio (`composed`). Un `touchmove` no pasivo con `preventDefault` es el bloqueo clasico de rebote en iOS. NO se pudo medir el scroll tactil real (solo que los eventos no llegan al sitio con escudo). | Los gestos del sitio (deslizar, tirar para refrescar) no ven los toques sobre el widget. |
| `focusin`, `focusout` | Detener | Un `focusin` del sitio que enfoca su buscador le roba el foco al widget (`activeElement` en el buscador del sitio, tecleo `""`); con escudo no. | Las trampas de foco del sitio en burbuja no ven el foco entrar al widget. En captura si (residuo). |
| `mouseup`, `pointerup`, `pointermove`, `mousemove` | Dejar pasar | No tienen accion por defecto cancelable que afecte al widget; los usan la analitica y la UI del sitio. | Ninguno. |
| `selectstart` | Dejar pasar (no aplica) | No es `composed` en Chrome: un manejador de `document` no lo recibe (0 llamadas medidas, la seleccion por arrastre funciono). | Ninguno. |
| `dragstart` | Dejar pasar | Solo afecta al arrastre de texto o imagenes del widget (sin uso). No observado en la prueba. | Ninguno. |
| `submit`, `change` | Dejar pasar (no aplica) | No son `composed`. | Ninguno. |

El trade-off real es la analitica y los cierres de menus del sitio que escuchan en BURBUJA: dejan de ver las interacciones con el widget. Se acepto porque lo contrario deja al sitio romper el widget con una sola linea y es el sentido de la feature (el widget no es del sitio). Lo que queda de lado de la captura (GTM, trampas de foco, `click` en captura) sigue viendo los eventos.

**Los manejadores propios del widget** que escuchaban en `document` en burbuja dejarian de recibir los eventos detenidos. Se migraron a `lib/scopeEvents.ts` (`addScopedListener`) con `ScopeRootContext` (el shadow root, que expone `ShadowHost`): los eventos del widget se escuchan en el SHADOW ROOT (corre antes que el host en la burbuja) y, solo si hace falta, tambien en `document` (`page: true`) para los eventos de la PAGINA; un mismo evento no se atiende dos veces. Sin shadow root (respaldo o fuera de `SuportumChat`) se escucha en `document` como antes.

| Sitio | Evento | Donde escucha ahora |
|---|---|---|
| `useMenuDismiss` | `pointerdown` (clic fuera), `keydown` (Escape) | Shadow root y `document` para el clic fuera; solo shadow root para Escape. |
| `EmojiPicker` | `mousedown`, `touchstart` (clic fuera), `keydown` | Idem. |
| `MessageBubble` | `mousedown` (clic fuera), `keydown` | Idem. |
| `MessageList`, `InboxList`, `AdminUsers` | `pointerdown` (deseleccion de tarjeta o mensaje) | Shadow root y `document`. |
| `useHoverTooltip`, `ImageLightbox` | `keydown` (Escape) | Solo shadow root. |

Sin perder comportamiento: el clic DENTRO del widget sobre otra tarjeta sigue cerrando el menu abierto, Escape con el foco en el widget cierra y Escape con el foco en la pagina no cierra nada (checks `live-outside-click-*`, `live-escape-*`, `live-escape-page-focus-ignored`, `live-dialog-*`, todos PASS con los manejadores hostiles instalados). Pruebas unitarias en `tests/scopeEvents.test.mts` y `tests/shadowHost.test.mts` (lista de eventos, retiro idempotente, objetos simulados).

### 13.4 JavaScript hostil en las paginas de prueba y checks

`hostile-setup.js` instala manejadores globales como los de un sitio real, en burbuja sobre `document` (variantes `all`, `js` y las de ancestro) o en captura sobre `window` (`js-capture`, residuo): `keydown` (el atajo `/` enfoca el buscador del sitio `#host-search`, espacio, Escape, flechas y Tab con `preventDefault` cuando el objetivo no es un campo), `keyup`, `keypress`, `beforeinput`, `paste`, `copy`, `cut`, `contextmenu`, `selectstart`, `dragstart`, `focusin` (trampa de foco: enfoca el buscador del sitio cuando el foco entra al widget), `pointerdown`, `mousedown`, `click` (cancelado salvo sobre enlaces, botones y campos de la pagina), `dblclick`, `wheel`, `touchstart` y `touchmove` (no pasivos). Cada uno cuenta lo que ve en `window.__siteJs.counts`.

Checks (entrada REAL por CDP, `scripts/cdp-input.mjs`):

- `host-js-isolation` (paginas deterministas, escenarios `login` y `error` que tienen el formulario de login visible, las cuatro paginas y los dos temas): clic real en `#login-email` (debe enfocarlo), teclear `a b/c` con `Input.dispatchKeyEvent` con `text`, dos flechas y `insertText`, copiar y pegar y cortar y pegar con el portapapeles real, Tab (el foco se mueve dentro del widget), Escape y flechas, clic derecho, seleccion por arrastre y rueda sobre un fixture dentro del shadow (misma ruta de eventos que el widget), toques; el resultado debe ser el de la pagina limpia (las mismas aserciones corren en `clean`) y los contadores de los manejadores del sitio deben quedar en CERO (el atajo `/`, Escape, anti-copia, trampa de foco, clics, rueda, toques). El portapapeles de Chrome headless es uno por navegador y las paginas corren en paralelo: cada secuencia con copy, cut o paste se ejecuta entera bajo un candado (`withClipboardLock`).
- `live-input-isolation` (modo live, `hostile` y `clean`): lo mismo en el compositor y el chat de General con sesion iniciada (teclear, flechas, `insertText`, copiar, cortar y pegar, Tab, Escape, seleccion por arrastre de una burbuja, rueda sobre el chat); la pagina no se mueve y los contadores del sitio quedan en cero.

### 13.5 Residuos nuevos y finales de esta ronda

- **Manejadores del sitio en fase de CAPTURA sobre `window` o `document`.** Corren antes que cualquier cosa del widget y no se pueden neutralizar desde dentro de la pagina. Variante `?hostile=js-capture` (con `--residue`): falla `host-js-isolation` (no se enfoca el campo, no se teclea, el sitio ve los eventos del widget) y en modo live (`--live --residue`) el login real ya no llega a enfocar los campos. Si deja de fallar, el runner lo marca como error (`residue-expected`): el spec habria que actualizarlo.
- **El arbol de React del integrador.** El widget se renderiza por un portal de React: los manejadores de React en ancestros del integrador (por ejemplo un `onKeyDown` en un `div` que envuelve a `<SuportumChat />`) siguen recibiendo los eventos sinteticos del widget por la propagacion propia de React (el escudo es nativo, en el host). Se documenta en el README: montar el widget como hermano de esos contenedores.
- **`::backdrop`: sin residuo** (13.2).
- **No medido:** el efecto por defecto de `touchmove` (scroll tactil real), la composicion de IME, Safari, iOS Safari, Firefox y el teclado virtual.
- Siguen los residuos de 10.5 (ancestro con `display: none`, `<dialog>` y popover del sitio abiertos despues, navegadores sin Popover API, preferencias del usuario).

### 13.6 Menores de la revision

| Hallazgo | Resolucion |
|---|---|
| `MessageInput`: el guard "no robar el foco si el usuario escribe en otro campo" no veia campos de la pagina (usaba el `activeElement` del shadow). | Mira tambien `document.activeElement` (que no sea el host ni `body` y sea un campo editable): `pageActiveElementOf` e `isEditableElement` en `lib/domScope.ts`, con pruebas. |
| `hostZoom`: sin acotar `1/z`, ignorar valores no validos, ni cruzar shadow roots. | `counterZoomFor` acota a [0.1, 10] e ignora valores no finitos o <= 0; `nextAncestor` atraviesa `getRootNode().host`; se recalcula en `resize` y al abrir el widget (`reassert`). Limite: el navegador no avisa de un cambio de `zoom` posterior; se corrige en el siguiente `resize` o al abrir. Pruebas en `tests/hostZoom.test.mts`. |
| `setPersistence(persist)` se llamaba en el render con estado global de modulo. | `persist` viaja por contexto (`PersistenceContext`) y es por instancia para el tema y el idioma (parametro `persist` de `safeStorage`); la bandera global del modulo, que usan los stores compartidos (tamano de pagina), se fija en un `useLayoutEffect`: con dos widgets de distinto `persist` gana el ultimo montado para el tamano de pagina. Puro en el render y seguro con SSR. |
| `package.json` sin `"sideEffects": false`. | Agregado tras verificar que no hay efectos de modulo que preservar (el CSS ya no se importa; los stores solo crean estado). |
| Sin pruebas unitarias de `ShadowHost`. | Los helpers sin DOM (`protectHost`, `HOST_PROTECTED_STYLES`, `ensureShadowRoot`, la lista de eventos, `shieldHostEvents`) viven en `lib/hostGuard.ts` y se cubren en `tests/shadowHost.test.mts`. |
| `live-virtual-keyboard` era un PASS fijo. | Sale `N/M` (no medible), no cuenta como PASS: "45 medidos mas 1 no medible". |
| `ui-monospace` no es palabra clave inmune. | Quitado de la lista blanca del audit, de los tests y de `check.js`; `--font-ui: ui-monospace, monospace` ahora FALLA el audit (10.1). |
| `throw new Error` en `isolation-run.mjs`. | `launchChrome` y la comprobacion del build devuelven resultados controlados; el unico `try/catch` esta en `main` (terceros que solo fallan lanzando: vite, el sistema de archivos y CDP). Los demas scripts de f19 no lanzan. |
| Tests condicionados a `dist` se omitian en silencio sin build. | Script `test:full` (`pnpm build && pnpm test`) y un aviso visible en stderr cuando se omiten (`tests/helpers/distWarning.mts`); documentado en el README. |
| El ejemplo `--base-url http://localhost:5173` apuntaba al servidor del usuario. | Marcador `http://localhost:<puerto-alto>` y una nota de no usar 5173 ni 8001 (README y 9.5). |

### 13.7 Pruebas que muerden (mutacion)

| Mutacion | Resultado |
|---|---|
| Vaciar el CSS hostil, `host-plain.css` y la hoja de Tailwind en una copia (`--mutation-test`). | `host-probe-active` FALLA en las tres paginas y PASA en la limpia; la huella seguia identica. |
| Quitar el escudo (`shieldHostEvents(el, [])`). | `host-js-isolation` FALLA en la pagina hostil: no se enfoca el campo, `""` en vez de `"a b/c"`, Tab no mueve el foco, no se selecciona ni se desplaza, y los manejadores del sitio disparan (`keydown x18`, `slash x1`, `focusStolen x1`, `paste x2`, `wheel x1`...). Tambien fallan `top-layer`, `no-scroll-change` y la huella. |
| Quitar la regla `:host::backdrop` de `reset.css`. | `top-layer-backdrop` FALLA en la pagina hostil (calculado y pixel). |
| Variante `js-capture` (residuo). | `host-js-isolation` FALLA como se espera. |

### 13.8 Puerta de publicacion y alcance de la verificacion

**Puerta recomendada** (unos minutos): `pnpm typecheck && pnpm test:full && node scripts/audit-css.mjs && node scripts/isolation-run.mjs && pnpm smoke:consumer`. `test:full` es `pnpm build && pnpm test`.

**`pnpm smoke:consumer`** (`scripts/consumer-smoke.mjs`, con `tests/consumerSmoke.test.mts`, que se omite sin dist o sin Chrome con aviso visible): prueba el paquete como lo recibe otra web. Empaca con `pnpm pack` a una carpeta temporal, extrae el tarball como `node_modules/suportum-chat` de un proyecto consumidor minimo (Vite + React, SIN alias a `src`; comprueba que el tarball solo trae `README.md`, `dist` y `package.json`), enlaza con junctions solo react, react-dom, lucide-react, socket.io-client, zustand, vite y @vitejs/plugin-react del `node_modules` del monorepo (no hay red) y, al terminar, borra SOLO los enlaces (nunca su destino) y la carpeta temporal. El consumidor renderiza `<SuportumChat apiUrl apiKey />` bajo una pagina con CSS hostil basico (`button { display: none !important }`, `html { font-size: 62.5% }`, `div { border: 3px solid red !important }`) y un manejador global de teclado hostil (`/` y espacio con `preventDefault`), con `fetch` interceptado en la propia pagina; hace `vite build`, lo sirve con un servidor estatico propio en un puerto alto libre y lo abre en un Chrome headless propio. Con CDP verifica, comparando contra la misma pagina sin nada hostil (`?clean=1`): host con shadow root abierto, CSS del widget DENTRO del shadow (cero reglas del widget en `document.styleSheets` ni en `<head>`), login visible tras un clic real, misma geometria del panel (`826,176,430,600`) y mismo color de boton (`rgb(79, 195, 255)`), teclear `a b/c` con `Input.dispatchKeyEvent` da `a b/c` (el manejador del sitio vio 0 teclas) y cero errores de consola. Medido: 8 de 8 checks PASS en unos 10 segundos, procesos cerrados, puertos libres y carpeta temporal borrada.

**Alcance de lo medido (sin afirmar de mas).** La verificacion exhaustiva se ejecuto UNA vez con los resultados registrados en este spec: corrida normal 52 de 52 paginas PASS, modo live reducido (admin, `hostile` y `clean`, oscuro: recorridos 2 de 2 sin diferencias y 44 de 45 checks funcionales PASS en la primera pasada; el unico fallo fue una precondicion del propio check nuevo `live-input-isolation` (texto previo en el compositor), corregida despues y NO reejecutada), la corrida completa `--live` de 24 recorridos de la seccion 11 (antes de esta ronda), variantes `--residue` en la pagina hostil (`display-none` y `js-capture` fallan como se espera) y las mutaciones de 13.7. La corrida live completa o reducida, `--residue` y `--mutation-test` son largas y quedan como comandos OPCIONALES del repositorio, no como puerta de publicacion.

### 13.9 Totales de la ronda

`pnpm typecheck` sin errores. `pnpm test`: 670 pruebas (630 anteriores mas 40 nuevas: `shadowHost`, `scopeEvents`, `hostProbe`, `cdpInput`, `consumerSmoke` y ampliaciones de `hostZoom`, `domScope`, `safeStorage` y `cssScope`). `pnpm build` y `node scripts/audit-css.mjs` sin hallazgos ERROR (CSS 185766 bytes, 0 fuentes concretas, regla `:host::backdrop` presente). `node scripts/ssr-smoke.mjs` OK en CJS y ESM. `node scripts/isolation-run.mjs`: **52 de 52 paginas PASS** (4 paginas x 5 escenarios x 2 temas = 40, mas 7 variantes hostiles `css`, `vars`, `js`, `inter`, `ancestor`, `ancestor-stack` y `overlay`, mas 5 repeticiones de `clean`; unos 6 minutos); con `--residue` suma `display-none` y `js-capture`, que fallan como se espera (54). Una primera corrida detecto un fallo de la prueba nueva (`host-js-isolation` se ejecutaba en `register` y `register-error`, donde el panel de login esta oculto) y se acoto a `login` y `error`. `pnpm smoke:consumer`: 8 de 8 PASS en unos 10 s.
