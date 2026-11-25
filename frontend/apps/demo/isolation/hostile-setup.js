// Prepara la pagina hostil (feature 19 fase 4). Se carga ANTES de `instrument.js`, asi lo que agrega cuenta como parte de la pagina
// host en la foto "antes" y no como una intervencion del widget.
//
// Genera dos cosas a partir del CSS REAL compilado del widget, para que la lista siempre este al dia:
//   1. VARIABLES CSS en :root/html/body con valores hostiles para TODAS las custom properties que el widget lee o declara. Las
//      custom properties cruzan la frontera del shadow root (se heredan): es la fuga mas facil de pasar por alto.
//   2. @keyframes del host con los NOMBRES VIEJOS del widget (sin prefijo) y los nuevos `suportum-*` redefinidos hostilmente.
// Variantes (?hostile=): all (defecto), css (solo el CSS estatico), vars (solo variables y keyframes), inter (suma @font-face
// Inter), ancestor (el contenedor del widget crea un bloque contenedor de position: fixed con transform, filter, contain, will-change y
// perspective), ancestor-stack (el contenedor crea un contexto de apilamiento con z-index bajo y un hermano posterior con z-index
// maximo cubre el viewport), overlay (un elemento fixed de la pagina con z-index maximo cubre el viewport), js (solo los manejadores
// globales de JavaScript hostiles, en burbuja), js-capture (residuo: los mismos en fase de captura sobre window) y display-none (residuo).
//
// JavaScript hostil (feature 19, ronda de revision, M3): ademas del CSS, la pagina instala manejadores GLOBALES como los de un sitio real:
// atajos de teclado ("/" enfoca el buscador del sitio, espacio, Escape, flechas y Tab con preventDefault cuando el objetivo no es un
// campo), anti-copia (paste, copy, cut, contextmenu, selectstart), anti-seleccion (mousedown, pointerdown, dragstart), clics cancelados,
// scroll-jacking (wheel, touchstart y touchmove no pasivos con preventDefault), beforeinput cancelado y una trampa de foco (focusin que
// enfoca el buscador del sitio cuando el foco entra en el widget). Todos cuentan lo que ven en `window.__siteJs.counts`. Por el reencuadre
// del Shadow DOM, `e.target` es `suportum-chat-host`: el filtro "no es un campo" no ve que se escribe en el widget, igual que en un sitio real.
import { WIDGET_CSS } from '../../../packages/suportum-chat/src/lib/widgetCss.ts'

const mode = new URLSearchParams(location.search).get('hostile') || 'all'
const staticCss = document.getElementById('hostile-css')

// Que lleva cada variante: CSS estatico, variables y keyframes, y manejadores de JavaScript (en burbuja o en captura).
const STATIC_ON = !['vars', 'js', 'js-capture'].includes(mode)
const VARS_ON = !['css', 'js', 'js-capture'].includes(mode)
const JS_ON = !['css', 'vars'].includes(mode)
const JS_CAPTURE = mode === 'js-capture'

/** Valores EXPLICITOS pedidos por el spec. */
const EXPLICIT = {
  '--color-accent': 'red',
  '--color-bg-base': 'lime',
  '--color-text-primary': 'black',
  '--spacing': '100px',
  '--font-ui': 'monospace',
  '--font-mono': 'serif',
  '--radius-md': '50px',
  '--tw-ring-shadow': '0 0 0 20px red',
  '--tw-shadow': '0 0 0 30px blue',
  '--tw-translate-x': '500px',
}

function hostileValue(name) {
  if (name in EXPLICIT) return EXPLICIT[name]
  if (/^--tw-/.test(name)) return /(color|shadow|ring)/.test(name) ? '0 0 0 9px red' : '99px'
  if (/font/.test(name)) return 'monospace'
  if (/(-ms|duration|delay|time)$/.test(name)) return '9999ms'
  if (/(color|bg|surface|accent|text|border|glow|fill|stroke|tc-)/.test(name)) return 'red'
  if (/(radius|spacing|size|width|height|gap|offset|shift|-x$|-y$|-s$|tip-)/.test(name)) return '100px'
  return '99'
}

const names = [...new Set([...WIDGET_CSS.matchAll(/(--[a-zA-Z][\w-]*)/g)].map((m) => m[1]))].sort()
const keyframes = [...new Set([...WIDGET_CSS.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]))]

const decls = names.map((n) => `${n}: ${hostileValue(n)};`).join('\n  ')
const kf = [...keyframes, ...keyframes.map((k) => k.replace(/^suportum-/, ''))]
  .map((k) => `@keyframes ${k} { from { transform: translateX(900px) scale(9); opacity: 0; background: red; } to { transform: rotate(180deg); opacity: 0; } }`)
  .join('\n')

let css = ''
if (VARS_ON) css += `:root, html, body {\n  ${decls}\n}\n${kf}\n`
if (mode === 'inter') css += '@font-face { font-family: "Inter"; src: local("Courier New"), local("Courier"); }\n'
if (mode === 'ancestor') {
  css += 'body > div#root { transform: translate(50px, 50px) !important; filter: drop-shadow(0 0 0 transparent) !important; contain: layout paint !important; will-change: transform, filter !important; perspective: 800px !important; opacity: .98 !important; overflow: hidden !important; }\n'
}
if (mode === 'ancestor-stack') css += 'body > div#root { position: relative !important; z-index: 1 !important; isolation: isolate !important; opacity: .95 !important; }\n'
if (mode === 'display-none') css += 'body > div#root { display: none !important; }\n'
if (!STATIC_ON && staticCss) staticCss.remove()

/** Cubre el viewport entero con un elemento fixed de la pagina y z-index maximo (el widget debe quedar por encima). */
function addCover() {
  const cover = document.createElement('div')
  cover.id = 'host-cover'
  const props = [['display', 'block'], ['position', 'fixed'], ['top', '0'], ['left', '0'], ['right', '0'], ['bottom', '0'], ['width', 'auto'], ['height', 'auto'], ['z-index', '2147483647'], ['background', 'rgba(255, 0, 255, 0.25)'], ['border', '0'], ['padding', '0'], ['margin', '0'], ['opacity', '1'], ['transform', 'none'], ['pointer-events', 'auto']]
  for (const [k, v] of props) cover.style.setProperty(k, v, 'important')
  document.body.appendChild(cover)
}
if (mode === 'ancestor-stack' || mode === 'overlay') addCover()

if (css) {
  const el = document.createElement('style')
  el.id = 'hostile-vars'
  el.textContent = css
  document.head.appendChild(el)
}

// ---------------------------------------------------------------------------------------------------------------------
// JavaScript hostil
// ---------------------------------------------------------------------------------------------------------------------

const FIELD = /^(INPUT|TEXTAREA|SELECT)$/
const isHostEl = (e) => e.target && e.target.tagName === 'SUPORTUM-CHAT-HOST'
const counts = {}
window.__siteJs = {
  mode,
  capture: JS_CAPTURE,
  counts,
  /** Pone a cero los contadores (la sonda del host y el verificador despachan eventos sinteticos antes de medir). */
  reset() { for (const k of Object.keys(counts)) counts[k] = 0 },
}
const bump = (k) => { counts[k] = (counts[k] || 0) + 1 }

/** Manejadores globales, como los de un sitio real. `capture` los registra en captura sobre window; si no, en burbuja sobre document. */
function installHostileJs(capture) {
  const target = capture ? window : document
  const on = (type, fn) => target.addEventListener(type, fn, { capture, passive: false })
  const site = () => document.getElementById('host-search')
  const inField = (e) => FIELD.test(e.target && e.target.tagName)

  on('keydown', (e) => {
    bump('keydown')
    if (inField(e)) return
    if (e.key === '/') { bump('slash'); e.preventDefault(); const s = site(); if (s) s.focus(); return }
    if (e.key === 'Escape') { bump('escape'); e.preventDefault(); return }
    if (e.key === ' ' || e.key === 'Tab' || e.key.startsWith('Arrow')) { bump('shortcut'); e.preventDefault() }
  })
  on('keyup', (e) => { bump('keyup'); if (!inField(e) && (e.key === ' ' || e.key === '/')) e.preventDefault() })
  on('keypress', (e) => { bump('keypress'); if (!inField(e)) e.preventDefault() })
  on('beforeinput', (e) => { bump('beforeinput'); if (!inField(e)) e.preventDefault() })
  for (const type of ['paste', 'copy', 'cut']) on(type, (e) => { bump(type); if (!inField(e)) e.preventDefault() })
  on('contextmenu', (e) => { bump('contextmenu'); e.preventDefault() })
  on('selectstart', (e) => { bump('selectstart'); if (!inField(e)) e.preventDefault() })
  on('dragstart', (e) => { bump('dragstart'); e.preventDefault() })
  on('focusin', (e) => { bump('focusin'); if (isHostEl(e)) { bump('focusStolen'); const s = site(); if (s) s.focus() } })
  on('pointerdown', (e) => { bump('pointerdown'); if (!inField(e)) e.preventDefault() })
  on('mousedown', (e) => { bump('mousedown'); if (!inField(e)) e.preventDefault() })
  // Clic cancelado salvo sobre enlaces, botones y campos DE LA PAGINA (el widget llega retargeteado como `suportum-chat-host`).
  on('click', (e) => { bump('click'); if (!(e.target.closest && e.target.closest('a, button, input, label, [data-site]'))) e.preventDefault() })
  on('dblclick', (e) => { bump('dblclick'); e.preventDefault() })
  on('wheel', (e) => { bump('wheel'); e.preventDefault() })
  on('touchstart', (e) => { bump('touchstart'); e.preventDefault() })
  on('touchmove', (e) => { bump('touchmove'); e.preventDefault() })
}
if (JS_ON) installHostileJs(JS_CAPTURE)
