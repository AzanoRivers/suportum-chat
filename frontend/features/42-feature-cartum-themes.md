# f42: Temas de CartumCMS en Suportum (8 temas nuevos)

Objetivo: que Suportum ofrezca los 8 temas del gestor de temas de CartumCMS, ademas de los 2 que ya tiene (`crew-dragon` y
`light-clean`, que NO cambian). Total 10 temas. El sistema de temas ya esta listo (f35): agregar un tema es 1 archivo CSS, 1 import,
1 entrada en el registro y 1 etiqueta i18n. Lee primero `frontend/features/35-feature-theme-system.md` (seccion "Como se agrega un tema")
y `src/styles/themes/crew-dragon.css` y `light-clean.css`.

Fuente en Cartum (solo lectura, no modificar): `C:\DevCode\Repositories\04_cartum_cms\cms\types\theme.ts` y `cms\app\theme.css`
(el tema `dark` es el bloque `@theme` del inicio; los demas son `[data-theme="<id>"]`).

## Los 8 temas (valores exactos de Cartum, no los cambies)
Columnas: bg, surface, surface-2, border, primary, accent, text, muted, danger, success, warning. Esquema de color entre parentesis.

| id | bg | surface | surface-2 | border | primary | accent | text | muted | danger | success | warning |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `dark` (dark) | #0a0a0f | #111118 | #1a1a24 | #2a2a38 | #6366f1 | #22d3ee | #e2e8f0 | #94a3b8 | #ef4444 | #22c55e | #f59e0b |
| `cyber-soft` (dark) | #0d1117 | #161b27 | #1c2333 | #21293d | #818cf8 | #38bdf8 | #c9d1d9 | #8b99ae | #f87171 | #4ade80 | #fbbf24 |
| `light` (light) | #f8fafc | #ffffff | #f1f5f9 | #e2e8f0 | #6366f1 | #0ea5e9 | #0f172a | #64748b | #dc2626 | #16a34a | #d97706 |
| `dusk` (dark) | #1f2d42 | #273652 | #2f4060 | #3d5270 | #818cf8 | #38bdf8 | #dce8f5 | #6d8fa8 | #f87171 | #4ade80 | #fbbf24 |
| `matrix` (dark) | #000a00 | #060f06 | #0c180c | #163316 | #00c41e | #39ff14 | #e0fce0 | #4d8f4d | #ff4444 | #00ff41 | #44aa00 |
| `cyber-human` (dark) | #150b28 | #1f1040 | #29165a | #422580 | #e040fb | #00e5ff | #f0e6ff | #a77dc5 | #ff4081 | #69ff47 | #ffab40 |
| `stranger-things` (dark) | #0c0919 | #14102a | #1e1840 | #382a65 | #e84820 | #b8ff00 | #f0ead8 | #7a6e90 | #ff2020 | #6dff30 | #ff9900 |
| `le-art` (light) | #f6f1fb | #fdfbff | #efe4fa | #ddd0ef | #a855f7 | #3b82f6 | #2a1f3d | #8577a3 | #f43f5e | #22c55e | #f59e0b |

Extras de Cartum con equivalente aqui: `stranger-things` tiene un segundo acento de seleccion `#b8ff00`; `le-art` tiene un segundo acento
verde `#34d399` (iconos y seleccion activa). Usalos como color de las chispas, de los argumentos de comando o del estado "activo"
donde Suportum ya tenga un token equivalente, sin crear tokens nuevos solo para esto. No se portan sonidos ni efectos propios de
Cartum, solo color.

Nombres visibles (los mismos de Cartum): Dark, Cyber Soft, Light, Dusk, Matrix, Cyber Human, Stranger Things, Le'Art.
En es: Dark = "Oscuro", Light = "Claro", los demas igual. En en: igual que Cartum. Las descripciones de Cartum no se usan.

## Mapeo de los 11 colores de Cartum a los tokens de Suportum
Cartum define 11 colores y Suportum unos 90 tokens por tema. Cada tema nuevo declara el MISMO conjunto de tokens que `crew-dragon.css`
(lo verifica `tests/themeTokens.test.mts`). Reglas de derivacion, iguales para los 8:
- `--color-accent` = `primary` de Cartum (en Suportum el acento es el color de accion: botones, enlaces, foco, mensajes propios).
  El `accent` de Cartum pasa a los tokens secundarios que hoy usan un segundo color vivo (`--spark-b`, `--arg-command`, la linea del
  piso `--color-grid`, `--color-status-active` o los que corresponda). `--color-accent-dim/-hover/-glow` y `--sb-thumb*` y
  `--rgb-accent` se derivan del acento.
- `--color-bg-base` = bg; `--color-bg-surface` = surface; `--color-bg-elevated` = surface-2; `--color-bg-overlay` y `--color-bg-glass`
  son bg y surface con alfa (como en Crew Dragon: 0.94 y 0.88); `--color-scrim`, `--color-overlay`, `--color-overlay-heavy` y
  `--rgb-base` salen del bg.
- Bordes: `--color-border-default` = border de Cartum; `subtle` mas tenue y `strong` mas marcado, derivados (alfa o `color-mix`
  con el texto), manteniendo la jerarquia de Crew Dragon.
- Texto: `--color-text-primary` = text; `--color-text-muted` y `--color-text-label` = muted de Cartum; `--color-text-secondary` = text
  con alfa alrededor de 0.72. `--rgb-ink` = text. `--rgb-veil` y `--rgb-shadow`: como Crew Dragon en temas oscuros y como
  `light-clean` en los claros.
- Estados de orden: `--color-status-completed` (y por tanto `--color-success`) = success de Cartum; `--color-status-cancelled` (y
  `--color-danger`) = danger; `--color-status-pending` y `--color-warning` = warning. Los demas estados (taken, priority, refund,
  closed, settled, active) y los de pago (`--color-pay-*`) toman la paleta del esquema (oscura de Crew Dragon, clara de
  `light-clean`), ajustada solo lo necesario para que todos sigan siendo distinguibles entre si y legibles sobre la superficie del
  tema. Nunca dos estados con el mismo tono en un mismo tema.
- Texto sobre color solido (`--color-text-on-accent`, `-on-danger`, `-on-notify`): el que de mayor contraste (blanco o casi negro)
  sobre el color de fondo correspondiente.
- Fondos compuestos: `--bg-panel-glass` y `--bg-widget` se arman con las propias bg, surface y acento del tema (mismo patron de
  gradientes de Crew Dragon, dentro del archivo del tema); en temas claros, como `light-clean`.
- No se redefinen medidas, radios, sombras de estructura ni animaciones: solo color.

## Registro, i18n, selector
- `lib/themes.ts`: 8 entradas nuevas con `labelKey`, `colorScheme`, `preview` real (`bg`, `surface`, `accent` = el acento de Suportum
  del tema, `text`) y `noteSurface` igual al `--color-bg-surface` del archivo CSS. `THEME_IDS` en este orden: `crew-dragon`,
  `light-clean`, `dark`, `cyber-soft`, `dusk`, `matrix`, `cyber-human`, `stranger-things`, `light`, `le-art`. Tipos `ThemeId` y
  `ThemeInput` actualizados. Crew Dragon sigue siendo el tema por defecto.
- Etiquetas `settings.themes.<id>` en `i18n/es.ts` y `i18n/en.ts` (simetricas, sin em dash).
- Selector (`ThemePicker`, `settings-theme-grid`, `ThemeCard`): con 10 tarjetas debe verse bien en movil (2 columnas, tarjetas con
  nombre que no se desborda) y en escritorio; la navegacion con flechas ya cubre cualquier cantidad (revisa que siga bien en
  una cuadricula, y Inicio/Fin). Sin estilos inline. Revisa que la pantalla de ajustes personales y la del admin sigan igual de
  ordenadas con 10 temas.
- `color-scheme` de los controles nativos: los 5 temas oscuros y los 3 claros nuevos siguen la regla de `crew-dragon` y de
  `light-clean` (incluidas las reglas de fecha y lista nativas de un tema claro).
- Buscar y actualizar todo lugar que liste temas: `apps/demo` (selector de tema si existe), scripts de aislamiento
  (`isolation-run`, `isolation-live-functional`, `apps/demo/isolation/*`), `audit-css`, README del paquete (tabla de temas y valores de
  `suportum:theme`), CHANGELOG, tipos exportados, y la documentacion del backend si menciona los ids (el backend no tiene lista
  blanca de temas: `settings` es JSON libre; confirmalo con grep en `backend/app` y reportalo, no toques backend).
- `normalizeTheme`/`parseTheme` aceptan los ids nuevos; lo desconocido sigue cayendo a `crew-dragon`.

## Reglas
Crew Dragon y Light Clean quedan EXACTAMENTE igual (prueba de equivalencia de f35 con `--allow-additions` contra la linea base:
`C:\Users\andro\AppData\Local\Temp\claude\92d0f3b97db98cb8\e6744437-62b8-4d38-8e4a-e5407c7b104f\scratchpad\baseline.css`; cero diferencias en
las reglas de componentes; solo se admiten declaraciones nuevas). Aislamiento f19 (sin `rem`, sin `@property`, prefijo `suportum-`,
nada global), iOS, cero estilo inline salvo custom properties, atomico, cero em dash, nunca `throw`. Los literales de color de los 8
temas viven SOLO en `styles/themes/*.css` y en `lib/themes.ts` (preview): el guardian de literales no se debilita ni se amplia su
lista blanca. R5: nada de datos del negocio en el front (los ids de tema ya son constantes de presentacion, esta bien). Sin
navegador, sin servidores, sin commit. No correr `isolation-run.mjs` (lo corro yo si el usuario lo autoriza).

## Pruebas
- Registro: los 10 ids, `normalizeTheme`/`parseTheme` con ids nuevos, alias viejo `dark-dragon`, valores raros y nulos, `colorScheme`
  coherente con el `color-scheme` de cada CSS, `noteSurface` igual a `--color-bg-surface` de cada archivo.
- Paridad de tokens: los 10 temas declaran el mismo conjunto (`themeTokens`).
- Fidelidad: una prueba lee cada `themes/<id>.css` y comprueba que bg, surface, surface-2, border, primary (como acento), text y muted
  de Cartum aparecen tal cual en los tokens que corresponden.
- Contraste (nuevo `tests/themeContrast.test.mts`, calculo WCAG sobre los valores resueltos de cada tema): texto principal sobre bg y
  sobre surface >= 4.5; texto sobre elevated >= 4.5; acento sobre bg >= 3; `--color-text-on-accent` sobre acento >= 4.5; los
  estados (pending, active, taken, completed, cancelled, priority, refund, closed, settled) distintos entre si por tema y >= 3 sobre
  surface. Si un valor ENTREGADO por Cartum (los 11 de la tabla) no llega al umbral, la prueba lo registra como excepcion explicita
  y documentada (lista corta en la propia prueba con el motivo "color de Cartum") en vez de cambiar el color. Reporta cuales y con
  que razon de contraste, sin esconderlas.
- ThemePicker/ThemeProvider: con 10 temas, el radiogrupo navega con flechas, Inicio y Fin; aplica la clase `theme-<id>`; lee y escribe
  `suportum:theme`.
- typecheck, `pnpm test`, `pnpm build`, `node scripts/audit-css.mjs`, equivalencia de f35 (Crew Dragon y Light Clean), cero em dash.
  Reporta tambien si `pnpm smoke:consumer` corre sin navegador; si no, no correrlo y decirlo.

## Reporte final (obligatorio)
Tabla de los 10 temas con su acento de Suportum y su esquema; lista de tokens "no obvios" que decidiste (que color de Cartum fue a
cada estado y a los tokens de chispas y argumentos); excepciones de contraste; archivos tocados; resultado de cada comando.
