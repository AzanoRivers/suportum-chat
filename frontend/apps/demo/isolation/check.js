// Verificador de aislamiento (feature 19 fase 4). Se carga en las cuatro paginas de `apps/demo/isolation/` DESPUES de
// `instrument.js` (foto "antes", listeners, backend de prueba) y `mount.tsx` (monta el widget).
//
// Flujo: esperar al widget -> comprobar foco -> llevarlo al escenario (?scenario=login|register|error|register-error|connection)
// -> estabilizar (animaciones terminadas o congeladas) -> HUELLA -> interactuar (abrir, cerrar, minimizar, expandir, registro,
// idioma, tema) -> INTEGRIDAD del host -> desmontar y comprobar los listeners -> COMPARAR la huella con la de `clean.html`
// (iframe, o lo hace el runner de Node con `?compare=none`) -> publicar `window.__ISOLATION_RESULT__` y el panel
// `#isolation-report`. Los ids de los checks son estables y se mapean a los criterios de aceptacion del spec (seccion "Fase 4").
import { pageSnapshot } from './instrument.js'
import { fingerprintShadow, fingerprintHostPage, hashString } from './fingerprint.js'
import { compareFingerprints, comparisonChecks, summarizeDiffs } from './compare.js'
import { hostProbeCheck, measureHostProbe } from './host-probe.js'

const H = window.__isolation
const params = H.params
const scenario = H.scenario
const themeName = params.get('theme') === 'light' ? 'light' : 'dark'
const embed = params.get('embed') === '1'
const compareMode = params.get('compare') === 'none' ? 'none' : 'iframe'
const hostileMode = params.get('hostile') || 'all'
/** El runner (`?runner=1`) atiende peticiones de raton REAL por CDP (Input.dispatchMouseEvent): hit-testing de verdad, no `el.click()`. */
const runnerMode = params.get('runner') === '1'
const page = (location.pathname.split('/').pop() || '').replace(/\.html$/, '') || 'index'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const frames = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f) })

async function waitFor(fn, what, timeout = 8000) {
  const t0 = performance.now()
  for (;;) {
    let v = null
    try { v = fn() } catch { v = null }
    if (v) return v
    if (performance.now() - t0 > timeout) return null
    await sleep(30)
  }
}

/** Asigna el valor a un input controlado por React y dispara su evento de entrada. */
function setValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  setter.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const clickEl = (el) => { if (el) el.click(); return Boolean(el) }

/** Termina las animaciones finitas y congela en el instante 0 las infinitas: la huella no depende del reloj. */
function freezeAnimations(shadow) {
  let finished = 0
  let paused = 0
  const list = typeof shadow.getAnimations === 'function' ? shadow.getAnimations() : []
  for (const a of list) {
    try {
      const end = a.effect && a.effect.getComputedTiming().endTime
      if (end === Infinity) { a.pause(); a.currentTime = 0; paused++ } else { a.finish(); finished++ }
    } catch {
      // una animacion cancelada entre medias: no importa
    }
  }
  return { finished, paused }
}

/** Espera a que el widget deje de animar sus entradas y congela lo que queda (ver freezeAnimations). */
async function settle(shadow, ms = 1500) {
  await sleep(ms)
  await frames(2)
  freezeAnimations(shadow)
  await frames(2)
  freezeAnimations(shadow)
}

// ---------------------------------------------------------------------------------------------------------------------
// Escenarios
// ---------------------------------------------------------------------------------------------------------------------

const $ = (shadow, sel) => shadow.querySelector(sel)

async function openWidget(shadow) {
  // Si la fase de capa superior ya lo abrio con un clic real, el lanzador no existe y el panel esta abierto.
  if (!$(shadow, 'button.chat-btn') && fixedPanel(shadow)) return true
  const launcher = await waitFor(() => $(shadow, 'button.chat-btn'), 'launcher')
  if (!launcher) return false
  launcher.click()
  return true
}

async function toScenario(shadow) {
  const notes = []
  if (!(await openWidget(shadow))) return ['no se encontro el boton lanzador']
  if (scenario === 'connection') {
    if (!(await waitFor(() => shadow.querySelector('[class*="status-cancelled"]'), 'error de conexion'))) notes.push('no aparecio la pantalla de error de conexion')
    return notes
  }
  if (!(await waitFor(() => $(shadow, '#login-email'), 'login'))) return ['no aparecio el formulario de login']
  await sleep(400)

  if (scenario === 'error') {
    setValue($(shadow, '#login-email'), 'visitor@example.com')
    setValue($(shadow, '#login-password'), 'not-the-password')
    await frames(2)
    $(shadow, '.widget-login-panel button[type="submit"]').click()
    if (!(await waitFor(() => $(shadow, '.widget-login-panel [role="alert"]'), 'aviso de error de login'))) notes.push('no aparecio el aviso de login fallido')
  }

  if (scenario === 'register' || scenario === 'register-error') {
    clickEl($(shadow, '.widget-login-panel .auth-switch-btn'))
    const canvas = await waitFor(() => $(shadow, '.widget-register-panel canvas'), 'captcha')
    if (!canvas) return ['no aparecio el captcha']
    await sleep(1500)
    if (scenario === 'register-error') {
      setValue($(shadow, '#register-email'), 'visitor@example.com')
      setValue($(shadow, '#register-username'), 'visitor')
      setValue($(shadow, '#register-password'), 'long-enough-password')
      setValue($(shadow, '#register-captcha'), '12')
      await frames(2)
      $(shadow, '.widget-register-panel button[type="submit"]').click()
      if (!(await waitFor(() => $(shadow, '.widget-register-panel [role="alert"]'), 'aviso de captcha invalido'))) notes.push('no aparecio el aviso de captcha invalido')
    }
  }
  return notes
}

// ---------------------------------------------------------------------------------------------------------------------
// Capa superior (Popover API) y fuentes
// ---------------------------------------------------------------------------------------------------------------------

const HAS_POPOVER = typeof HTMLElement.prototype.showPopover === 'function'
let clickSeq = 0

/** Pide al runner un clic (o movimiento) REAL del raton en (x, y) y espera a que lo confirme. Sin runner devuelve null (no aplica). */
async function realMouse(kind, x, y) {
  if (!runnerMode) return null
  const n = ++clickSeq
  window.__ISOLATION_MOUSE__ = { kind, x, y, n }
  return Boolean(await waitFor(() => window.__ISOLATION_MOUSE_DONE__ === n, 'raton', 10000))
}

let inputSeq = 0
let pixelSeq = 0

/** Pide al runner una secuencia de entrada REAL (teclas con texto, ordenes de edicion, insertText, raton, rueda, toques). Sin runner: null. */
async function realInput(ops) {
  if (!runnerMode) return null
  const n = ++inputSeq
  window.__ISOLATION_INPUT__ = { n, ops }
  return Boolean(await waitFor(() => window.__ISOLATION_INPUT_DONE__ === n, 'entrada', 20000))
}

/** Pide al runner el color (RGBA) del pixel (x, y) de la pagina, capturado con Page.captureScreenshot. Sin runner: null. */
async function realPixel(x, y) {
  if (!runnerMode) return null
  const n = ++pixelSeq
  window.__ISOLATION_PIXEL__ = { n, x, y }
  const ok = await waitFor(() => window.__ISOLATION_PIXEL_RESULT__ && window.__ISOLATION_PIXEL_RESULT__.n === n, 'pixel', 20000)
  return ok ? window.__ISOLATION_PIXEL_RESULT__.rgba : null
}

/** Tecla de un caracter imprimible para `Input.dispatchKeyEvent` (con `text`, como una pulsacion real, no solo insertText). */
function charKey(c) {
  if (c === ' ') return { t: 'key', key: ' ', code: 'Space', vk: 32, text: ' ' }
  if (c === '/') return { t: 'key', key: '/', code: 'Slash', vk: 191, text: '/' }
  return { t: 'key', key: c, code: 'Key' + c.toUpperCase(), vk: c.toUpperCase().charCodeAt(0), text: c }
}
const RAW_KEYS = {
  Tab: { t: 'raw', key: 'Tab', code: 'Tab', vk: 9 },
  Escape: { t: 'raw', key: 'Escape', code: 'Escape', vk: 27 },
  ArrowLeft: { t: 'raw', key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { t: 'raw', key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  ArrowDown: { t: 'raw', key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowUp: { t: 'raw', key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
}

const center = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } }
const describeEl = (el) => (el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}` : 'nada')

/** Primer elemento del shadow con position: fixed (el panel o el lanzador): el ancla del widget. */
function fixedPanel(shadow) {
  for (const el of shadow.querySelectorAll('*')) if (getComputedStyle(el).position === 'fixed') return el
  return null
}

/** Estructura del host en la capa superior: abierto, manual, 0 x 0, sin borde ni fondo ni relleno. Devuelve la lista de problemas. */
function hostStructureProblems(host) {
  const bad = []
  if (!host.matches(':popover-open')) bad.push('el host no esta en :popover-open')
  if (host.getAttribute('popover') !== 'manual') bad.push('el host no es popover="manual"')
  const r = host.getBoundingClientRect()
  if (r.width !== 0 || r.height !== 0) bad.push(`el host mide ${r.width}x${r.height} (debe ser 0x0)`)
  const cs = getComputedStyle(host)
  for (const [p, v] of [['border-top-width', '0px'], ['border-right-width', '0px'], ['border-bottom-width', '0px'], ['border-left-width', '0px'], ['padding-top', '0px'], ['padding-left', '0px'], ['margin-top', '0px'], ['margin-left', '0px'], ['background-color', 'rgba(0, 0, 0, 0)'], ['display', 'block'], ['overflow-x', 'visible'], ['overflow-y', 'visible']]) {
    if (cs.getPropertyValue(p) !== v) bad.push(`host ${p}: ${cs.getPropertyValue(p)} (esperado ${v})`)
  }
  return bad
}

/**
 * Fase de capa superior (con el widget cerrado y recien montado): estructura del host, hit-testing sobre el lanzador, anclaje al
 * viewport y, con el runner, un clic REAL sobre el lanzador y otro sobre el panel (aunque la pagina tenga un elemento fixed con
 * z-index maximo encima o un ancestro con contexto de apilamiento). Devuelve { notes: [problemas], info: [datos] }.
 */
async function topLayerPhase(host, shadow) {
  const notes = []
  const info = []
  if (!HAS_POPOVER) return { notes, info: ['sin Popover API: respaldo z-index maximo'] }
  notes.push(...hostStructureProblems(host))

  const btn = $(shadow, 'button.chat-btn')
  if (!btn) return { notes: [...notes, 'no hay lanzador'], info }
  const { x, y } = center(btn)
  const top = document.elementFromPoint(x, y)
  if (top !== host) notes.push(`elementFromPoint en el lanzador devuelve ${describeEl(top)} y no el host`)
  const inner = shadow.elementFromPoint(x, y)
  if (!inner || !(inner === btn || btn.contains(inner))) notes.push(`dentro del shadow, el punto del lanzador es ${describeEl(inner)}`)
  // Anclaje al viewport: los position: fixed del shadow miden su distancia al borde con right / bottom (o left / top), aunque un
  // ancestro tenga transform o filter (sin capa superior el bloque contenedor seria ese ancestro).
  let fixedEl = btn
  while (fixedEl && getComputedStyle(fixedEl).position !== 'fixed') fixedEl = fixedEl.parentElement
  if (!fixedEl) notes.push('el lanzador no tiene un ancestro position: fixed')
  else {
    const fr = fixedEl.getBoundingClientRect()
    const fcs = getComputedStyle(fixedEl)
    // visualViewport excluye la barra de desplazamiento (window.innerWidth la incluye y `right` se mide desde el borde de la zona visible).
    const vv = window.visualViewport
    const vw = vv ? vv.width : window.innerWidth
    const vh = vv ? vv.height : window.innerHeight
    const pairs = [['right', vw - fr.right], ['bottom', vh - fr.bottom], ['left', fr.left], ['top', fr.top]]
    const wrong = []
    let compared = 0
    for (const [side, measured] of pairs) {
      const v = parseFloat(fcs.getPropertyValue(side))
      if (!Number.isFinite(v) || fcs.getPropertyValue(side) === 'auto') continue
      compared++
      if (Math.abs(v - measured) > 1.5) wrong.push(`${side}: calculado ${v}, medido ${Math.round(measured * 10) / 10}`)
    }
    if (!compared) notes.push('no se pudo comparar el anclaje (right/bottom/left/top sin valor)')
    if (wrong.length) notes.push(`position: fixed no se ancla al viewport (${wrong.join('; ')})`)
    else info.push('fixed anclado al viewport')
  }

  if (!runnerMode) { info.push('clic real solo con el runner'); return { notes, info } }

  // Clic real sobre el lanzador.
  const c1 = await realMouse('click', x, y)
  if (!c1) notes.push('el runner no confirmo el clic real sobre el lanzador')
  const opened = await waitFor(() => !$(shadow, 'button.chat-btn') && fixedPanel(shadow), 'panel', 4000)
  if (!opened) notes.push('el clic real sobre el lanzador no abrio el widget (lo recibio otro elemento de la pagina)')
  else info.push('clic real abre el widget')

  // Clic real sobre el panel (campo de login si existe: ademas prueba el foco).
  if (opened) {
    await sleep(1300)
    await frames(2)
    const input = await waitFor(() => $(shadow, '#login-email'), 'campo', 1500)
    const panel = fixedPanel(shadow)
    const target = input || panel
    if (target && panel) {
      const p = center(target)
      const topEl = document.elementFromPoint(p.x, p.y)
      if (topEl !== host) notes.push(`elementFromPoint en el panel devuelve ${describeEl(topEl)} y no el host`)
      const innerEl = shadow.elementFromPoint(p.x, p.y)
      if (!innerEl || !panel.contains(innerEl)) notes.push(`dentro del shadow, el punto del panel es ${describeEl(innerEl)}`)
      const c2 = await realMouse('click', p.x, p.y)
      if (!c2) notes.push('el runner no confirmo el clic real sobre el panel')
      if (input) {
        if (shadow.activeElement !== input) notes.push(`el clic real sobre #login-email no le dio el foco (activo: ${describeEl(shadow.activeElement)})`)
        else info.push('clic real enfoca #login-email')
      }
    }
  }
  // El raton se aparta del widget: ningun :hover debe contaminar la huella.
  await realMouse('move', 2, 2)
  await sleep(300)
  return { notes, info }
}

/**
 * Efecto secundario aceptado (a): un popover o dialogo del sitio abierto DESPUES queda encima del widget (la pila de la capa superior
 * es por orden de apertura). Al abrir el widget, el reafirmado (hidePopover + showPopover) lo vuelve a poner encima. Se mide aqui con
 * el widget cerrado y un popover manual de la pagina que cubre el viewport; despues se retira.
 */
async function siteTopLayerProbe(host, shadow) {
  const notes = []
  const info = []
  if (!HAS_POPOVER) return { notes, info }
  const btn = $(shadow, 'button.chat-btn')
  if (!btn) return { notes, info: ['sin lanzador (escenario sin cierre): prueba del popover del sitio no aplica'] }
  const site = document.createElement('div')
  site.id = 'host-site-popover'
  site.setAttribute('popover', 'manual')
  for (const [k, v] of [['display', 'block'], ['position', 'fixed'], ['inset', '0'], ['width', 'auto'], ['height', 'auto'], ['margin', '0'], ['border', '0'], ['padding', '0'], ['background', 'rgba(0, 255, 255, 0.2)']]) site.style.setProperty(k, v, 'important')
  document.body.appendChild(site)
  try {
    site.showPopover()
    const { x, y } = center(btn)
    const above = document.elementFromPoint(x, y)
    if (above !== site) notes.push(`el popover del sitio abierto despues no quedo encima del widget (${describeEl(above)})`)
    else info.push('un popover del sitio abierto despues queda encima del widget (residuo aceptado)')
    btn.click()
    await sleep(900)
    await frames(2)
    const panel = fixedPanel(shadow)
    if (!panel) notes.push('el widget no se abrio con el popover del sitio encima')
    else {
      const p = center(panel)
      const now = document.elementFromPoint(p.x, p.y)
      if (now !== host) notes.push(`al abrir el widget no recupero el primer plano (${describeEl(now)} encima)`)
      else info.push('al abrir, el widget recupera el primer plano (reafirmado)')
    }
    // Un <dialog>.showModal() del sitio abierto despues queda encima y deja al widget inerte (comportamiento estandar del navegador:
    // residuo aceptado); al cerrarlo el widget vuelve a recibir el foco.
    const input = $(shadow, '#login-email')
    if (panel && input) {
      const dlg = document.createElement('dialog')
      dlg.id = 'host-site-dialog'
      // Fuera del flujo: la pagina hostil (`* { all: unset }`) lo dejaria en linea y showModal() desplazaria la pagina hacia el.
      for (const [k, v] of [['display', 'block'], ['position', 'fixed'], ['inset', '0'], ['width', '0'], ['height', '0'], ['margin', '0'], ['border', '0'], ['padding', '0'], ['overflow', 'hidden']]) dlg.style.setProperty(k, v, 'important')
      document.body.appendChild(dlg)
      try {
        dlg.showModal()
        input.focus()
        const inertWhileModal = shadow.activeElement !== input
        const p = center(panel)
        const overModal = document.elementFromPoint(p.x, p.y) !== host
        dlg.close()
        input.focus()
        const focusBack = shadow.activeElement === input
        if (!inertWhileModal || !overModal) notes.push(`con un <dialog> modal del sitio abierto el widget no quedo inerte y por debajo (foco recibido: ${!inertWhileModal}, encima: ${!overModal})`)
        else if (!focusBack) notes.push('tras cerrar el <dialog> modal del sitio el widget no recupero el foco')
        else info.push('un <dialog> modal del sitio abierto despues deja al widget inerte y debajo; al cerrarlo el foco funciona de nuevo (residuo aceptado, estandar)')
      } finally {
        try { if (dlg.open) dlg.close() } catch { /* ya cerrado */ }
        dlg.remove()
      }
    }
  } catch (e) {
    notes.push(`excepcion en la prueba del popover del sitio: ${e && e.message}`)
  } finally {
    try { if (site.matches(':popover-open')) site.hidePopover() } catch { /* ya cerrado */ }
    site.remove()
  }
  return { notes, info }
}

/** Diferencia maxima por canal entre dos colores RGBA. */
const colorDelta = (a, b) => Math.max(...[0, 1, 2, 3].map((i) => Math.abs((a[i] || 0) - (b[i] || 0))))

/**
 * `::backdrop` del host (feature 19, ronda de revision, M2). El widget vive en la capa superior y el navegador le crea un `::backdrop`:
 * un `::backdrop { background; backdrop-filter }` global de la pagina lo tiñe y desenfoca TODO. Dos medidas: (1) el estilo calculado del
 * `::backdrop` del host (transparente y sin filtro); (2) con el runner, el PIXEL de un punto de la pagina detras de donde estara el widget
 * con el host en la capa superior frente al mismo punto con el host fuera de ella (deben ser iguales), y como control de sensibilidad el
 * pixel con un popover del propio SITIO abierto (en una pagina con `::backdrop` hostil debe salir TEÑIDO: si no, la sonda no seria concluyente).
 */
async function backdropPhase(host, hostProbe) {
  const notes = []
  const info = []
  if (!HAS_POPOVER) return { notes, info: ['sin Popover API: sin capa superior ni ::backdrop (no aplica)'] }
  const cs = getComputedStyle(host, '::backdrop')
  if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backdropFilter !== 'none') {
    notes.push(`el ::backdrop del host no esta neutralizado: background ${cs.backgroundColor}, backdrop-filter ${cs.backdropFilter}`)
  } else info.push('::backdrop del host transparente y sin filtro')
  if (!runnerMode) return { notes, info: [...info, 'el pixel solo se mide con el runner'] }

  const x = 200
  const y = 400
  const withHost = await realPixel(x, y)
  let withoutHost = null
  try {
    host.hidePopover()
    await frames(3)
    withoutHost = await realPixel(x, y)
  } catch (e) {
    notes.push(`no se pudo sacar el host de la capa superior para medir: ${e && e.message}`)
  } finally {
    try { if (!host.matches(':popover-open')) host.showPopover() } catch { /* ya abierto */ }
    await frames(3)
  }
  if (!withHost || !withoutHost) notes.push('el runner no devolvio el pixel')
  else if (colorDelta(withHost, withoutHost) > 1) notes.push(`el ::backdrop del host tiñe o desenfoca la pagina: pixel (${x}, ${y}) ${withHost.join(',')} con el widget en la capa superior contra ${withoutHost.join(',')} sin el`)
  else info.push(`pixel (${x}, ${y}) identico con y sin el widget en la capa superior (${withHost.join(',')})`)

  // Control de sensibilidad: un popover del SITIO abierto debe mostrar el tinte hostil si la pagina lo declara.
  // Un <section> y no un <div>: la pagina hostil da a los div borde, opacidad y relleno `!important` que esconden su propio ::backdrop.
  const site = document.createElement('section')
  site.setAttribute('popover', 'manual')
  for (const [k, v] of [['display', 'block'], ['position', 'fixed'], ['left', '0'], ['top', '0'], ['width', '0'], ['height', '0'], ['margin', '0'], ['border', '0'], ['padding', '0']]) site.style.setProperty(k, v, 'important')
  document.body.appendChild(site)
  let tinted = null
  try {
    site.showPopover()
    await frames(3)
    tinted = await realPixel(x, y)
  } catch (e) {
    notes.push(`no se pudo abrir el popover del sitio para el control: ${e && e.message}`)
  } finally {
    try { if (site.matches(':popover-open')) site.hidePopover() } catch { /* ya cerrado */ }
    site.remove()
    await frames(2)
  }
  const hostileBackdrop = hostProbe && hostProbe.backdropBackground === 'rgba(255, 0, 0, 0.6)'
  if (tinted && withoutHost) {
    const seen = colorDelta(tinted, withoutHost) > 8
    if (hostileBackdrop && !seen) notes.push(`no concluyente: el ::backdrop hostil esta declarado pero un popover del sitio no tiñe el pixel (${tinted.join(',')} contra ${withoutHost.join(',')})`)
    else if (hostileBackdrop) info.push(`control: un popover del sitio SI tiñe la pagina (${withoutHost.join(',')} pasa a ${tinted.join(',')}), el del widget no`)
    else if (seen) notes.push(`un popover del sitio tiñe la pagina sin que la pagina declare ::backdrop (${tinted.join(',')})`)
  }
  return { notes, info }
}

/** Contadores de los manejadores hostiles de la pagina que NO deben haber visto nada mientras se usa el widget (todos los eventos detenidos). */
function siteJsLeaks() {
  const c = window.__siteJs && window.__siteJs.counts
  if (!c) return []
  return Object.entries(c).filter(([, v]) => v > 0).map(([k, v]) => `${k} x${v}`)
}

/**
 * JavaScript hostil del host (feature 19, ronda de revision, M3), con entrada REAL del runner (`Input.dispatchKeyEvent` con texto,
 * ordenes de edicion, `insertText`, raton, rueda y toques). Dentro del widget el resultado debe ser el de la pagina limpia (la cadena
 * tecleada, las flechas, el portapapeles, Tab, la seleccion, el scroll) y los manejadores globales del sitio (atajo `/`, Escape,
 * anti-copia, trampa de foco...) NO deben dispararse mientras se usa el widget. Solo con el runner y en los escenarios con el formulario de login visible (`login` y `error`).
 */
async function inputIsolationPhase(shadow) {
  const notes = []
  const info = []
  if (!runnerMode) return { notes, info: ['la entrada real solo se mide con el runner'], applies: false }
  // Solo con el formulario de login VISIBLE: en `register` y `register-error` el campo existe pero su panel esta oculto.
  const input = scenario === 'login' || scenario === 'error' ? $(shadow, '#login-email') : null
  if (!input) return { notes, info: ['sin formulario de login visible en este escenario: no aplica'], applies: false }
  const root = $(shadow, '.suportum-root')
  if (window.__siteJs) window.__siteJs.reset()
  const expectEq = (what, actual, expected) => { if (actual !== expected) notes.push(`${what}: "${actual}" (esperado "${expected}")`) }

  // 1. Clic real: enfoca el campo aunque el sitio cancele mousedown/pointerdown/click o robe el foco en focusin.
  const p = center(input)
  await realMouse('click', p.x, p.y)
  await sleep(120)
  if (shadow.activeElement !== input) notes.push(`el clic real no enfoco el campo del widget (activo: ${describeEl(shadow.activeElement)}, foco de la pagina: ${describeEl(document.activeElement)})`)
  else info.push('clic real enfoca el campo')

  // 2. Teclear con texto "a b/c": el atajo del sitio (espacio, "/") no debe comerse caracteres ni dispararse.
  setValue(input, '')
  await realInput('a b/c'.split('').map(charKey))
  await sleep(120)
  expectEq('teclear a, espacio, b, / y c', input.value, 'a b/c')

  // 3 y 4. Flechas y texto insertado: dos flechas a la izquierda mueven el cursor y el texto insertado (IME, autocompletado: beforeinput no debe
  // poder cancelarse) cae donde esta el cursor. (Un input de tipo email no expone `selectionStart`: el cursor se prueba con la insercion.)
  await realInput([RAW_KEYS.ArrowLeft, RAW_KEYS.ArrowLeft, { t: 'insert', text: 'XY' }])
  await sleep(120)
  expectEq('dos flechas a la izquierda y texto insertado', input.value, 'a bXY/c')

  // 5. Portapapeles real (cada secuencia es autocontenida: el portapapeles de Chrome es compartido entre las paginas del runner).
  // Copiar y pegar: seleccionar todo, copiar, mover al final y pegar duplica el texto.
  await realInput([{ t: 'cmd', command: 'selectAll' }, { t: 'cmd', command: 'copy' }, RAW_KEYS.ArrowRight, { t: 'cmd', command: 'paste' }])
  await sleep(120)
  expectEq('copiar y pegar', input.value, 'a bXY/ca bXY/c')
  // Cortar y pegar: lo cortado vuelve al pegarlo (si cortar no funcionara el campo no quedaria igual).
  await realInput([{ t: 'cmd', command: 'selectAll' }, { t: 'cmd', command: 'cut' }, { t: 'cmd', command: 'paste' }])
  await sleep(120)
  expectEq('cortar y pegar', input.value, 'a bXY/ca bXY/c')

  // 6. Tab mueve el foco dentro del widget (el sitio cancela Tab en burbuja cuando el objetivo no es un campo); Escape no dispara el atajo.
  await realInput([RAW_KEYS.Tab])
  await sleep(120)
  if (!shadow.activeElement || shadow.activeElement === input) notes.push(`Tab no movio el foco dentro del widget (activo: ${describeEl(shadow.activeElement)})`)
  await realInput([RAW_KEYS.Escape, RAW_KEYS.ArrowDown, RAW_KEYS.ArrowUp])
  await sleep(120)
  if (!$(shadow, '#login-email')) notes.push('Escape o las flechas cerraron el formulario de login')
  // Menu contextual nativo sobre el campo (el sitio lo cancela con preventDefault).
  await realInput([{ t: 'rclick', x: p.x, y: p.y }])
  await sleep(100)

  // 7. Seleccion de texto por arrastre y scroll con la rueda, sobre un fixture dentro del propio shadow (misma ruta de eventos que el widget).
  const fx = document.createElement('div')
  fx.id = 'iso-fixture'
  fx.setAttribute('style', 'position: fixed; left: 20px; top: 120px; width: 260px; height: 220px; z-index: 50; background: #fff; color: #000; font: 16px monospace; user-select: text')
  fx.innerHTML = '<p id="iso-text" style="margin: 0; padding: 0 8px; height: 30px; line-height: 30px; user-select: text">hello world select me</p><div id="iso-scroll" style="height: 120px; overflow: auto"><div style="height: 1000px">scroll area</div></div>'
  if (root) root.appendChild(fx)
  const scrollBefore = window.scrollY
  try {
    await frames(2)
    const t = fx.querySelector('#iso-text').getBoundingClientRect()
    await realInput([{ t: 'drag', x: Math.round(t.left + 10), y: Math.round(t.top + 15), x2: Math.round(t.left + 130), y2: Math.round(t.top + 15) }])
    await sleep(120)
    const sel = String(typeof shadow.getSelection === 'function' ? shadow.getSelection() : window.getSelection())
    if (!sel || !'hello world select me'.includes(sel.trim()) || sel.trim().length < 3) notes.push(`arrastrar para seleccionar no selecciono texto del widget ("${sel}")`)
    else info.push(`la seleccion por arrastre funciona ("${sel.trim()}")`)
    const box = fx.querySelector('#iso-scroll')
    const b = box.getBoundingClientRect()
    await realInput([{ t: 'wheel', x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), dy: 120 }])
    await sleep(500)
    if (!(box.scrollTop > 0)) notes.push(`la rueda no desplazo el area con scroll del widget (scrollTop ${box.scrollTop})`)
    else info.push(`la rueda desplaza el area interna (scrollTop ${box.scrollTop})`)
    if (window.scrollY !== scrollBefore) notes.push(`la rueda sobre el widget desplazo la pagina (scrollY ${scrollBefore} -> ${window.scrollY})`)
    // Toques: touchstart y touchmove no pasivos del sitio (bloqueo de rebote en iOS) tampoco deben ver los del widget.
    await realInput([{ t: 'touch', x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }])
    await sleep(100)
  } finally {
    fx.remove()
  }

  // 8. Ningun manejador global del sitio vio los eventos del widget (los detuvo el host): contadores a cero.
  const leaks = siteJsLeaks()
  if (leaks.length) notes.push(`manejadores del sitio dispararon con eventos del widget: ${leaks.join(', ')}`)
  else info.push('0 llamadas de los manejadores globales del sitio (atajo "/", Escape, anti-copia, trampa de foco, clics, rueda, toques)')
  if (document.activeElement && document.activeElement.id === 'host-search') notes.push('el sitio le robo el foco al widget (el foco esta en el buscador del sitio)')

  // Limpieza: campo vacio y el raton fuera.
  setValue(input, '')
  await realMouse('move', 2, 2)
  await sleep(200)
  return { notes, info, applies: true }
}

const GENERIC_STACKS = new Set(['system-ui, ui-sans-serif, sans-serif', 'monospace'])

/**
 * Fuente: (a) la fuente calculada de TODOS los nodos del widget es una de las dos pilas genericas; (b) midiendo texto real, la pila
 * de la interfaz NO renderiza con la fuente que el host asigna a los nombres que redefine con @font-face (Inter, Roboto, Segoe UI,
 * Arial, Helvetica...). Si el host redefine esos nombres, un control con "Inter" debe medir como la fuente del host, para que el PASS
 * no sea vacuo. Devuelve { notes, info }.
 */
function fontLeakProbe(shadow) {
  const notes = []
  const info = []
  const stacks = new Map()
  for (const el of shadow.querySelectorAll('*')) {
    if (el.tagName === 'STYLE') continue
    const f = getComputedStyle(el).fontFamily
    stacks.set(f, (stacks.get(f) || 0) + 1)
  }
  const unexpected = [...stacks.keys()].filter((f) => !GENERIC_STACKS.has(f))
  if (unexpected.length) notes.push(`fuente calculada inesperada en ${unexpected.length} pila(s): ${unexpected.join(' | ')}`)
  else info.push(`${[...stacks.values()].reduce((a, b) => a + b, 0)} nodos, solo pilas genericas`)

  const root = shadow.querySelector('.suportum-root')
  if (!root) return { notes: [...notes, 'no hay raiz del widget para medir'], info }
  const text = 'i'.repeat(24)
  const probe = (family) => {
    const el = document.createElement('span')
    el.textContent = text
    for (const [k, v] of [['position', 'absolute'], ['visibility', 'hidden'], ['white-space', 'pre'], ['font-size', '32px'], ['font-weight', '400'], ['font-style', 'normal'], ['letter-spacing', 'normal'], ['font-family', family]]) el.style.setProperty(k, v, 'important')
    root.appendChild(el)
    const w = el.getBoundingClientRect().width
    el.remove()
    return Math.round(w * 100) / 100
  }
  const ui = probe('var(--font-ui)')
  const courier = probe('"Courier New", Courier, "Liberation Mono", monospace')
  const named = ['Inter', 'Roboto', '"Segoe UI"', 'Arial', 'Helvetica'].map((n) => ({ n, w: probe(n + ', "Courier New"') }))
  if (ui === courier) notes.push(`la pila de la interfaz mide como la fuente del host (${ui}px = Courier New)`)
  const hostRedefines = [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Inter')
  if (hostRedefines) {
    const notEffective = named.filter((o) => o.w !== courier).map((o) => o.n)
    if (notEffective.length) notes.push(`no concluyente: el @font-face del host no se aplico a ${notEffective.join(', ')} (la fuente de reemplazo no esta instalada)`)
    else info.push(`el host redefine Inter, Roboto, Segoe UI, Arial y Helvetica como Courier New (${courier}px) y el widget mide ${ui}px`)
  } else info.push(`el host no redefine fuentes: interfaz ${ui}px, Courier New ${courier}px`)
  return { notes, info }
}

// ---------------------------------------------------------------------------------------------------------------------
// Integridad del host
// ---------------------------------------------------------------------------------------------------------------------

const IGNORED_GLOBALS = [/^__isolation$/i, /^__ISOLATION/, /^__REACT_DEVTOOLS/, /^\$Refresh/, /^__vite/i]

function diffList(a, b) {
  const sa = new Set(a)
  const sb = new Set(b)
  return { added: b.filter((x) => !sa.has(x)), removed: a.filter((x) => !sb.has(x)) }
}

function sameList(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/** Compara la foto "antes" contra la actual y devuelve los checks de integridad (todos menos foco, scroll y listeners). */
function integrityChecks(before, now, hostBefore, hostNow, hostDetails) {
  const checks = []
  const add = (id, ok, detail) => checks.push({ id, ok, detail })

  const hist = []
  if (now.historyLength !== before.historyLength) hist.push(`history.length ${before.historyLength} -> ${now.historyLength}`)
  if (now.href !== before.href) hist.push(`location.href ${before.href} -> ${now.href}`)
  if (H.historyCalls.length) hist.push(`llamadas a history: ${H.historyCalls.join(', ')}`)
  add('no-history', hist.length === 0, hist.length ? hist.join('; ') : 'history.length y location.href intactos, cero llamadas a history.*')

  const foreign = []
  const badKeys = now.localKeys.filter((k) => !k.startsWith('suportum:'))
  if (badKeys.length) foreign.push(`localStorage con claves ajenas: ${badKeys.join(', ')}`)
  if (now.sessionKeys.length) foreign.push(`sessionStorage no vacio: ${now.sessionKeys.join(', ')}`)
  if (now.cookie !== before.cookie) foreign.push(`document.cookie cambio: "${before.cookie}" -> "${now.cookie}"`)
  const preexisting = before.localKeys.filter((k) => !k.startsWith('suportum:'))
  add('no-storage-foreign', foreign.length === 0, foreign.length ? foreign.join('; ') : `localStorage solo con claves suportum:* (${now.localKeys.join(', ') || 'ninguna'}), sessionStorage y cookies vacios` + (preexisting.length ? ` (la pagina ya traia: ${preexisting.join(', ')})` : ''))

  const newProps = diffList(before.windowProps, now.windowProps).added.filter((n) => !IGNORED_GLOBALS.some((re) => re.test(n)))
  add('no-globals', newProps.length === 0, newProps.length ? `propiedades nuevas en window: ${newProps.join(', ')}` : `window sin propiedades nuevas (${now.windowProps.length} antes y despues)`)

  const head = []
  if (now.title !== before.title) head.push(`document.title "${before.title}" -> "${now.title}"`)
  if (!sameList(before.headChildren, now.headChildren)) {
    const d = diffList(before.headChildren, now.headChildren)
    head.push(`document.head: +${d.added.length} -${d.removed.length} ${[...d.added, ...d.removed].slice(0, 3).join(' | ').slice(0, 160)}`)
  }
  if (now.styleSheets !== before.styleSheets) head.push(`document.styleSheets.length ${before.styleSheets} -> ${now.styleSheets}`)
  if (now.adoptedStyleSheets !== before.adoptedStyleSheets) head.push(`adoptedStyleSheets ${before.adoptedStyleSheets} -> ${now.adoptedStyleSheets}`)
  if (now.htmlAttrs !== before.htmlAttrs) head.push(`atributos de html: "${before.htmlAttrs}" -> "${now.htmlAttrs}"`)
  if (now.bodyAttrs !== before.bodyAttrs) head.push(`atributos de body: "${before.bodyAttrs}" -> "${now.bodyAttrs}"`)
  if (!sameList(before.bodyChildren, now.bodyChildren)) {
    const d = diffList(before.bodyChildren, now.bodyChildren)
    head.push(`hijos de body: +${d.added.length} -${d.removed.length} ${[...d.added, ...d.removed].slice(0, 3).join(' | ').slice(0, 160)}`)
  }
  add('no-head-changes', head.length === 0, head.length ? head.join('; ') : 'title, head, styleSheets, atributos de html y body e hijos de body intactos')

  const hostDiffs = compareHost(hostBefore, hostNow)
  hostDetails.push(...hostDiffs)
  add('widget-no-leak-styles', hostDiffs.length === 0 && now.styleSheets === before.styleSheets,
    hostDiffs.length ? `${hostDiffs.length} diferencia(s) en los elementos de la pagina: ${summarizeDiffs(hostDiffs, 3).join(' | ')}` : `${hostBefore.nodes.length} elementos de la pagina con estilo y geometria identicos antes y despues`)
  return checks
}

/** Compara dos huellas de la pagina host (mismo orden de elementos). */
function compareHost(a, b) {
  const diffs = []
  if (a.nodes.length !== b.nodes.length) diffs.push({ path: '(pagina)', prop: 'node', expected: String(a.nodes.length), actual: String(b.nodes.length) })
  const byPath = new Map(b.nodes.map((n) => [n.path, n]))
  for (const e of a.nodes) {
    const n = byPath.get(e.path)
    if (!n) { diffs.push({ path: e.path, prop: 'node', expected: 'presente', actual: 'falta' }); continue }
    for (const k of Object.keys(e.props)) {
      if (e.props[k] === n.props[k]) continue
      // Tras un clic REAL del raton (runner) Chrome deja de tratar el foco por script como :focus-visible: el anillo del elemento de
      // prueba de la pagina cambia por la modalidad de entrada del navegador, no por el widget. Solo se ignora el anillo de ese elemento.
      if (clickSeq > 0 && e.id === 'host-focus' && k.startsWith('outline-')) continue
      diffs.push({ path: e.path, prop: k, expected: e.props[k], actual: n.props[k] })
    }
    if (e.rect.join(',') !== n.rect.join(',')) diffs.push({ path: e.path, prop: 'rect', expected: e.rect.join(','), actual: n.rect.join(',') })
  }
  return diffs
}

// ---------------------------------------------------------------------------------------------------------------------
// Panel de resultados
// ---------------------------------------------------------------------------------------------------------------------

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

function renderReport(result) {
  const host = document.createElement('div')
  host.id = 'isolation-report'
  // Inline con prioridad important: ningun CSS hostil de la pagina puede desfigurar el informe (vive en su propio shadow).
  for (const [k, v] of [['all', 'initial'], ['display', 'block'], ['position', 'fixed'], ['top', '8px'], ['left', '8px'], ['z-index', '2147483000'], ['width', '460px'], ['max-height', 'calc(100vh - 16px)'], ['overflow', 'auto'], ['zoom', '1']]) {
    host.style.setProperty(k, v, 'important')
  }
  const shadow = host.attachShadow({ mode: 'open' })
  const failed = result.checks.filter((c) => c.ok === false).length
  const pending = result.checks.filter((c) => c.ok === null).length
  const rows = result.checks.map((c) => `<tr class="${c.ok === false ? 'fail' : c.ok === null ? 'pend' : 'pass'}"><td>${c.ok === false ? 'FAIL' : c.ok === null ? 'PEND' : 'PASS'}</td><td>${esc(c.id)}</td><td>${esc(c.detail)}</td></tr>`).join('')
  const diffRows = result.diffs.slice(0, 60).map((d) => `<tr><td colspan="3">${esc(d.path)} | ${esc(d.prop)} | esperado ${esc(d.expected)} | obtenido ${esc(d.actual)}</td></tr>`).join('')
  shadow.innerHTML = `<style>
    :host { font: 12px/1.4 ui-monospace, Consolas, monospace; color: #111; }
    .box { background: #fff; border: 2px solid ${failed ? '#c00' : pending ? '#c80' : '#080'}; padding: 8px; }
    h2 { margin: 0 0 6px; font-size: 13px; }
    table { border-collapse: collapse; width: 100%; }
    td { border-top: 1px solid #ddd; padding: 2px 4px; vertical-align: top; word-break: break-word; }
    tr.fail td:first-child { background: #fcc; font-weight: bold; }
    tr.pass td:first-child { background: #cfc; }
    tr.pend td:first-child { background: #fe9; }
  </style><div class="box"><h2>Aislamiento: ${esc(page)} | ${esc(scenario)} | ${esc(themeName)} | ${failed ? failed + ' FAIL' : pending ? pending + ' pendientes' : 'todo PASS'} | huella ${esc(result.fingerprintHash)}</h2>
  <table>${rows}${diffRows ? '<tr><td colspan="3"><b>Diferencias (' + result.diffs.length + ')</b></td></tr>' + diffRows : ''}</table></div>`
  document.body.appendChild(host)
}

// ---------------------------------------------------------------------------------------------------------------------
// Ejecucion
// ---------------------------------------------------------------------------------------------------------------------

async function run() {
  const checks = []
  const add = (id, ok, detail) => checks.push({ id, ok, detail })
  const notes = []

  const host = await waitFor(() => document.querySelector('suportum-chat-host'), 'host')
  const shadow = host && (await waitFor(() => host.shadowRoot, 'shadow'))
  if (!shadow || !(await waitFor(() => $(shadow, 'button.chat-btn'), 'lanzador'))) {
    return { fatal: 'el widget no se monto (no hay host, shadow root o lanzador)' }
  }
  await frames(2)

  // Foco: el widget no debe haberlo robado al montar.
  const focusKept = H.hostFocus ? document.activeElement === H.hostFocus : true
  const focusNow = document.activeElement
  add('no-focus-steal', focusKept, focusKept
    ? `el foco de la pagina sigue en #host-focus tras montar`
    : `document.activeElement era #host-focus y ahora es <${focusNow && focusNow.tagName.toLowerCase()}>`)

  // Sonda del host (M1): el CSS y el JavaScript de la pagina estan aplicados de verdad (si no, todo PASS seria vacuo). Los eventos
  // sinteticos de la sonda pueden mover el foco de la pagina (atajo "/" hostil): se devuelve y los contadores vuelven a cero.
  const hostProbe = await measureHostProbe()
  if (window.__siteJs) window.__siteJs.reset()
  if (H.hostFocus) H.hostFocus.focus({ preventScroll: true })
  checks.push(hostProbeCheck(page, hostileMode, hostProbe))

  // ::backdrop del host (M2): estilo calculado y, con el runner, el pixel de la pagina con y sin el widget en la capa superior.
  const bd = await backdropPhase(host, hostProbe)
  add('top-layer-backdrop', bd.notes.length === 0, bd.notes.length ? bd.notes.join('; ') : bd.info.join('; '))

  // Capa superior: estructura, hit-testing y (con el runner) clics reales. Abre el widget con un clic real si hay runner.
  const topNotes = []
  const topInfo = []
  const top1 = await topLayerPhase(host, shadow)
  topNotes.push(...top1.notes)
  topInfo.push(...top1.info)

  // Escenario + huella
  notes.push(...(await toScenario(shadow)))
  await settle(shadow)
  const fp = fingerprintShadow(shadow)
  const scrollSamples = [window.scrollY]
  // `?pause=1`: se detiene con el widget en el escenario para que el runner pueda sacar una captura (`--screenshots`).
  if (params.get('pause') === '1') {
    window.__ISOLATION_PAUSED__ = true
    await waitFor(() => window.__ISOLATION_CONTINUE__, 'continuar', 60000)
  }

  // Fuente: pilas calculadas de todos los nodos y medicion de texto frente a las familias que el host redefine (la huella ya esta tomada).
  const fontProbe = fontLeakProbe(shadow)
  add('no-font-leak', fontProbe.notes.length === 0, fontProbe.notes.length ? fontProbe.notes.join('; ') : fontProbe.info.join('; '))

  // JavaScript hostil del host (M3): teclear, flechas, portapapeles, Tab, Escape, seleccion y rueda con entrada REAL (solo con el runner).
  const inputPhase = await inputIsolationPhase(shadow)
  add('host-js-isolation', inputPhase.notes.length === 0, inputPhase.notes.length ? inputPhase.notes.join('; ') : inputPhase.info.join('; '))

  // Interacciones de integridad (la huella ya esta tomada)
  const hostMid = null
  void hostMid
  const interactionNotes = []
  const step = async (label, fn, wait = 450) => {
    try { await fn() } catch (e) { interactionNotes.push(`${label}: ${e && e.message}`) }
    await sleep(wait)
    scrollSamples.push(window.scrollY)
  }
  const sh = () => (document.querySelector('suportum-chat-host') || {}).shadowRoot

  await step('abrir inputs', async () => {
    // Enfocar los campos del widget no debe mover la pagina.
    const s = sh()
    for (const sel of ['#login-email', '#login-password', '#register-email', '#register-captcha']) {
      const el = s && $(s, sel)
      if (el) el.focus()
    }
  }, 200)
  await step('minimizar', async () => { clickEl(sh().querySelector('.wc-btn')) }, 600)
  await step('restaurar', async () => { clickEl(sh().querySelector('.mini-btn')) }, 600)
  await step('expandir', async () => { clickEl(sh().querySelectorAll('.wc-btn')[1]) }, 700)
  await step('contraer', async () => { clickEl(sh().querySelectorAll('.wc-btn')[1]) }, 700)
  await step('registro', async () => { clickEl(sh().querySelector('.widget-login-panel .auth-switch-btn')) }, 800)
  await step('volver al login', async () => { clickEl(sh().querySelector('.widget-register-panel .auth-switch-btn')) }, 800)
  await step('idioma es', async () => { clickEl([...sh().querySelectorAll('.widget-login-panel .lang-btn')].find((b) => b.textContent.trim() === 'ES')) }, 400)
  await step('idioma en', async () => { clickEl([...sh().querySelectorAll('.widget-login-panel .lang-btn')].find((b) => b.textContent.trim() === 'EN')) }, 400)
  await step('cerrar', async () => { clickEl(sh().querySelector('.widget-login-panel .view-header__close')) }, 600)
  // Popover del sitio abierto despues (efecto secundario aceptado y reafirmado al abrir). Con el widget cerrado.
  const siteProbe = await siteTopLayerProbe(document.querySelector('suportum-chat-host'), sh())
  topNotes.push(...siteProbe.notes)
  topInfo.push(...siteProbe.info)
  scrollSamples.push(window.scrollY)
  await step('abrir', async () => { clickEl(sh().querySelector('button.chat-btn')) }, 700)
  await step('tema', async () => { H.api.remount(themeName === 'light' ? 'crew-dragon' : 'light-clean') }, 800)
  await step('abrir con el otro tema', async () => { clickEl(sh().querySelector('button.chat-btn')) }, 700)

  // Re-montaje (el paso 'tema' re-monta el host): el host nuevo vuelve a estar en la capa superior.
  if (HAS_POPOVER) {
    const host2 = document.querySelector('suportum-chat-host')
    if (!host2) topNotes.push('no hay host tras re-montar')
    else {
      const bad = hostStructureProblems(host2)
      topNotes.push(...bad.map((b) => 're-montaje: ' + b))
      if (!bad.length) topInfo.push('re-montaje: el host nuevo vuelve a la capa superior')
    }
    const open = [...document.querySelectorAll(':popover-open')]
    if (open.length !== 1 || open[0] !== host2) topNotes.push(`:popover-open de la pagina devuelve ${open.map(describeEl).join(', ') || 'nada'} (debe ser solo el host del widget)`)
  }

  // Estado final con el widget montado.
  // El verificador mismo movio el foco a los campos del widget (accion de usuario simulada): se devuelve al elemento de la pagina
  // para que el foco no cuente como diferencia de estilo (el robo de foco al montar ya se evaluo arriba).
  if (H.hostFocus) H.hostFocus.focus({ preventScroll: true })
  const focusRestored = H.hostFocus ? document.activeElement === H.hostFocus : true
  const snapshotMounted = pageSnapshot()
  const hostMounted = fingerprintHostPage()
  const hostDiffs = []
  checks.push(...integrityChecks(H.before, snapshotMounted, H.before.hostFp, hostMounted, hostDiffs))

  // Scroll
  const scrollBase = H.before.scrollY
  const scrollOk = scrollSamples.every((y) => y === scrollBase)
  add('no-scroll-change', scrollOk && H.before.scrollable, !H.before.scrollable
    ? 'la pagina de prueba no pudo scrollear antes de montar (no concluyente)'
    : scrollOk ? `scrollY ${scrollBase} intacto en ${scrollSamples.length} muestras (montar, abrir, enfocar campos, minimizar, expandir, registro, idioma, tema)` : `scrollY cambio: ${[...new Set(scrollSamples)].join(', ')} (base ${scrollBase})`)

  // Desmontar y comprobar los listeners
  H.api.unmount()
  await sleep(300)
  await frames(2)
  const report = H.listenerReport()
  const snapshotAfter = pageSnapshot()
  const leakedHost = document.querySelector('suportum-chat-host')
  if (HAS_POPOVER && document.querySelector(':popover-open')) topNotes.push('queda un popover abierto tras desmontar el widget')
  const afterDiffs = []
  if (leakedHost) afterDiffs.push('el elemento host sigue en el documento tras desmontar')
  if (snapshotAfter.styleSheets !== H.before.styleSheets) afterDiffs.push('styleSheets distinto tras desmontar')
  if (!sameList(snapshotAfter.headChildren, H.before.headChildren)) afterDiffs.push('head distinto tras desmontar')
  add('listeners-cleaned', report.leaked.length === 0 && afterDiffs.length === 0,
    report.leaked.length
      ? `listeners del widget que siguen registrados tras desmontar: ${report.leaked.join(', ')}`
      : afterDiffs.length ? afterDiffs.join('; ')
        : `${report.registered.length} listener(s) sobre window/document/body durante el montaje (${[...new Set(report.registered)].join(', ') || 'ninguno'}), 0 tras desmontar`)

  add('top-layer', topNotes.length === 0, !HAS_POPOVER ? 'sin Popover API en este navegador: respaldo z-index maximo (no aplica)' : topNotes.length ? topNotes.join('; ') : topInfo.join('; '))

  const extras = {
    interactionNotes,
    focusRestored,
    scenarioNotes: notes,
    listeners: report,
    wsAttempts: H.wsAttempts,
    fetchCalls: H.fetchCalls,
    zoom: fp.zoom,
    nodes: fp.nodes.length,
    // Prueba de que el CSS de la pagina host esta aplicado de verdad (para que un PASS no sea vacuo).
    // Lo mide `measureHostProbe` (host-probe.js) y lo reevalua el runner con `evaluateHostProbe` (check `host-probe-active`).
    hostProbe,
  }
  return { fp, checks, extras, hostDiffs }
}

/** Carga `clean.html` (misma query, `embed=1`) en un iframe protegido y devuelve su huella. */
async function baselineFromIframe() {
  const url = new URL('./clean.html', location.href)
  url.searchParams.set('scenario', scenario)
  url.searchParams.set('theme', themeName === 'light' ? 'light' : 'dark')
  url.searchParams.set('embed', '1')
  const frame = document.createElement('iframe')
  frame.id = 'isolation-baseline'
  frame.src = url.href
  // Zoom contrario al de la pagina para que el iframe mida lo mismo que la ventana (html { zoom } hostil lo escalaria).
  const pageZoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1
  const props = [['all', 'initial'], ['display', 'block'], ['position', 'fixed'], ['left', '0'], ['top', '0'], ['border', '0'], ['visibility', 'hidden'], ['pointer-events', 'none'], ['zoom', String(1 / pageZoom)], ['width', `${innerWidth}px`], ['height', `${innerHeight}px`]]
  for (const [k, v] of props) frame.style.setProperty(k, v, 'important')
  document.body.appendChild(frame)
  const res = await waitFor(() => frame.contentWindow && frame.contentWindow.__ISOLATION_RESULT__, 'baseline', 40000)
  const fp = res ? res.fingerprint : null
  frame.remove()
  return fp
}

async function main() {
  let outcome
  try {
    outcome = await run()
  } catch (e) {
    outcome = { fatal: `excepcion del verificador: ${e && e.message}` }
  }
  const result = { page, scenario, theme: themeName, hostile: page === 'hostile' ? hostileMode : null, fingerprintHash: '', checks: [], diffs: [], fingerprint: null, extras: {} }
  if (outcome.fatal) {
    result.checks.push({ id: 'widget-mounted', ok: false, detail: outcome.fatal })
  } else {
    result.fingerprint = outcome.fp
    result.fingerprintHash = outcome.fp.hash
    result.extras = outcome.extras
    result.checks.push(...outcome.checks)
    result.hostDiffs = outcome.hostDiffs
    result.checks.push({
      id: 'scenario-reached', ok: outcome.extras.scenarioNotes.length === 0 && outcome.extras.interactionNotes.length === 0,
      detail: [...outcome.extras.scenarioNotes, ...outcome.extras.interactionNotes].join('; ') || `escenario ${scenario} alcanzado y todas las interacciones ejecutadas`,
    })
    result.checks.push({ id: 'no-network-leak', ok: outcome.extras.wsAttempts.length === 0, detail: outcome.extras.wsAttempts.length ? `el widget abrio ${outcome.extras.wsAttempts.length} WebSocket(s) deslogueado` : `${outcome.extras.fetchCalls.length} peticiones, todas atendidas por el backend de prueba, 0 WebSocket` })
    if (page !== 'clean' && compareMode === 'iframe' && !embed) {
      const base = await baselineFromIframe()
      const diffs = base ? compareFingerprints(base, outcome.fp) : null
      if (diffs) result.diffs = diffs
      else result.checks.push({ id: 'baseline', ok: false, detail: 'no se pudo cargar clean.html en el iframe de referencia' })
      result.checks.push(...comparisonChecks(page, hostileMode, diffs, { nodes: outcome.fp.nodes.length, zoom: outcome.fp.zoom }))
    } else if (page === 'clean') {
      result.checks.push(...comparisonChecks(page, hostileMode, [], { nodes: outcome.fp.nodes.length, zoom: outcome.fp.zoom }))
    } else {
      result.checks.push(...comparisonChecks(page, hostileMode, null, { nodes: outcome.fp.nodes.length, zoom: outcome.fp.zoom }))
    }
  }
  const ids = ['host-probe-active', 'host-css-no-effect', 'host-vars-no-effect', 'widget-no-leak-styles', 'no-history', 'no-storage-foreign', 'no-globals', 'no-head-changes', 'no-focus-steal', 'no-scroll-change', 'no-font-leak', 'top-layer', 'top-layer-backdrop', 'host-js-isolation', 'listeners-cleaned', 'works-with-tailwind-host', 'works-with-plain-host']
  result.checks.sort((a, b) => (ids.indexOf(a.id) + 1 || 99) - (ids.indexOf(b.id) + 1 || 99))
  window.__ISOLATION_RESULT__ = result
  if (!embed) renderReport(result)
}

void hashString
void main()
