// Verificacion de aislamiento CON SESION INICIADA (feature 19, spec seccion 11). Lo usa `isolation-run.mjs --live`.
//
// Que hace, por cada rol (admin, agent, client) x pagina (clean, hostile, host-tailwind, host-plain) x tema (oscuro, claro):
//   1. Copia la base de datos SEMBRADA (temporal, sembrada por `isolation-live-seed.py`) a una carpeta propia de la ejecucion y
//      arranca un backend REAL (`uvicorn app.main:socket_app`, sin --reload, puerto alto libre) con variables de entorno EXPLICITAS
//      que anulan cualquier `.env`: DATABASE_URL y UPLOAD_DIR temporales, CORS_ORIGINS, SECRET_KEY de prueba, ENVIRONMENT=development
//      y SES en blanco (el servicio de correo queda desactivado: nada se envia). El proceso hijo NO hereda el entorno del usuario
//      (solo SystemRoot, PATH y TEMP) y corre con cwd en una carpeta temporal SIN `.env`: pydantic no abre el de `backend/`.
//   2. Abre la pagina en Chrome (`?live=<apiUrl>&apiKey=...`): red real, tiempo congelado (ver `instrument.js`).
//   3. Hace el login REAL tecleando con eventos CDP y recorre TODAS las apps visibles del rol, tomando la huella de estilos y geometria
//      del shadow en cada estado (launcher, General, Soporte, Tickets, Pedidos, Usuarios, Buzon, Ajustes, menus, dialogos, visor...).
//   4. Compara la huella de cada pagina hostil / host contra `clean` del mismo rol, estado y tema (`compare.js`): 0 diferencias.
//   5. En `hostile` y `clean` corre las VERIFICACIONES FUNCIONALES (checks `live-*`) con dos usuarios y Socket.IO real.
// Nada de esto toca los datos reales: ver "SEGURIDAD DE ENTORNO" en el spec. Sin `throw`: todo retorna resultados.
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(HERE, '..')
const BACKEND = resolve(PKG, '..', '..', '..', 'backend')
const ISO = resolve(PKG, '..', '..', 'apps', 'demo', 'isolation')
const SEED_SCRIPT = join(HERE, 'isolation-live-seed.py')

const RESERVED_PORTS = new Set([8001, 5173])
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export const LIVE_ROLES = ['admin', 'agent', 'client']
export const LIVE_PAGES = ['clean', 'hostile', 'host-tailwind', 'host-plain']
export const LIVE_THEMES = ['dark', 'light']

/** Apps que ve cada rol (appsForRole, directMachine.ts) y su etiqueta en ingles, en el orden del launcher. Mas `Sign Out` al final. */
export const ROLE_APPS = {
  admin: ['General', 'Support', 'Tickets', 'Orders', 'Users', 'Inbox', 'Settings'],
  agent: ['General', 'Support', 'Tickets', 'Orders', 'Inbox', 'Profile'],
  client: ['General', 'Support', 'Orders', 'Inbox', 'Profile'],
}

// ---------------------------------------------------------------------------------------------------------------------
// Entorno temporal, siembra y backend
// ---------------------------------------------------------------------------------------------------------------------

function venvPython() {
  const win = join(BACKEND, '.venv', 'Scripts', 'python.exe')
  const nix = join(BACKEND, '.venv', 'bin', 'python')
  return existsSync(win) ? win : existsSync(nix) ? nix : null
}

async function portIsFree(port) {
  return new Promise((ok) => {
    const s = net.createServer()
    s.once('error', () => ok(false))
    s.listen(port, '127.0.0.1', () => s.close(() => ok(true)))
  })
}

let nextBackendPort = 18011
async function freePort() {
  for (let i = 0; i < 400; i++) {
    const p = nextBackendPort++
    if (RESERVED_PORTS.has(p)) continue
    if (await portIsFree(p)) return p
  }
  return null
}

/** Entorno minimo del proceso hijo: nada del entorno del usuario, solo lo que Python necesita en el sistema. */
function minimalEnv() {
  const keep = ['SystemRoot', 'windir', 'PATH', 'Path', 'PATHEXT', 'TEMP', 'TMP', 'ComSpec', 'COMSPEC']
  const env = {}
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k]
  return env
}

function pythonEnv(overrides) {
  return { ...minimalEnv(), PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', ...overrides }
}

function killTree(proc) {
  if (!proc || proc.exitCode !== null) return
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
    else proc.kill('SIGKILL')
  } catch {
    // ya termino
  }
}

/** Verifica con un script, ANTES de arrancar nada, que la configuracion resuelve a la carpeta temporal y que el correo esta apagado. */
function verifyEnvironment(python, env, seedRoot) {
  const code = [
    'import json, sys',
    `sys.path.insert(0, ${JSON.stringify(BACKEND)})`,
    'from app.config import settings',
    'from app.services.email import ses_enabled',
    'print(json.dumps({"db": settings.DATABASE_URL, "uploads": settings.UPLOAD_DIR, "ses": ses_enabled(), "env": settings.ENVIRONMENT, "port": settings.PORT, "cors": settings.CORS_ORIGINS, "retention": settings.MESSAGE_RETENTION_DAYS}))',
  ].join('\n')
  const r = spawnSync(python, ['-c', code], { env, cwd: seedRoot, encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) return { ok: false, error: `no se pudo leer la configuracion: ${(r.stderr || '').split(/\r?\n/).slice(-3).join(' ')}` }
  let info = null
  try { info = JSON.parse((r.stdout || '').trim().split(/\r?\n/).pop() || '') } catch { info = null }
  if (!info) return { ok: false, error: 'salida de configuracion ilegible' }
  const inside = (p) => resolve(p).toLowerCase().startsWith(resolve(seedRoot).toLowerCase() + sep)
  const real = [resolve(BACKEND, 'data'), resolve(BACKEND, 'uploads')].map((p) => p.toLowerCase())
  const problems = []
  if (!inside(info.db)) problems.push(`DATABASE_URL fuera de la carpeta temporal (${info.db})`)
  if (!inside(info.uploads)) problems.push(`UPLOAD_DIR fuera de la carpeta temporal (${info.uploads})`)
  if (real.some((p) => resolve(info.db).toLowerCase().startsWith(p) || resolve(info.uploads).toLowerCase().startsWith(p))) problems.push('apunta a los datos reales del backend')
  if (info.ses) problems.push('el servicio de correo (SES) esta activo')
  if (RESERVED_PORTS.has(Number(info.port))) problems.push('puerto reservado')
  if (problems.length) return { ok: false, error: problems.join('; '), info }
  return { ok: true, info }
}

function seedDatabase(python, env, seedRoot) {
  const r = spawnSync(python, [SEED_SCRIPT], { env, cwd: seedRoot, encoding: 'utf8', windowsHide: true, timeout: 120000 })
  if (r.status !== 0) return { ok: false, error: `siembra fallida: ${(r.stderr || r.stdout || '').trim().split(/\r?\n/).slice(-3).join(' ')}` }
  try { return { ok: true, summary: JSON.parse((r.stdout || '').trim().split(/\r?\n/).pop() || '') } } catch { return { ok: false, error: 'resumen de siembra ilegible' } }
}

async function waitHealth(port, proc, timeoutMs = 40000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (proc.exitCode !== null) return false
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/setup/health`)
      if (res.ok) return true
    } catch {
      // aun no escucha
    }
    await sleep(250)
  }
  return false
}

function dirSize(dir) {
  let n = 0
  for (const e of readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? dirSize(join(dir, e.name)) : 1
  return n
}

// ---------------------------------------------------------------------------------------------------------------------
// Pagina de Chrome conducida por CDP
// ---------------------------------------------------------------------------------------------------------------------

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
}

class LivePage {
  constructor(cdp, name, viewport) {
    this.cdp = cdp
    this.name = name
    this.viewport = viewport
    this.ctx = null
    this.targetId = null
    this.sessionId = null
    this.notes = []
    this.errors = []
    this.ws = { created: 0, closed: 0, open: new Set(), urls: [], byId: new Map() }
    this.requests = []
    this.off = null
    this.states = {}
    this.mouse = { x: 2, y: 2 }
  }

  note(msg) { this.notes.push(msg) }

  /** Envia un comando CDP con tope de 20 s: una llamada que nunca responde no cuelga la corrida. */
  async send(method, params = {}) {
    let timer = null
    try {
      const timeout = new Promise((ok) => { timer = setTimeout(() => ok({ __timeout: true }), 20000) })
      const r = await Promise.race([this.cdp.send(method, params, this.sessionId), timeout])
      if (r && r.__timeout) return { ok: false, error: `${method}: sin respuesta en 20 s` }
      return { ok: true, r }
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  async open(url, { touch = false } = {}) {
    try {
      const c = await this.cdp.send('Target.createBrowserContext')
      this.ctx = c.browserContextId
      const t = await this.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: this.ctx })
      this.targetId = t.targetId
      const a = await this.cdp.send('Target.attachToTarget', { targetId: this.targetId, flatten: true })
      this.sessionId = a.sessionId
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) }
    }
    this.off = this.cdp.on((m) => {
      if (m.sessionId !== this.sessionId) return
      const p = m.params || {}
      if (m.method === 'Runtime.exceptionThrown') this.errors.push(`excepcion: ${(p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text}`)
      else if (m.method === 'Runtime.consoleAPICalled' && p.type === 'error') this.errors.push(`console.error: ${p.args.map((x) => x.value ?? x.description ?? '').join(' ').slice(0, 240)}`)
      else if (m.method === 'Network.webSocketCreated') { this.ws.created++; this.ws.open.add(p.requestId); this.ws.byId.set(p.requestId, String(p.url)); this.ws.urls.push(String(p.url).replace(/\?.*/, '')) }
      else if (m.method === 'Network.webSocketClosed') { this.ws.closed++; this.ws.open.delete(p.requestId) }
      else if (m.method === 'Network.requestWillBeSent') this.requests.push({ t: Date.now(), url: String(p.request.url) })
    })
    for (const [method, params] of [
      ['Page.enable'], ['Runtime.enable'], ['Network.enable'],
      ['Emulation.setDeviceMetricsOverride', { ...this.viewport, deviceScaleFactor: 1, mobile: false }],
      ['Emulation.setFocusEmulationEnabled', { enabled: true }],
      ['Emulation.setTimezoneOverride', { timezoneId: 'UTC' }],
      ['Emulation.setLocaleOverride', { locale: 'en-US' }],
    ]) {
      const r = await this.send(method, params || {})
      if (!r.ok && method !== 'Emulation.setLocaleOverride') return { ok: false, error: `${method}: ${r.error}` }
    }
    // Pagina tactil: emulacion de toque y toques REALES (Input.dispatchTouchEvent) en lugar de raton.
    this.touch = touch
    if (touch) await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    const nav = await this.send('Page.navigate', { url })
    return nav.ok ? { ok: true } : { ok: false, error: nav.error }
  }

  async close() {
    if (this.off) this.off()
    if (this.targetId) await this.send('Target.closeTarget', { targetId: this.targetId })
    if (this.ctx) { try { await this.cdp.send('Target.disposeBrowserContext', { browserContextId: this.ctx }) } catch { /* ya cerrado */ } }
  }

  async ev(expr) {
    const x = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (!x.ok) return { ok: false, error: x.error }
    if (x.r.exceptionDetails) return { ok: false, error: (x.r.exceptionDetails.exception && x.r.exceptionDetails.exception.description) || x.r.exceptionDetails.text }
    return { ok: true, value: x.r.result.value }
  }

  async val(expr, dflt = null) {
    const r = await this.ev(expr)
    return r.ok ? r.value : dflt
  }

  /** Llama a `window.__live.<fn>(...args)` y devuelve el valor (o `dflt`). */
  async live(fn, ...args) {
    return this.val(`window.__live.${fn}(${args.map((a) => JSON.stringify(a === undefined ? null : a)).join(',')})`)
  }

  async waitFor(spec, timeout = 8000, label = '') {
    const t0 = Date.now()
    while (Date.now() - t0 < timeout) {
      if (await this.live('exists', spec)) return true
      await sleep(100)
    }
    if (label !== null) this.note(`no aparecio ${label || JSON.stringify(spec)}`)
    return false
  }

  async waitGone(spec, timeout = 4000) {
    const t0 = Date.now()
    while (Date.now() - t0 < timeout) {
      if (!(await this.live('exists', spec))) return true
      await sleep(100)
    }
    return false
  }

  async waitExpr(expr, timeout = 8000) {
    const t0 = Date.now()
    while (Date.now() - t0 < timeout) {
      if (await this.val(expr, false)) return true
      await sleep(100)
    }
    return false
  }

  // ---- raton y teclado reales -------------------------------------------------------------------------------------

  async moveTo(x, y) {
    this.mouse = { x, y }
    if (this.touch) return { ok: true }
    return this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
  }

  async clickAt(x, y, { clickCount = 1, wait = 250 } = {}) {
    if (this.touch) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await sleep(60)
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      if (wait) await sleep(wait)
      return true
    }
    await this.moveTo(x, y)
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount })
    if (wait) await sleep(wait)
    return true
  }

  /** Mide un elemento del shadow (con scrollIntoView) y devuelve su centro, o null (con nota). */
  async locate(spec, scroll = true) {
    const r = await this.live('rect', spec, scroll)
    if (!r) { this.note(`elemento no encontrado: ${JSON.stringify(spec)}`); return null }
    await sleep(40)
    // Tras el scroll el centro puede haber cambiado: se vuelve a medir.
    return scroll ? ((await this.live('rect', spec, false)) || r) : r
  }

  async click(spec, opts = {}) {
    const r = await this.locate(spec)
    if (!r) return false
    return this.clickAt(r.x, r.y, opts)
  }

  async hover(spec, ms = 300) {
    const r = await this.locate(spec)
    if (!r) return false
    await this.moveTo(r.x, r.y)
    await sleep(ms)
    return true
  }

  async moveAway() { await this.moveTo(2, 2); await sleep(60) }

  async typeText(text, delay = 120) {
    const r = await this.send('Input.insertText', { text })
    await sleep(delay)
    return r.ok
  }

  async key(name, { shift = false, ctrl = false, wait = 150 } = {}) {
    const k = KEYS[name]
    if (!k) { this.note(`tecla desconocida ${name}`); return false }
    const modifiers = (shift ? 8 : 0) | (ctrl ? 2 : 0)
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers }
    await this.send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...base, ...(k.text ? { text: k.text } : {}) })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    if (wait) await sleep(wait)
    return true
  }

  /** Pulsaciones con TEXTO (`keyDown` con `text`, como las de un usuario; no solo `insertText`): una por caracter. */
  async typeKeys(text, delay = 60) {
    for (const c of text) {
      const k = c === ' ' ? { key: ' ', code: 'Space', vk: 32 } : c === '/' ? { key: '/', code: 'Slash', vk: 191 } : { key: c, code: `Key${c.toUpperCase()}`, vk: c.toUpperCase().charCodeAt(0) }
      const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk }
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: c, unmodifiedText: c })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      if (delay) await sleep(delay)
    }
  }

  /** Orden de edicion del navegador (selectAll, copy, cut, paste) sobre el elemento enfocado. */
  async command(name, wait = 80) {
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'x', commands: [name] })
    if (wait) await sleep(wait)
  }

  /** Pulsa, arrastra y suelta el raton (seleccion de texto). */
  async drag(x1, y1, x2, y2, wait = 250) {
    await this.moveTo(x1, y1)
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round((x1 + x2) / 2), y: y2, button: 'left', buttons: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x2, y: y2, button: 'left', buttons: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 })
    if (wait) await sleep(wait)
  }

  async wheel(x, y, deltaY, wait = 700) {
    await this.moveTo(x, y)
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
    await sleep(wait)
  }

  async shot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' })
    if (r.ok) writeFileSync(file, Buffer.from(r.r.data, 'base64'))
  }

  // ---- huella de un estado -----------------------------------------------------------------------------------------

  /** Toma la huella del estado `id` (con el raton apartado salvo `keepMouse`) y comprueba que el estado se alcanzo (`must`). */
  async snap(id, { must = null, wait = 1100, keepMouse = false, shots = null } = {}) {
    if (!keepMouse) await this.moveAway()
    const fp = await this.live('fingerprint', wait)
    if (!fp || !fp.nodes) { this.note(`${id}: sin huella`); this.states[id] = null; return null }
    const reached = must ? await this.live('exists', must) : true
    if (!reached) this.note(`${id}: no se alcanzo el estado (falta ${JSON.stringify(must)})`)
    this.states[id] = { fp, reached }
    if (shots) await this.shot(join(shots, `${this.name}-${id}.png`.replace(/[^\w.-]+/g, '_')))
    return fp
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Pasos comunes (login, navegacion)
// ---------------------------------------------------------------------------------------------------------------------

const LAUNCHER = { sel: 'button.chat-btn' }
const HOME = { sel: '.os-launcher:not(.is-hidden) .app-launcher' }

async function login(pg, creds, hooks = {}) {
  if (!(await pg.waitFor(LAUNCHER, 20000, 'el lanzador'))) return false
  await sleep(500)
  if (!(await pg.click(LAUNCHER, { wait: 900 }))) return false
  if (!(await pg.waitFor({ sel: '#login-email' }, 10000, 'el formulario de login'))) return false
  await sleep(700)
  if (hooks.onOpened) await hooks.onOpened()
  await pg.click({ sel: '#login-email' })
  if (hooks.onFieldClicked) await hooks.onFieldClicked()
  await pg.typeText(creds.email)
  await pg.click({ sel: '#login-password' })
  await pg.typeText(creds.password)
  const submit = { sel: '.widget-login-panel button[type="submit"]' }
  if (!(await pg.click(submit, { wait: 400 }))) return false
  if (!(await pg.waitFor(HOME, 25000, 'el escritorio (home) tras el login'))) {
    const alert = await pg.live('text', { sel: '.widget-login-panel [role="alert"]' })
    if (alert) pg.note(`login rechazado: ${alert}`)
    return false
  }
  // Cascada de entrada de los iconos: se espera a que termine.
  await sleep(1800)
  return true
}

async function goHome(pg) {
  for (let i = 0; i < 6; i++) {
    if (await pg.live('exists', HOME)) {
      const active = await pg.val(`Boolean(window.__live.sh().querySelector('.os-app.is-active'))`, false)
      if (!active) { await sleep(150); return true }
    }
    await pg.key('Escape', { wait: 350 })
    if (await pg.live('exists', { sel: '.os-header-btn--back' })) await pg.click({ sel: '.os-header-btn--back' }, { wait: 700 })
  }
  pg.note('no se pudo volver al escritorio')
  return false
}

async function openApp(pg, label) {
  if (!(await goHome(pg))) return false
  await pg.moveAway()
  if (!(await pg.click({ within: '.os-launcher', sel: '.app-icon-btn', text: label }, { wait: 500 }))) return false
  await sleep(900)
  return true
}

async function back(pg) {
  await pg.click({ sel: '.os-header-btn--back' }, { wait: 800 })
}

// ---------------------------------------------------------------------------------------------------------------------
// Recorrido por rol (estados a fingerprintear)
// ---------------------------------------------------------------------------------------------------------------------

/** Recorre todas las apps visibles del rol. Los ids de estado son los mismos en todas las paginas: se comparan contra `clean`. */
async function walkRole(pg, role, creds, shots) {
  const S = (id, o) => pg.snap(id, { ...o, shots })
  const has = (spec) => pg.live('exists', spec)

  await pg.waitFor(LAUNCHER, 20000, 'el lanzador')
  await S('launcher-closed', { must: LAUNCHER })

  if (!(await login(pg, creds))) return false
  await S('home', { must: HOME })

  // Cada rol ve exactamente su lista de apps (+ Cerrar sesion).
  const labels = await pg.live('texts', { within: '.os-launcher', sel: '.app-icon-btn .app-icon-label' })
  const expected = [...ROLE_APPS[role], 'Sign Out']
  pg.appsSeen = labels
  pg.appsExpected = expected

  // Tooltip del launcher: hover real 700 ms sobre un icono.
  await pg.hover({ within: '.os-launcher', sel: '.app-icon-btn', nth: 1 }, 800)
  await S('home-tooltip', { must: { sel: '.tooltip-bubble, [role="tooltip"]' }, keepMouse: true, wait: 300 })
  await pg.moveAway()
  await sleep(300)

  // Chispas de idioma: clic real en ES, huella inmediata (la clase de chispas dura 500 ms) y vuelta a EN.
  await pg.click({ sel: '.app-lang-btn', text: 'ES' }, { wait: 60 })
  await S('home-lang-sparks', { must: { sel: '.app-lang--sparks' }, wait: 0 })
  await sleep(700)
  await pg.click({ sel: '.app-lang-btn', text: 'EN' }, { wait: 800 })

  // --- General -------------------------------------------------------------------------------------------------------
  if (await openApp(pg, 'General')) {
    await pg.waitFor({ sel: '.msg-list .msg-bubble' }, 12000, 'mensajes de General')
    await sleep(900)
    await S('chat-general', { must: { sel: '.msg-bubble' } })
    await pg.click({ sel: 'button[aria-label="Emojis"]' }, { wait: 500 })
    await S('chat-emoji-picker', { must: { sel: '.emoji-picker' }, keepMouse: false })
    await pg.key('Escape', { wait: 600 })
    if (await has({ sel: '.msg-menu-btn' })) {
      await pg.hover({ sel: '.msg-row', nth: -2 }, 300)
      await pg.click({ sel: '.msg-menu-btn', nth: -2 }, { wait: 500 })
      await S('chat-message-menu', { must: { sel: '.msg-menu-dropdown' } })
      await pg.click({ sel: '.msg-menu-item' }, { wait: 500 })
      await S('chat-delete-dialog', { must: { sel: '.dialog' }, wait: 1300 })
      await pg.click({ sel: '.dialog__btn--safe' }, { wait: 900 })
    }
    if (await has({ sel: 'img.msg-attachment-img' })) {
      await pg.click({ sel: 'img.msg-attachment-img', nth: 0 }, { wait: 900 })
      await S('chat-image-viewer', { must: { sel: '.image-lightbox' }, wait: 1300 })
      await pg.key('Escape', { wait: 900 })
    }
    const list = await pg.live('rect', { sel: '.msg-list' }, false)
    if (list) await pg.wheel(list.x, list.y, -1500, 900)
    await S('chat-general-scrolled', { must: { sel: '.msg-list .msg-bubble' } })
  }

  // --- Soporte ---------------------------------------------------------------------------------------------------------
  if (await openApp(pg, 'Support')) {
    await pg.waitFor({ sel: '.support-home, .support-center' }, 10000, 'Soporte')
    await S('support-home', { must: { sel: '.support-home, .support-center' }, wait: 1500 })
    const newBtn = (await has({ sel: '.support-new-btn' })) ? { sel: '.support-new-btn' } : { sel: '.support-cta' }
    await pg.click(newBtn, { wait: 700 })
    await S('support-form', { must: { sel: '.support-form' }, wait: 1300 })
    await pg.key('Escape', { wait: 300 })
    if (await has({ sel: '.support-form' })) await pg.click(newBtn, { wait: 700 })
    if (await has({ sel: '.support-card' })) {
      await pg.click({ sel: '.support-card', nth: 0 }, { wait: 900 })
      await pg.waitFor({ sel: '.msg-list' }, 8000, 'chat de ticket (Soporte)')
      await S('support-chat', { must: { sel: '.msg-list' }, wait: 1500 })
    }
  }

  // --- Tickets ---------------------------------------------------------------------------------------------------------
  if (ROLE_APPS[role].includes('Tickets') && (await openApp(pg, 'Tickets'))) {
    await pg.waitFor({ sel: '.ticket-card' }, 12000, 'tarjetas de tickets')
    await sleep(1200)
    await S('tickets-list', { must: { sel: '.ticket-card' }, wait: 1500 })
    await pg.click({ sel: '.tickets-bar__toggle' }, { wait: 800 })
    await S('tickets-filters', { must: { sel: '.tickets-panel' } })
    await pg.click({ sel: '.tickets-bar__toggle' }, { wait: 800 })
    await pg.click({ sel: '.tickets-bar__search .bar-icon-btn' }, { wait: 500 })
    await S('tickets-search', { must: { sel: '.search-pop' } })
    await pg.key('Escape', { wait: 400 })
    await pg.click({ sel: '.size-menu__btn' }, { wait: 500 })
    await S('tickets-size-menu', { must: { sel: '.size-menu__list' } })
    await pg.key('Escape', { wait: 400 })
    if (await pg.click({ sel: '.pagination__btn', text: '2', exact: true }, { wait: 900 })) {
      await S('tickets-page2', { must: { sel: '.pagination__btn--active', text: '2' }, wait: 1500 })
      await pg.click({ sel: '.pagination__btn', text: '1', exact: true }, { wait: 900 })
    }
    await pg.click({ sel: '.ticket-card', nth: 0 }, { wait: 900 })
    await pg.waitFor({ sel: '.msg-list' }, 8000, 'detalle de ticket')
    await S('ticket-detail', { must: { sel: '.msg-list' }, wait: 1600 })
  }

  // --- Pedidos ---------------------------------------------------------------------------------------------------------
  if (await openApp(pg, 'Orders')) {
    await sleep(1500)
    await S('orders', { must: { sel: '.os-app.is-active' }, wait: 1500 })
    if (role !== 'client' && (await has({ sel: '[role="button"]', text: 'Seed order' }))) {
      await pg.click({ sel: '[role="button"]', text: 'Seed order', nth: 0 }, { wait: 900 })
      await S('order-detail', { must: { sel: '.os-app.is-active' }, wait: 1500 })
    }
  }

  // --- Usuarios --------------------------------------------------------------------------------------------------------
  if (ROLE_APPS[role].includes('Users') && (await openApp(pg, 'Users'))) {
    await pg.waitFor({ sel: '.user-card' }, 12000, 'tarjetas de usuarios')
    await sleep(1200)
    await S('users-list', { must: { sel: '.user-card' }, wait: 1500 })
    await pg.hover({ sel: '.user-card', nth: 3 }, 300)
    await pg.click({ sel: '.user-card__menu-btn', nth: 3 }, { wait: 500 })
    await S('users-card-menu', { must: { sel: '.user-menu' }, keepMouse: false })
    await pg.click({ sel: '.user-menu__item', text: 'Deactivate' }, { wait: 600 })
    await S('users-deactivate-dialog', { must: { sel: '.dialog' }, wait: 1300 })
    await pg.click({ sel: '.dialog__btn--safe' }, { wait: 900 })
  }

  // --- Buzon -----------------------------------------------------------------------------------------------------------
  if (await openApp(pg, 'Inbox')) {
    await pg.waitFor({ sel: '.user-card' }, 12000, 'tarjetas del Buzon')
    await sleep(1200)
    await S('inbox-list', { must: { sel: '.user-card' }, wait: 1500 })
    if (await has({ sel: '.inbox-start__btn' })) {
      await pg.click({ sel: '.inbox-start__btn' }, { wait: 600 })
      await pg.typeText('member-0', 200)
      await pg.waitFor({ sel: '.start-pop__list [role="option"]' }, 8000, 'resultados del buscador de usuarios')
      await S('inbox-start-menu', { must: { sel: '.start-pop' }, wait: 1200 })
      await pg.key('Escape', { wait: 500 })
    }
    // Chat abierto (el primero de la lista que no esta cerrado) y chat cerrado con aviso.
    const peer = { admin: 'iso-agent', agent: 'iso-client', client: 'iso-admin' }[role]
    await pg.click({ sel: '.user-card', text: peer }, { wait: 900 })
    await pg.waitFor({ sel: '.msg-list' }, 8000, 'chat directo')
    await S('inbox-chat-open', { must: { sel: '.msg-list' }, wait: 1600 })
    await back(pg)
    const closedPeer = { admin: 'member-01', agent: null, client: 'iso-agent2' }[role]
    if (closedPeer && (await has({ sel: '.user-card', text: closedPeer }))) {
      await pg.click({ sel: '.user-card', text: closedPeer }, { wait: 900 })
      await pg.waitFor({ sel: '.msg-list' }, 8000, 'chat directo cerrado')
      await S('inbox-chat-closed', { must: { sel: '.chat-composer-notice' }, wait: 1600 })
      await back(pg)
    }
    await pg.hover({ sel: '.user-card', text: peer }, 300)
    await pg.click({ sel: '.user-card .user-card__menu-btn', nth: 0 }, { wait: 500 })
    if (await has({ sel: '.user-menu__item', text: 'Delete' })) {
      await pg.click({ sel: '.user-menu__item', text: 'Delete' }, { wait: 600 })
      await S('inbox-delete-dialog', { must: { sel: '.dialog' }, wait: 1300 })
      await pg.click({ sel: '.dialog__btn--safe' }, { wait: 900 })
    }
  }

  // --- Ajustes y Perfil ------------------------------------------------------------------------------------------------
  if (role === 'admin' && (await openApp(pg, 'Settings'))) {
    await sleep(1500)
    await S('settings', { must: { sel: '.os-app.is-active' }, wait: 1500 })
  }
  if (role !== 'admin' && (await openApp(pg, 'Profile'))) {
    await sleep(1500)
    await S('profile', { must: { sel: '.os-app.is-active' }, wait: 1500 })
  }
  await goHome(pg)
  return true
}

// ---------------------------------------------------------------------------------------------------------------------
// Orquestacion
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Prepara el entorno temporal (ver cabecera). Devuelve { ok, error, ... }. Todo queda bajo `tmpRoot/live`, que borra el runner.
 */
export function prepareLive(tmpRoot) {
  const python = venvPython()
  if (!python) return { ok: false, error: `no hay venv del backend (esperado en ${join(BACKEND, '.venv')})` }
  const seedRoot = join(tmpRoot, 'live')
  const seedDir = join(seedRoot, 'seed')
  mkdirSync(join(seedDir, 'data'), { recursive: true })
  mkdirSync(join(seedDir, 'uploads'), { recursive: true })
  const secrets = {
    SECRET_KEY: randomBytes(32).toString('hex'),
    ADMIN: 'Aa1-' + randomBytes(12).toString('hex'),
    AGENT: 'Aa1-' + randomBytes(12).toString('hex'),
    CLIENT: 'Aa1-' + randomBytes(12).toString('hex'),
    OTHER: 'Aa1-' + randomBytes(12).toString('hex'),
  }
  const baseVars = (dbPath, uploads, port, corsOrigin) => ({
    ISO_BACKEND_ROOT: BACKEND,
    ISO_SEED_ROOT: seedRoot,
    DATABASE_URL: dbPath,
    UPLOAD_DIR: uploads,
    SECRET_KEY: secrets.SECRET_KEY,
    ENVIRONMENT: 'development',
    PORT: String(port),
    CORS_ORIGINS: corsOrigin,
    MESSAGE_RETENTION_DAYS: '36500',
    LOGIN_IP_RATE_LIMIT_MAX: '1000000',
    LOGIN_RATE_LIMIT_MAX: '1000000',
    ACCESS_TOKEN_EXPIRE_MINUTES: '240',
    SESSIONS_VALID_AFTER: '0',
    AWS_SES_ACCESS_KEY_ID: '',
    AWS_SES_SECRET_ACCESS_KEY: '',
    AWS_SES_FROM_EMAIL: '',
    ISO_PW_ADMIN: secrets.ADMIN,
    ISO_PW_AGENT: secrets.AGENT,
    ISO_PW_CLIENT: secrets.CLIENT,
    ISO_PW_OTHER: secrets.OTHER,
  })
  const seedEnv = pythonEnv(baseVars(join(seedDir, 'data', 'iso.db'), join(seedDir, 'uploads'), 0, 'http://127.0.0.1'))
  const verified = verifyEnvironment(python, seedEnv, seedRoot)
  if (!verified.ok) return { ok: false, error: `entorno inseguro: ${verified.error}`, verified }
  const seeded = seedDatabase(python, seedEnv, seedRoot)
  if (!seeded.ok) return { ok: false, error: seeded.error }
  const users = seeded.summary.users
  const creds = {
    admin: { email: users.admin.email, password: secrets.ADMIN, username: users.admin.username },
    agent: { email: users.agent.email, password: secrets.AGENT, username: users.agent.username },
    client: { email: users.client.email, password: secrets.CLIENT, username: users.client.username },
  }
  return { ok: true, python, seedRoot, seedDir, verified: verified.info, summary: seeded.summary, creds, baseVars }
}

/** Arranca un backend con COPIA de la base sembrada. Devuelve { ok, port, apiUrl, proc, stop() }. */
export async function startBackend(env, runName, corsOrigin) {
  const runDir = join(env.seedRoot, `run-${runName}`)
  mkdirSync(join(runDir, 'data'), { recursive: true })
  copyFileSync(join(env.seedDir, 'data', 'iso.db'), join(runDir, 'data', 'iso.db'))
  const port = await freePort()
  if (!port) return { ok: false, error: 'sin puerto libre' }
  const vars = env.baseVars(join(runDir, 'data', 'iso.db'), join(env.seedDir, 'uploads'), port, corsOrigin)
  const procEnv = pythonEnv(vars)
  const verified = verifyEnvironment(env.python, procEnv, env.seedRoot)
  if (!verified.ok) return { ok: false, error: `entorno inseguro: ${verified.error}` }
  const logFile = join(runDir, 'server.log')
  const out = []
  const proc = spawn(env.python, ['-m', 'uvicorn', 'app.main:socket_app', '--app-dir', BACKEND, '--host', '127.0.0.1', '--port', String(port), '--log-level', 'warning'], {
    cwd: runDir, env: procEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  proc.stdout.on('data', (d) => out.push(String(d)))
  proc.stderr.on('data', (d) => out.push(String(d)))
  const healthy = await waitHealth(port, proc)
  if (!healthy) {
    killTree(proc)
    return { ok: false, error: `el backend no arranco: ${out.join('').split(/\r?\n/).slice(-4).join(' | ')}` }
  }
  return {
    ok: true,
    port,
    apiUrl: `http://127.0.0.1:${port}`,
    proc,
    runDir,
    log: () => out.join(''),
    async stop() {
      killTree(proc)
      await sleep(300)
      try { writeFileSync(logFile, out.join('')) } catch { /* sin log */ }
      return portIsFree(port)
    },
  }
}


// ---------------------------------------------------------------------------------------------------------------------
// Suite: recorrido por rol x pagina x tema + comparacion contra `clean`
// ---------------------------------------------------------------------------------------------------------------------

const VIEWPORT = { width: 1280, height: 800 }

function liveUrl(baseUrl, env, backend, { page, role, theme, extra = '', hostile = 'all' }) {
  const q = new URLSearchParams({
    live: backend.apiUrl,
    apiKey: env.summary.api_key,
    user: role,
    now: env.nowIso,
    theme,
    runner: '1',
    compare: 'none',
    hostile,
  })
  return `${baseUrl}/isolation/${page}.html?${q}${extra}`
}

async function pool(list, jobs, fn) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(jobs, list.length) }, async () => {
    while (next < list.length) await fn(list[next++])
  }))
}

/** Un recorrido: backend propio con base copiada, pagina en Chrome, login real y todos los estados del rol. */
async function runWalkJob(ctx, env, job) {
  const row = { ...job, states: {}, notes: [], errors: [], fatal: null, appsSeen: [], appsExpected: [], ws: null }
  const name = `${job.role}-${job.page}-${job.theme}`
  const backend = await startBackend(env, name, ctx.baseUrl)
  if (!backend.ok) { row.fatal = backend.error; return row }
  const pg = new LivePage(ctx.cdp, name, VIEWPORT)
  try {
    const opened = await pg.open(liveUrl(ctx.baseUrl, env, backend, job))
    if (!opened.ok) { row.fatal = `no se pudo abrir la pagina: ${opened.error}`; return row }
    if (!(await pg.waitExpr('Boolean(window.__live && window.__live.ready)', 40000))) { row.fatal = 'la pagina live no cargo (window.__live)'; return row }
    // Sonda del host (M1): el CSS y el JavaScript de la pagina estan aplicados de verdad; si no, un PASS seria vacuo. La evalua runLiveSuite.
    row.hostProbe = await pg.val('window.__live.hostProbe()', null)
    await pg.live('siteJsReset')
    // Foco de la pagina en su propio elemento antes de abrir el widget (la verificacion funcional lo comprueba).
    const ok = await walkRole(pg, job.role, env.creds[job.role], ctx.opts.shots)
    if (!ok) row.fatal = `el recorrido se interrumpio: ${pg.notes.slice(-3).join('; ')}`
    row.states = pg.states
    row.notes = pg.notes
    row.errors = pg.errors
    row.appsSeen = pg.appsSeen || []
    row.appsExpected = pg.appsExpected || []
    row.ws = { created: pg.ws.created, closed: pg.ws.closed }
    row.serverLog = backend.log()
  } finally {
    await pg.close()
    row.portFree = await backend.stop()
  }
  return row
}

export async function runLiveSuite(ctx) {
  const { opts, compare } = ctx
  const { hostProbeCheck } = await import(pathToFileURL(join(HERE, '..', '..', '..', 'apps', 'demo', 'isolation', 'host-probe.js')).href)
  if (opts.shots) mkdirSync(opts.shots, { recursive: true })
  const log = (m) => console.log(m)
  const env = prepareLive(ctx.tmpRoot)
  if (!env.ok) return { ok: false, error: env.error, rows: [], checks: [] }
  env.nowIso = new Date(Date.parse(env.summary.last_ts) + 30 * 60 * 1000).toISOString()
  log(`Entorno live: DATABASE_URL y UPLOAD_DIR dentro de ${env.seedRoot}; SES desactivado (${env.verified.ses ? 'ACTIVO' : 'apagado'}); correo: ninguno.`)
  log(`Siembra: ${JSON.stringify(env.summary.counts)}; ultima marca ${env.summary.last_ts}; tiempo congelado en ${env.nowIso}.`)

  const roles = opts.roles || LIVE_ROLES
  const pages = opts.pages.filter((p) => LIVE_PAGES.includes(p))
  const themes = opts.themes
  const jobs = []
  if (!opts.noWalk) for (const role of roles) for (const theme of themes) for (const page of pages) jobs.push({ role, page, theme })
  log(`Recorridos: ${jobs.length} (${opts.jobs} en paralelo), un backend temporal por recorrido.`)
  const rows = []
  const t0 = Date.now()
  await pool(jobs, opts.jobs, async (j) => {
    const r = await runWalkJob(ctx, env, j)
    rows.push(r)
    const nStates = Object.values(r.states).filter(Boolean).length
    log(`  ${j.role} ${j.page} ${j.theme}: ${r.fatal ? 'FALLO ' + r.fatal : nStates + ' estados'} (${Math.round((Date.now() - t0) / 1000)} s)`)
  })

  // Comparar contra clean del mismo rol y tema.
  const results = []
  for (const r of rows) {
    const base = rows.find((x) => x.page === 'clean' && x.role === r.role && x.theme === r.theme)
    const entry = { row: r, perState: {}, fails: [] }
    const ids = new Set([...Object.keys(r.states), ...(base ? Object.keys(base.states) : [])])
    for (const id of ids) {
      const a = r.states[id]
      const b = base ? base.states[id] : null
      if (r.fatal && !a) { entry.perState[id] = { diffs: null, note: 'sin estado' }; continue }
      if (!a || !a.fp) { entry.perState[id] = { diffs: null, note: 'sin huella' }; entry.fails.push(`${id}: sin huella`); continue }
      if (!a.reached) entry.fails.push(`${id}: estado no alcanzado`)
      if (r.page === 'clean') { entry.perState[id] = { diffs: [], hash: a.fp.hash, nodes: a.fp.nodes.length }; continue }
      if (!b || !b.fp) { entry.perState[id] = { diffs: null, note: 'sin referencia' }; entry.fails.push(`${id}: sin referencia en clean`); continue }
      const diffs = compare.compareFingerprints(b.fp, a.fp)
      if (b.fp.textHash !== a.fp.textHash) diffs.push({ path: '(texto)', prop: 'textHash', expected: b.fp.textHash, actual: a.fp.textHash })
      entry.perState[id] = { diffs, hash: a.fp.hash, nodes: a.fp.nodes.length }
      if (diffs.length) entry.fails.push(`${id}: ${diffs.length} diferencia(s)`)
    }
    if (r.fatal) entry.fails.push(`recorrido: ${r.fatal}`)
    const hp = hostProbeCheck(r.page, 'all', r.hostProbe)
    if (!hp.ok) entry.fails.push(`host-probe-active: ${hp.detail}`)
    const apps = JSON.stringify(r.appsSeen) === JSON.stringify(r.appsExpected)
    if (!apps) entry.fails.push(`apps visibles ${JSON.stringify(r.appsSeen)} distintas de ${JSON.stringify(r.appsExpected)}`)
    if (r.errors.length) entry.fails.push(`errores de consola: ${r.errors.slice(0, 2).join(' | ')}`)
    if (r.portFree === false) entry.fails.push('puerto del backend ocupado tras cerrar')
    results.push(entry)
  }
  return { ok: true, env, rows, results }
}

// ---------------------------------------------------------------------------------------------------------------------
// Informe y punto de entrada
// ---------------------------------------------------------------------------------------------------------------------

const pad = (s, n) => String(s).padEnd(n)

function printWalkReport(suite) {
  const { results } = suite
  const roles = [...new Set(results.map((e) => e.row.role))]
  for (const role of roles) {
    for (const theme of LIVE_THEMES) {
      const group = results.filter((e) => e.row.role === role && e.row.theme === theme)
      if (!group.length) continue
      const pages = ['clean', 'hostile', 'host-tailwind', 'host-plain'].filter((p) => group.some((e) => e.row.page === p))
      const ids = []
      for (const e of group) for (const id of Object.keys(e.perState)) if (!ids.includes(id)) ids.push(id)
      console.log(`\nROL ${role} | TEMA ${theme}   (celdas: diferencias de huella contra clean; clean = nodos)`)
      console.log(pad('ESTADO', 26) + pages.map((p) => pad(p, 15)).join(''))
      for (const id of ids) {
        const cells = pages.map((p) => {
          const e = group.find((x) => x.row.page === p)
          const st = e && e.perState[id]
          if (!st) return pad('-', 15)
          if (st.diffs === null) return pad(st.note || 'sin dato', 15)
          if (p === 'clean') return pad(`ref ${st.nodes}n`, 15)
          return pad(st.diffs.length === 0 ? '0' : `${st.diffs.length} DIFS`, 15)
        })
        console.log(pad(id, 26) + cells.join(''))
      }
    }
  }
  console.log('')
  for (const e of results) {
    if (!e.fails.length) continue
    console.log(`FALLO ${e.row.role} ${e.row.page} ${e.row.theme}:`)
    for (const f of e.fails.slice(0, 20)) console.log(`  ${f}`)
    for (const [id, st] of Object.entries(e.perState)) {
      if (st.diffs && st.diffs.length) for (const d of st.diffs.slice(0, 6)) console.log(`    [${id}] ${d.path.slice(-90)} | ${d.prop} | esperado "${d.expected}" | obtenido "${d.actual}"`)
    }
    if (e.row.notes.length) console.log(`  notas: ${e.row.notes.slice(0, 8).join(' | ')}`)
  }
}

export async function runLiveMode(ctx) {
  const suite = await runLiveSuite(ctx)
  if (!suite.ok) { console.error(`ERROR del modo live: ${suite.error}`); return 1 }
  if (suite.results.length) printWalkReport(suite)
  const failed = suite.results.filter((e) => e.fails.length)
  if (suite.results.length) console.log(`\nRecorridos sin fallos: ${suite.results.length - failed.length}/${suite.results.length}.`)

  // Verificaciones funcionales (hostile y clean, los dos temas): un backend propio y tres paginas por ejecucion.
  let funcFailed = 0
  if (!ctx.opts.noFunctional) {
    const fn = await import(pathToFileURL(join(HERE, 'isolation-live-functional.mjs')).href)
    const fpages = ctx.opts.pages.filter((p) => p === 'hostile' || p === 'clean')
    const fjobs = []
    for (const theme of ctx.opts.themes) for (const page of fpages) fjobs.push({ page, theme })
    // Residuo documentado (--residue): manejadores del sitio en CAPTURA sobre window. Corren antes que todo lo del widget y no se pueden neutralizar:
    // el verificador debe FALLAR (el login real ya no llega a enfocar los campos).
    if (ctx.opts.residue && fpages.includes('hostile')) fjobs.push({ page: 'hostile', theme: ctx.opts.themes[0], hostile: 'js-capture', residue: true })
    console.log(`\nVerificaciones funcionales: ${fjobs.length} ejecuciones (dos usuarios con Socket.IO real y una pagina tactil cada una).`)
    const outs = []
    await pool(fjobs, Math.min(ctx.opts.jobs, 2), async (j) => {
      const o = await fn.runFunctionalJob(ctx, suite.env, j)
      outs.push(o)
      console.log(`  funcional ${j.page} ${j.theme}: ${o.fatal ? 'FALLO ' + o.fatal : o.checks.length + ' checks'}`)
    })
    printFunctionalReport(outs, ctx.opts.verbose)
    const failedOut = (o) => Boolean(o.fatal) || o.checks.some((c) => c.ok === false) || o.portFree === false
    // Un residuo que NO falla es un error del spec (hay que actualizarlo); uno que falla es lo esperado y no cuenta.
    funcFailed = outs.filter((o) => (o.job.residue ? !failedOut(o) : failedOut(o))).length
    for (const o of outs) if (o.job.residue) console.log(`  residuo ${o.job.page}?${o.job.hostile} ${o.job.theme}: ${failedOut(o) ? 'FALLA como se espera (residuo documentado)' : 'NO FALLA: el residuo documentado ya no se reproduce, actualizar el spec'}`)
  }
  return failed.length || funcFailed ? 1 : 0
}

function printFunctionalReport(outs, verbose) {
  const label = (o) => (o.job.hostile ? `${o.job.page}?${o.job.hostile}` : o.job.page)
  const cols = outs.slice().sort((a, b) => (label(a) + a.job.theme).localeCompare(label(b) + b.job.theme))
  const ids = []
  for (const o of cols) for (const c of o.checks) if (!ids.includes(c.id)) ids.push(c.id)
  const cell = (c) => (c ? (c.ok === null ? 'N/M' : c.ok ? 'PASS' : 'FAIL') : '-')
  console.log('')
  console.log(pad('CHECK', 42) + cols.map((o) => pad(`${label(o)}/${o.job.theme}`, 20)).join(''))
  for (const id of ids) {
    console.log(pad(id, 42) + cols.map((o) => pad(cell(o.checks.find((x) => x.id === id)), 20)).join(''))
  }
  // El conteo separa lo medido (PASS) de lo no medible (N/M): un check que no mide nada no cuenta como PASS.
  console.log('')
  for (const o of cols) {
    const pass = o.checks.filter((c) => c.ok === true).length
    const fail = o.checks.filter((c) => c.ok === false).length
    const nm = o.checks.filter((c) => c.ok === null).length
    console.log(`  ${label(o)}/${o.job.theme}${o.job.residue ? ' (residuo)' : ''}: ${pass} medidos PASS, ${fail} FAIL, ${nm} no medible${nm === 1 ? '' : 's'} (N/M, no cuentan como PASS)`)
  }
  console.log('')
  for (const o of cols) {
    if (o.fatal) console.log(`${o.job.residue ? 'RESIDUO' : 'FALLO'} funcional ${label(o)}/${o.job.theme}: ${o.fatal}`)
    for (const c of o.checks) if (c.ok === false || (verbose && c.ok !== false)) console.log(`  [${label(o)}/${o.job.theme}] ${c.ok === null ? 'N/M ' : c.ok ? 'PASS' : 'FAIL'} ${c.id}: ${c.detail}`)
    if (o.portFree === false) console.log(`  [${label(o)}/${o.job.theme}] FAIL el puerto del backend sigue ocupado`)
    if (o.notes.length && (o.fatal || o.checks.some((c) => c.ok === false))) console.log(`  notas ${label(o)}/${o.job.theme}: ${o.notes.slice(0, 10).join(' | ')}`)
    if (o.errors.length) console.log(`  consola ${label(o)}/${o.job.theme}: ${o.errors.slice(0, 3).join(' | ')}`)
  }
}

export { LivePage, login, goHome, openApp, LAUNCHER, VIEWPORT, liveUrl, sleep }
