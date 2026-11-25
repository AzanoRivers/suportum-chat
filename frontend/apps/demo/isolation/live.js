// Verificador CON SESION INICIADA (feature 19, spec seccion 11). Reemplaza a `check.js` cuando la pagina se abre con `?live=<apiUrl>`.
//
// Aqui NO hay guion: el que conduce es el runner de Node (`scripts/isolation-run.mjs --live` y `scripts/isolation-live.mjs`), que
// habla CDP con Chrome y produce los eventos REALES (clics con `Input.dispatchMouseEvent`, texto con `Input.insertText`, teclas con
// `Input.dispatchKeyEvent`). Esta pagina solo expone, en `window.__live`, las MEDIDAS que hacen falta desde dentro del documento:
// localizar elementos dentro del shadow root (con sus coordenadas), la huella de estilos y geometria, la foto de la pagina host, el
// informe de listeners y el desmontaje. Todo se mide; nada se simula.
//
// El resultado final lo publica el runner con `__live.finish(...)` en `window.__ISOLATION_RESULT__` (checks con prefijo `live-`).
import { pageSnapshot } from './instrument.js'
import { fingerprintShadow, fingerprintHostPage, hashString } from './fingerprint.js'
import { measureHostProbe } from './host-probe.js'

const H = window.__isolation
const params = H.params
const page = (location.pathname.split('/').pop() || '').replace(/\.html$/, '') || 'index'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const frames = (n) => new Promise((r) => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f) })

const hostEl = () => document.querySelector('suportum-chat-host')
const sh = () => { const h = hostEl(); return h ? h.shadowRoot : null }

function describe(el) {
  if (!el) return 'nada'
  const cls = el.getAttribute && el.getAttribute('class')
  return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls ? '.' + cls.trim().split(/\s+/).slice(0, 3).join('.') : ''}`
}

/** Texto visible normalizado (espacios colapsados) de un elemento. */
const textOf = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim()

/**
 * Busca elementos en el shadow root. spec = { sel, text?, exact?, nth?, within?, aria?, visible? }.
 * `text`: subcadena (o texto exacto con `exact`) del contenido; `aria`: subcadena del aria-label; `within`: selector del ancestro
 * dentro del cual buscar (primer coincidente); `visible` (defecto true): descarta los de caja vacia.
 */
function findAll(spec) {
  const root = sh()
  if (!root) return []
  let scope = root
  if (spec.within) {
    scope = root.querySelector(spec.within)
    if (!scope) return []
  }
  let list = [...scope.querySelectorAll(spec.sel)]
  if (spec.text !== undefined) list = list.filter((el) => (spec.exact ? textOf(el) === spec.text : textOf(el).includes(spec.text)))
  if (spec.aria !== undefined) list = list.filter((el) => (el.getAttribute('aria-label') || '').includes(spec.aria))
  if (spec.visible !== false) list = list.filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
  return list
}

function find(spec) {
  const list = findAll(spec)
  const n = spec.nth === undefined ? 0 : spec.nth
  return (n < 0 ? list[list.length + n] : list[n]) || null
}

function rectOf(el) {
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), l: Math.round(r.left), t: Math.round(r.top) }
}

/** Termina las animaciones finitas y congela en el instante 0 las infinitas (igual que check.js): la huella no depende del reloj. */
function freezeAnimations(root) {
  const list = typeof root.getAnimations === 'function' ? root.getAnimations() : []
  for (const a of list) {
    try {
      const end = a.effect && a.effect.getComputedTiming().endTime
      if (end === Infinity) { a.pause(); a.currentTime = 0 } else a.finish()
    } catch {
      // una animacion cancelada entre medias: no importa
    }
  }
}

async function imagesReady(root, timeout = 4000) {
  const t0 = performance.now()
  for (;;) {
    const pending = [...root.querySelectorAll('img')].filter((i) => !i.complete)
    if (!pending.length || performance.now() - t0 > timeout) return pending.length
    await sleep(40)
  }
}

async function settle(ms) {
  const root = sh()
  if (!root) return
  await sleep(ms)
  await imagesReady(root)
  await frames(2)
  freezeAnimations(root)
  await frames(2)
  freezeAnimations(root)
}

const checks = []
let storedResult = null

window.__live = {
  ready: true,
  hostExists: () => Boolean(hostEl() && sh()),
  sh,
  describe,
  /** Cuenta, lista y mide. */
  count: (spec) => findAll(spec).length,
  exists: (spec) => find(spec) !== null,
  rect: (spec, scroll = true) => {
    const el = find(spec)
    if (!el) return null
    if (scroll) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    return { ...rectOf(el), tag: describe(el), disabled: Boolean(el.disabled) }
  },
  text: (spec) => { const el = find(spec); return el ? textOf(el) : null },
  texts: (spec) => findAll(spec).map(textOf),
  attr: (spec, name) => { const el = find(spec); return el ? el.getAttribute(name) : null },
  value: (spec) => { const el = find(spec); return el ? el.value : null },
  /** Foco: elemento activo de la pagina y del shadow root. */
  active: () => {
    const root = sh()
    return { page: describe(document.activeElement), shadow: root && root.activeElement ? describe(root.activeElement) : 'nada', shadowEl: Boolean(root && root.activeElement) }
  },
  /** El elemento activo del shadow cumple el selector? */
  activeMatches: (sel) => { const root = sh(); const a = root && root.activeElement; return Boolean(a && a.matches(sel)) },
  /** Primer punto del elemento donde el hit-test devuelve el propio elemento (su relleno, no un hijo): para un clic DENTRO sin activar nada. */
  insidePoint: (spec) => {
    const el = find(spec)
    const root = sh()
    if (!el || !root) return null
    const r = el.getBoundingClientRect()
    for (let dy = 1; dy < Math.min(r.height / 2, 14); dy += 1) {
      for (const fx of [0.5, 0.25, 0.75, 0.1, 0.9]) {
        const x = r.left + r.width * fx
        for (const y of [r.top + dy, r.bottom - dy]) {
          if (root.elementFromPoint(x, y) === el) return { x: Math.round(x), y: Math.round(y) }
        }
      }
    }
    return null
  },
  /** Texto seleccionado en el documento (Selection incluye lo seleccionado en el shadow). */
  scrollTop: (spec) => { const el = find(spec); return el ? el.scrollTop : null },
  /** Sonda del host (host-probe.js): el CSS y el JavaScript de la pagina estan aplicados de verdad. Lo evalua el runner. */
  hostProbe: () => measureHostProbe(),
  /** Contadores de los manejadores globales hostiles de la pagina (hostile-setup.js): null si la pagina no los tiene. */
  siteJs: () => (window.__siteJs ? { ...window.__siteJs.counts } : null),
  siteJsReset: () => { if (window.__siteJs) window.__siteJs.reset(); return true },
  selection: () => { const root = sh(); const s = root && typeof root.getSelection === 'function' ? root.getSelection() : window.getSelection(); return s ? String(s) : '' },
  /** Elementos con `inert` dentro del shadow (el resto del widget bajo un dialogo modal). */
  inertCount: () => (sh() ? sh().querySelectorAll('[inert]').length : 0),
  inertSelectors: () => (sh() ? [...sh().querySelectorAll('[inert]')].map(describe) : []),
  /** Pagina host: foco y scroll del documento. */
  page: () => ({ active: describe(document.activeElement), scrollY: window.scrollY, scrollX: window.scrollX, historyLength: history.length, href: location.href, cookie: document.cookie, session: [...Array(sessionStorage.length).keys()].map((i) => sessionStorage.key(i)), local: [...Array(localStorage.length).keys()].map((i) => localStorage.key(i)), historyCalls: [...H.historyCalls], title: document.title }),
  /** Mide el elemento de la pagina (input propio) para enfocarlo con un clic real. */
  pageEl: (id) => { const el = document.getElementById(id); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: r.width, h: r.height } },
  focusPageEl: (id) => { const el = document.getElementById(id); if (!el) return false; el.focus({ preventScroll: true }); return document.activeElement === el },
  /** Foto de la pagina host (para integridad antes/despues). */
  snapshot: () => pageSnapshot(),
  hostFp: () => fingerprintHostPage(),
  before: () => H.before,
  /** Huella de estilos y geometria del shadow (con estabilizacion previa). */
  settle,
  fingerprint: async (waitMs = 1200) => {
    await settle(waitMs)
    const root = sh()
    if (!root) return null
    const fp = fingerprintShadow(root)
    const rootEl = root.querySelector('.suportum-root')
    return { ...fp, textHash: hashString(rootEl ? (rootEl.innerText || rootEl.textContent || '').replace(/\s+/g, ' ').trim() : ''), textLen: rootEl ? (rootEl.textContent || '').length : 0 }
  },
  /** Cuantos nodos y que ruta tiene el ancla (diagnostico). */
  tree: () => (sh() ? sh().querySelectorAll('*').length : 0),
  /** Texto relativo mostrado ("hace 5 min"): evidencia de que el tiempo esta congelado. */
  frozenNow: () => ({ now: Date.now(), iso: new Date().toISOString() }),
  /** Temporizadores creados (setTimeout/setInterval) y setInterval vivos (instrument.js, solo modo live). */
  timers: () => ({ timeouts: H.timerStats.timeouts, intervals: H.timerStats.intervals, liveIntervals: H.timerStats.liveIntervals.size, origins: [...H.timerStats.liveIntervals].map((id) => H.timerStats.origins.get(id) || '?') }),
  /** Listeners del widget sobre window/document/body/html (instrument.js). */
  listeners: () => H.listenerReport(),
  /** Desmonta el widget (React) y mide lo que debe quedar limpio. */
  unmount: async () => {
    H.api.unmount()
    await sleep(500)
    await frames(2)
    const snap = pageSnapshot()
    return { report: H.listenerReport(), hostGone: !hostEl(), popoverOpen: Boolean(document.querySelector(':popover-open')), headChildren: snap.headChildren, styleSheets: snap.styleSheets }
  },
  remount: (theme) => { H.api.remount(theme) },
  /** Respuesta 401 a la proxima peticion a /api/v1 durante `ms` (menos login). Solo para provocar el aviso de sesion vencida. */
  expireSession: (ms = 4000) => {
    const real = window.fetch
    const until = performance.now() + ms
    window.fetch = function (input, init) {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href)
      if (performance.now() < until && url.pathname.startsWith('/api/v1/') && !url.pathname.endsWith('/auth/login') && !url.pathname.endsWith('/projects/verify')) {
        return Promise.resolve(new Response(JSON.stringify({ error: { code: 'AUTH_TOKEN_INVALID' } }), { status: 401, headers: { 'Content-Type': 'application/json' } }))
      }
      return real.call(this, input, init)
    }
    setTimeout(() => { window.fetch = real }, ms + 50)
    return true
  },
  addCheck: (id, ok, detail) => { checks.push({ id, ok, detail }) },
  checks: () => checks,
  finish: (payload) => {
    storedResult = { page, scenario: 'live', theme: params.get('theme') === 'light' ? 'light' : 'dark', hostile: page === 'hostile' ? (params.get('hostile') || 'all') : null, role: H.live ? H.live.user : '', checks: [...checks], ...payload }
    window.__ISOLATION_RESULT__ = storedResult
    return true
  },
}
