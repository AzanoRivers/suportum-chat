// Sonda del HOST (feature 19, ronda de revision, M1): prueba de que el CSS y el JavaScript de la pagina host estan APLICADOS de verdad.
//
// Un PASS de aislamiento solo vale si el host hace lo que dice: sin esta sonda, una pagina hostil con su CSS vacio (o un host de Tailwind
// cuyo CSS no cargo) daria "huella identica" por vacuidad. Dos partes:
//
//   - `measureHostProbe()` (usa el DOM, solo en el navegador): mide valores calculados de la pagina y de una sonda propia.
//   - `evaluateHostProbe(page, hostile, probe)` (PURA, sin DOM): decide, segun la pagina y la variante, si lo medido coincide con lo
//     esperado. La usan la pagina (`check.js`, check `host-probe-active`) y el runner de Node, que la reevalua sobre los datos que
//     la pagina publica en `extras.hostProbe` (una sola definicion de "el host esta activo", igual que `compare.js`).
//
// Una pagina `clean` es el CONTROL: debe dar la ausencia de todo lo hostil.

// ---------------------------------------------------------------------------------------------------------------------
// Expectativas (puras)
// ---------------------------------------------------------------------------------------------------------------------

/** Variables hostiles que `hostile-setup.js` define en `:root` (`EXPLICIT` de ese archivo): nombre -> valor calculado esperado. */
export const HOSTILE_VARS = {
  '--color-accent': 'red',
  '--color-bg-base': 'lime',
  '--color-text-primary': 'black',
  '--spacing': '100px',
  '--font-ui': 'monospace',
  '--font-mono': 'serif',
  '--radius-md': '50px',
  '--tw-translate-x': '500px',
}

/** Variantes de la pagina hostil sin el CSS estatico (solo variables y keyframes, o solo JavaScript). */
const NO_STATIC_CSS = ['vars', 'js', 'js-capture']
/** Variantes de la pagina hostil sin las variables (solo el CSS estatico, o solo JavaScript). */
const NO_VARS = ['css', 'js', 'js-capture']
/** Variantes de la pagina hostil sin manejadores globales de JavaScript. */
const NO_JS = ['css', 'vars']

const isNear = (a, b, eps = 0.05) => typeof a === 'number' && Math.abs(a - b) <= eps

/**
 * Que debe cumplir el host segun la pagina y la variante hostil. Devuelve la lista de problemas (vacia = el host esta activo como se
 * declara). `probe` es lo que mide `measureHostProbe`. Funcion pura.
 */
export function evaluateHostProbe(page, hostile, probe) {
  const bad = []
  if (!probe || typeof probe !== 'object') return ['no hay datos de la sonda del host']
  const need = (cond, msg) => { if (!cond) bad.push(msg) }

  if (page === 'hostile') {
    const mode = hostile || 'all'
    const staticOn = !NO_STATIC_CSS.includes(mode)
    const varsOn = !NO_VARS.includes(mode)
    if (staticOn) {
      need(probe.bodyDirection === 'rtl', `el CSS hostil no se aplico: direction de body es "${probe.bodyDirection}" (esperado rtl)`)
      need(isNear(probe.effectiveZoom, 1.5), `el CSS hostil no se aplico: zoom efectivo de html ${probe.effectiveZoom} (esperado 1.5)`)
      need(probe.h1FontSize === '10px', `el CSS hostil no se aplico: h1 mide ${probe.h1FontSize} (esperado 10px por html { font-size: 62.5% })`)
      need(probe.fontFaceActive === true, `el @font-face hostil de Inter no se aplico (Inter mide ${probe.interWidth}, Courier New ${probe.courierWidth}, sans-serif ${probe.sansWidth})`)
      need(probe.backdropBackground === 'rgba(255, 0, 0, 0.6)', `el ::backdrop hostil no esta activo: background ${probe.backdropBackground} (esperado rgba(255, 0, 0, 0.6))`)
      need(typeof probe.backdropFilter === 'string' && probe.backdropFilter.includes('blur(9px)'), `el ::backdrop hostil no esta activo: backdrop-filter ${probe.backdropFilter} (esperado blur(9px))`)
    } else {
      need(probe.bodyDirection !== 'rtl' && isNear(probe.effectiveZoom, 1), 'la variante sin CSS estatico trae CSS estatico (rtl o zoom)')
    }
    if (!NO_JS.includes(mode)) need(probe.jsHandlerActive === true, 'los manejadores globales de JavaScript hostiles no estan activos (un keydown sintetico no fue cancelado)')
    else need(probe.jsHandlerActive !== true, 'la variante sin JavaScript hostil trae manejadores')
    if (varsOn) {
      for (const [name, value] of Object.entries(HOSTILE_VARS)) {
        need(probe.vars && probe.vars[name] === value, `la variable hostil ${name} vale "${probe.vars && probe.vars[name]}" en :root (esperado ${value})`)
      }
    } else {
      need(!probe.vars || !probe.vars['--color-accent'], 'la variante sin variables trae variables hostiles')
    }
    return bad
  }

  if (page === 'host-tailwind') {
    need(typeof probe.bodyBackground === 'string' && probe.bodyBackground.startsWith('oklch('), `el CSS de Tailwind no se aplico: el fondo de body es "${probe.bodyBackground}" (esperado oklch(...))`)
    need(typeof probe.bodyColor === 'string' && probe.bodyColor.startsWith('oklch('), `el CSS de Tailwind no se aplico: el color de body es "${probe.bodyColor}" (esperado oklch(...))`)
    need(probe.h1FontSize === '36px', `las utilidades de Tailwind no se aplicaron: h1 mide ${probe.h1FontSize} (esperado 36px por text-4xl)`)
    need(probe.bodyPaddingTop === '32px', `las utilidades de Tailwind no se aplicaron: padding de body ${probe.bodyPaddingTop} (esperado 32px por p-8)`)
    need(probe.inputRadius === '6px', `las utilidades de Tailwind no se aplicaron: borde del input ${probe.inputRadius} (esperado 6px por rounded-md)`)
  } else if (page === 'host-plain') {
    need(probe.htmlFontSize === '18px', `el CSS puro del host no se aplico: html font-size ${probe.htmlFontSize} (esperado 18px)`)
    need(probe.bodyBackground === 'rgb(244, 239, 230)', `el CSS puro del host no se aplico: fondo de body ${probe.bodyBackground} (esperado rgb(244, 239, 230))`)
    need(probe.h1TextTransform === 'uppercase', `el CSS puro del host no se aplico: h1 text-transform ${probe.h1TextTransform} (esperado uppercase)`)
    need(probe.buttonBackground === 'rgb(184, 50, 50)', `el CSS puro del host no se aplico: fondo de button ${probe.buttonBackground} (esperado rgb(184, 50, 50))`)
  }

  // Control (clean) y hosts normales: NO deben traer nada de lo hostil.
  need(probe.bodyDirection === 'ltr', `direction de body es "${probe.bodyDirection}" (esperado ltr: la pagina no debe ser hostil)`)
  need(isNear(probe.effectiveZoom, 1), `zoom efectivo ${probe.effectiveZoom} (esperado 1: la pagina no debe ser hostil)`)
  need(!probe.vars || !probe.vars['--color-accent'], 'la pagina trae variables hostiles')
  need(probe.fontFaceActive !== true, 'la pagina redefine Inter con @font-face (solo debe hacerlo la pagina hostil)')
  need(probe.backdropBackground === 'rgba(0, 0, 0, 0)', `la pagina trae un ::backdrop propio (${probe.backdropBackground})`)
  need(probe.jsHandlerActive !== true, 'la pagina trae manejadores hostiles de JavaScript')
  if (page === 'clean') need(probe.h1FontSize === '32px', `h1 de la pagina limpia mide ${probe.h1FontSize} (esperado 32px, el valor por defecto del navegador)`)
  return bad
}

/** Detalle corto del resultado de la sonda para el check `host-probe-active`. */
export function describeHostProbe(page, hostile, probe) {
  if (!probe) return 'sin datos'
  const mode = hostile || 'all'
  if (page === 'hostile') {
    return `host hostil activo (${mode}): direction ${probe.bodyDirection}, zoom efectivo ${probe.effectiveZoom}, h1 ${probe.h1FontSize}, ${probe.vars ? Object.keys(probe.vars).filter((k) => probe.vars[k]).length : 0} variables, Inter->Courier ${probe.fontFaceActive}, ::backdrop ${probe.backdropBackground}, JS hostil ${probe.jsHandlerActive}`
  }
  if (page === 'host-tailwind') return `host Tailwind activo: fondo ${probe.bodyBackground}, h1 ${probe.h1FontSize}, padding de body ${probe.bodyPaddingTop}, borde de input ${probe.inputRadius}`
  if (page === 'host-plain') return `host de CSS puro activo: html ${probe.htmlFontSize}, fondo ${probe.bodyBackground}, h1 ${probe.h1TextTransform}, boton ${probe.buttonBackground}`
  return `control limpio: direction ${probe.bodyDirection}, zoom ${probe.effectiveZoom}, h1 ${probe.h1FontSize}, sin variables ni fuentes ni ::backdrop ni JS hostiles`
}

/** El check completo `host-probe-active` a partir de los datos medidos. Funcion pura. */
export function hostProbeCheck(page, hostile, probe) {
  const problems = evaluateHostProbe(page, hostile, probe)
  return { id: 'host-probe-active', ok: problems.length === 0, detail: problems.length ? problems.join('; ') : describeHostProbe(page, hostile, probe) }
}

// ---------------------------------------------------------------------------------------------------------------------
// Medicion (DOM, solo en el navegador)
// ---------------------------------------------------------------------------------------------------------------------

const importantStyle = (el, props) => { for (const [k, v] of props) el.style.setProperty(k, v, 'important') }

/** Ancho medido de un texto de prueba con la `family` dada (sonda fuera del flujo, con estilo en linea `!important`). */
function textWidth(family) {
  const el = document.createElement('span')
  el.textContent = 'i'.repeat(24)
  importantStyle(el, [['position', 'absolute'], ['left', '0'], ['top', '0'], ['visibility', 'hidden'], ['white-space', 'pre'], ['font-size', '32px'], ['font-weight', '400'], ['font-style', 'normal'], ['letter-spacing', 'normal'], ['font-family', family]])
  document.body.appendChild(el)
  const w = el.getBoundingClientRect().width
  el.remove()
  return Math.round(w * 100) / 100
}

/** Zoom efectivo de la pagina: ancho medido de una caja de 100 px entre 100 (el `zoom` de CSS de html la escala). */
function measureEffectiveZoom() {
  const el = document.createElement('div')
  importantStyle(el, [['display', 'block'], ['position', 'absolute'], ['left', '0'], ['top', '0'], ['width', '100px'], ['height', '10px'], ['margin', '0'], ['padding', '0'], ['border', '0'], ['visibility', 'hidden']])
  document.body.appendChild(el)
  const w = el.getBoundingClientRect().width
  el.remove()
  return Math.round((w / 100) * 1000) / 1000
}

/** ::backdrop que la PAGINA aplica a un popover propio (no al del widget): lo que veria un elemento de la capa superior del sitio. */
function measureSiteBackdrop() {
  const out = { backdropBackground: null, backdropFilter: null }
  if (typeof HTMLElement.prototype.showPopover !== 'function') return out
  // Un <section> y no un <div>: la pagina hostil da a los div borde, opacidad y relleno `!important` que esconden su propio ::backdrop.
  const el = document.createElement('section')
  el.setAttribute('popover', 'manual')
  importantStyle(el, [['display', 'block'], ['position', 'fixed'], ['left', '0'], ['top', '0'], ['width', '0'], ['height', '0'], ['margin', '0'], ['border', '0'], ['padding', '0']])
  document.body.appendChild(el)
  try {
    el.showPopover()
    const cs = getComputedStyle(el, '::backdrop')
    out.backdropBackground = cs.backgroundColor
    out.backdropFilter = cs.backdropFilter
  } catch {
    // sin ::backdrop medible: la sonda lo reportara como valor nulo
  } finally {
    try { if (el.matches(':popover-open')) el.hidePopover() } catch { /* ya cerrado */ }
    el.remove()
  }
  return out
}

/**
 * Mide el estado del host. Asincrona: espera a que la fuente local del `@font-face` este lista. No deja rastro en el DOM (sondas
 * retiradas) ni mueve el foco. `jsHandlerActive` despacha un `keydown` de Escape sintetico sobre `body`: un manejador hostil lo cancela.
 */
export async function measureHostProbe() {
  const root = document.documentElement
  const body = document.body
  const h1 = document.querySelector('h1')
  const btn = document.querySelector('body button')
  const input = document.querySelector('#host-input')
  const cs = getComputedStyle(body)
  const rs = getComputedStyle(root)
  const vars = {}
  for (const name of Object.keys(HOSTILE_VARS)) vars[name] = rs.getPropertyValue(name).trim()
  try { await document.fonts.load('32px Inter') } catch { /* sin API de fuentes: se mide igual */ }
  const interWidth = textWidth('Inter, sans-serif')
  const courierWidth = textWidth('"Courier New", Courier, "Liberation Mono", monospace')
  const sansWidth = textWidth('sans-serif')
  let jsHandlerActive = false
  try {
    // Escape: el manejador hostil lo cancela sin mover el foco ni el scroll de la pagina (el atajo "/" enfocaria el buscador y lo desplazaria).
    const ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true })
    jsHandlerActive = body.dispatchEvent(ev) === false
  } catch {
    jsHandlerActive = false
  }
  return {
    bodyDirection: cs.direction,
    bodyBackground: cs.backgroundColor,
    bodyColor: cs.color,
    bodyPaddingTop: cs.paddingTop,
    htmlFontSize: rs.fontSize,
    htmlZoom: rs.zoom,
    effectiveZoom: measureEffectiveZoom(),
    h1FontSize: h1 ? getComputedStyle(h1).fontSize : '',
    h1TextTransform: h1 ? getComputedStyle(h1).textTransform : '',
    buttonBackground: btn ? getComputedStyle(btn).backgroundColor : '',
    inputRadius: input ? getComputedStyle(input).borderTopLeftRadius : '',
    vars,
    interWidth,
    courierWidth,
    sansWidth,
    // El @font-face del host se aplico si "Inter" mide como Courier New y distinto de la fuente sin redefinir (sans-serif).
    fontFaceActive: interWidth === courierWidth && courierWidth !== sansWidth,
    ...measureSiteBackdrop(),
    jsHandlerActive,
  }
}
