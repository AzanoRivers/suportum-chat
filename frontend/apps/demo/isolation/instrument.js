// Instrumentacion de las paginas de aislamiento (feature 19 fase 4). Es el PRIMER modulo de cada pagina: se ejecuta antes de que
// cargue el bundle del widget (los scripts de modulo sin async corren en orden de documento), asi que:
//
//   1. toma la FOTO "antes" de la pagina host (titulo, historial, head, hojas de estilo, atributos de html/body, hijos del
//      body, propiedades de window, claves de storage);
//   2. instrumenta `EventTarget.prototype.addEventListener/removeEventListener` para listar los listeners que el widget
//      registra sobre window/document/body/html y comprobar al desmontar que no queda ninguno;
//   3. cuenta las llamadas a `history.*` (cero pushState), a `WebSocket` (el widget deslogueado no debe conectar nada) y
//      sustituye `window.fetch` por un backend de prueba DETERMINISTA (ver `fakeBackend` mas abajo);
//   4. enfoca el elemento de prueba `#host-focus` de la pagina para poder detectar un robo de foco al montar.
//
// Todo cuelga de UN solo global, `window.__isolation`, que la foto "antes" excluye por nombre. Sin dependencias.

import { fingerprintHostPage } from './fingerprint.js'

// MODO LIVE (feature 19, spec seccion 11): `?live=<apiUrl>&apiKey=<key>&user=<rol>&now=<ISO>`. Red REAL contra un backend temporal: aqui
// NO se sustituyen ni `fetch` ni `WebSocket`. Solo se congela el tiempo (Date.now y new Date() devuelven `now`, asi los textos relativos
// y los separadores de fecha salen identicos entre paginas) y se mantiene Math.random determinista. Los temporizadores (setTimeout,
// requestAnimationFrame) siguen siendo reales. `performance.now` no se toca.
const LIVE_PARAMS = new URLSearchParams(location.search)
const LIVE = LIVE_PARAMS.get('live')
  ? { apiUrl: LIVE_PARAMS.get('live'), apiKey: LIVE_PARAMS.get('apiKey') || '', user: LIVE_PARAMS.get('user') || 'admin', now: LIVE_PARAMS.get('now') || '' }
  : null
if (LIVE && LIVE.now) {
  const frozen = Date.parse(LIVE.now)
  if (Number.isFinite(frozen)) {
    const RealDate = Date
    class FrozenDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) super(frozen)
        else super(...args)
      }
      static now() { return frozen }
    }
    window.Date = FrozenDate
  }
}

// La pagina hostil agrega su <style> de variables y keyframes aqui, ANTES de la foto "antes" (cuenta como parte de la pagina host).
// Va por import dinamico con await de nivel superior: asi el orden no depende de como Vite reparta los scripts del HTML.
if (document.getElementById('hostile-css')) await import('./hostile-setup.js')
// El host con Tailwind trae su CSS por JS (ver host-tailwind-css.js): tambien debe estar aplicado antes de la foto.
if (/host-tailwind\.html$/.test(location.pathname)) await import('./host-tailwind-css.js')

const win = window
const doc = document
const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') || 'login'

/** Resumen estable de un nodo para comparar el head / body antes y despues (etiqueta + atributos ordenados). */
function describeNode(n) {
  const attrs = n.attributes ? [...n.attributes].map((a) => `${a.name}=${a.value}`).sort().join(' ') : ''
  return `${n.nodeName.toLowerCase()}${attrs ? ' ' + attrs : ''}`
}

function attrString(el) {
  return [...el.attributes].map((a) => `${a.name}=${a.value}`).sort().join(' ')
}

function storageKeys(s) {
  try {
    const out = []
    for (let i = 0; i < s.length; i++) out.push(s.key(i))
    return out.sort()
  } catch {
    return ['<inaccesible>']
  }
}

/** Foto del estado observable de la pagina. La usa el verificador para comparar "antes" contra "despues". */
export function pageSnapshot() {
  return {
    title: doc.title,
    historyLength: win.history.length,
    href: win.location.href,
    // Los <link rel="modulepreload"> los agrega el helper de Vite por el import dinamico del propio verificador: no son del widget.
    headChildren: [...doc.head.childNodes].filter((n) => n.nodeType === 1 && !(n.nodeName === 'LINK' && n.getAttribute('rel') === 'modulepreload')).map(describeNode),
    styleSheets: doc.styleSheets.length,
    adoptedStyleSheets: doc.adoptedStyleSheets ? doc.adoptedStyleSheets.length : 0,
    htmlAttrs: attrString(doc.documentElement),
    bodyAttrs: attrString(doc.body),
    bodyChildren: [...doc.body.children].map(describeNode),
    windowProps: Object.getOwnPropertyNames(win),
    localKeys: storageKeys(win.localStorage),
    sessionKeys: storageKeys(win.sessionStorage),
    cookie: doc.cookie,
    scrollY: win.scrollY,
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Listeners sobre los objetivos globales
// ---------------------------------------------------------------------------------------------------------------------

const origAdd = EventTarget.prototype.addEventListener
const origRemove = EventTarget.prototype.removeEventListener
const listenerLog = []
let phase = 'host'

function watchedName(t) {
  if (t === win) return 'window'
  if (t === doc) return 'document'
  if (t === doc.body) return 'body'
  if (t === doc.documentElement) return 'html'
  return null
}

function captureOf(options) {
  return typeof options === 'boolean' ? options : Boolean(options && options.capture)
}

EventTarget.prototype.addEventListener = function (type, listener, options) {
  try {
    const target = watchedName(this)
    if (target && listener) {
      const capture = captureOf(options)
      const dup = listenerLog.find((r) => r.live && r.targetObj === this && r.type === type && r.listener === listener && r.capture === capture)
      if (!dup) {
        listenerLog.push({
          phase,
          target,
          targetObj: this,
          type: String(type),
          listener,
          capture,
          once: Boolean(options && typeof options === 'object' && options.once),
          signal: options && typeof options === 'object' ? options.signal || null : null,
          live: true,
        })
      }
    }
  } catch {
    // la instrumentacion nunca debe romper a la pagina
  }
  return origAdd.call(this, type, listener, options)
}

EventTarget.prototype.removeEventListener = function (type, listener, options) {
  try {
    if (watchedName(this) && listener) {
      const capture = captureOf(options)
      for (const r of listenerLog) {
        if (r.live && r.targetObj === this && r.type === type && r.listener === listener && r.capture === capture) r.live = false
      }
    }
  } catch {
    // idem
  }
  return origRemove.call(this, type, listener, options)
}

/** Listeners registrados desde `mark('widget')`. `leaked` son los que siguen vivos (un `signal` abortado cuenta como retirado). */
function listenerReport() {
  const widget = listenerLog.filter((r) => r.phase === 'widget')
  const view = (r) => `${r.target}:${r.type}${r.capture ? ' (capture)' : ''}${r.once ? ' (once)' : ''}`
  return {
    registered: widget.map(view),
    leaked: widget.filter((r) => r.live && !(r.signal && r.signal.aborted)).map(view),
    host: listenerLog.filter((r) => r.phase === 'host').map(view),
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Historial y WebSocket
// ---------------------------------------------------------------------------------------------------------------------

const historyCalls = []
for (const name of ['pushState', 'replaceState', 'back', 'forward', 'go']) {
  const orig = win.history[name]
  win.history[name] = function (...args) {
    historyCalls.push(name)
    return orig.apply(this, args)
  }
}

// Solo en el modo live: cuenta los temporizadores creados y los `setInterval` que siguen vivos, para comprobar tras desmontar el widget
// que no queda ninguno corriendo (verificacion `live-timers-cleaned`). No cambia el comportamiento: delega en las funciones originales.
const timerStats = { timeouts: 0, intervals: 0, liveIntervals: new Set(), origins: new Map() }
if (LIVE) {
  const origSetTimeout = win.setTimeout
  const origSetInterval = win.setInterval
  const origClearInterval = win.clearInterval
  win.setTimeout = function (...args) { timerStats.timeouts++; return origSetTimeout.apply(this, args) }
  win.setInterval = function (...args) {
    const id = origSetInterval.apply(this, args)
    timerStats.intervals++
    timerStats.liveIntervals.add(id)
    try { timerStats.origins.set(id, String(new Error().stack).split('\n').slice(2, 5).join(' | ').slice(0, 300)) } catch { /* sin pila */ }
    return id
  }
  win.clearInterval = function (id) { timerStats.liveIntervals.delete(id); timerStats.origins.delete(id); return origClearInterval.call(this, id) }
}

const wsAttempts = []
class IsolationWebSocket extends EventTarget {
  constructor(url) {
    super()
    wsAttempts.push(String(url))
    this.readyState = 3
    this.url = String(url)
    setTimeout(() => {
      this.dispatchEvent(new Event('error'))
      this.dispatchEvent(new Event('close'))
    }, 0)
  }
  send() {}
  close() {}
}
if (!LIVE) win.WebSocket = IsolationWebSocket

// ---------------------------------------------------------------------------------------------------------------------
// Backend de prueba (window.fetch)
// ---------------------------------------------------------------------------------------------------------------------

/** Desafio de captcha con trazos FIJOS (siempre el mismo dibujo). Mismo formato que GET /auth/captcha. */
export function fixedChallenge(id) {
  const strokes = []
  for (let g = 0; g < 3; g++) {
    const x0 = 30 + g * 60
    strokes.push([[x0, 20], [x0 + 25, 22], [x0 + 28, 40], [x0 + 5, 58], [x0 + 30, 60]])
    strokes.push([[x0 + 10, 10], [x0 + 12, 70]])
  }
  const noise = [[[0, 10], [100, 70], [220, 5]], [[0, 75], [110, 20], [220, 60]], [[40, 0], [60, 80]]]
  return { captcha_id: id, width: 220, height: 80, strokes, noise, expires_in: 120 }
}

const fetchCalls = []

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/**
 * Responde a los endpoints que el widget usa en estado deslogueado, sin red. Todo en una microtarea: sin esperas
 * variables. El escenario `connection` hace fallar la verificacion del proyecto (el widget muestra su pantalla de error).
 */
function fakeBackend(input, init) {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href)
  const method = ((init && init.method) || (typeof input !== 'string' && input.method) || 'GET').toUpperCase()
  const path = url.pathname
  fetchCalls.push(`${method} ${path}`)
  if (path === '/api/v1/projects/verify') {
    if (scenario === 'connection') return Promise.reject(new TypeError('Failed to fetch'))
    return Promise.resolve(json(200, { status: 'ready' }))
  }
  if (path === '/api/v1/setup/branding') return Promise.resolve(json(200, { logo_url: null, project_name: 'Isolation Test' }))
  if (path === '/api/v1/auth/refresh') return Promise.resolve(json(401, { error: { code: 'AUTH_TOKEN_INVALID' } }))
  if (path === '/api/v1/auth/captcha') return Promise.resolve(json(200, fixedChallenge('iso-captcha-1')))
  if (path === '/api/v1/auth/login') return Promise.resolve(json(401, { error: { code: 'AUTH_INVALID_CREDENTIALS' } }))
  if (path === '/api/v1/auth/register') {
    return Promise.resolve(json(400, { error: { code: 'CAPTCHA_INVALID', captcha: fixedChallenge('iso-captcha-2') } }))
  }
  return Promise.resolve(json(404, { error: { code: 'NOT_FOUND' } }))
}

if (!LIVE) {
  win.fetch = function (input, init) {
    return fakeBackend(input, init)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Foto "antes" y objeto global unico
// ---------------------------------------------------------------------------------------------------------------------

// Aleatoriedad determinista: el widget usa Math.random (ruido del glitch del captcha). Misma semilla en todas las paginas.
let seed = 0x9e3779b9
Math.random = function random() {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// Pagina larga: se scrollea ANTES de la foto para detectar si el widget mueve el scroll de la pagina.
if (doc.getElementById('host-spacer')) win.scrollTo({ top: 400, left: 0, behavior: 'instant' })
const hostFocus = doc.getElementById('host-focus')
if (hostFocus) hostFocus.focus({ preventScroll: true })

const before = pageSnapshot()
before.scrollable = before.scrollY > 0
before.hostFp = fingerprintHostPage()

Object.defineProperty(win, '__isolation', {
  value: {
    params,
    scenario,
    live: LIVE,
    timerStats,
    before,
    focusBefore: doc.activeElement,
    hostFocus,
    historyCalls,
    wsAttempts,
    fetchCalls,
    /** Pasa de "pagina host" a "widget": los listeners registrados despues se atribuyen al widget. */
    mark(next) {
      phase = next
    },
    listenerReport,
    snapshot: pageSnapshot,
    /** Lo rellena mount.tsx: { unmount(), remount(theme) }. */
    api: null,
  },
  enumerable: false,
  configurable: true,
  writable: false,
})

// El bundle del widget y el verificador se cargan DESPUES de la instrumentacion y de la foto "antes" (import dinamico): ni el
// codigo de modulo del widget ni React corren antes que los observadores. Orden: mount (monta el widget) y luego check.
import('./mount.tsx').then(() => import(LIVE ? './live.js' : './check.js'))
