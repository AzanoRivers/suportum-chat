#!/usr/bin/env node
// Runner del verificador de aislamiento (feature 19 fase 4).
//
//   node scripts/isolation-run.mjs [--dist <carpeta>] [--pages a,b] [--scenarios a,b] [--themes dark,light] [--jobs N]
//                                  [--json <archivo>] [--screenshots <carpeta>] [--base-url <url de un servidor ya levantado, nunca el 5173 ni el 8001>]
//                                  [--residue] [--mutation-test] [--no-variants] [--verbose]
//
// Que hace:
//   1. Construye la demo (`apps/demo`, con las paginas `isolation/*.html`) en una carpeta temporal con `vite build`, o usa la que
//      se le pase con `--dist` (por ejemplo el resultado de `pnpm --filter demo build`).
//   2. Levanta un servidor estatico PROPIO en un puerto alto libre (el del sistema, nunca el 5173 de la demo ni el 8001 del backend).
//   3. Lanza Chrome headless con un perfil temporal y habla CDP directamente por WebSocket (sin puppeteer ni playwright: el
//      WebSocket global de Node alcanza). Cada pagina se abre en un contexto de navegador nuevo y aislado (storage limpio).
//   4. Recorre las 4 paginas (clean, hostile, host-tailwind, host-plain) x escenarios x temas y las variantes hostiles (css, vars, js, inter,
//      ancestor, ancestor-stack, overlay), lee `window.__ISOLATION_RESULT__`,
//      compara la huella de cada pagina contra `clean.html` del mismo escenario y tema (con `isolation/compare.js`, la misma
//      definicion que usa la pagina) y recalcula los checks de comparacion.
//      Atiende las peticiones de entrada REAL del verificador: raton (`window.__ISOLATION_MOUSE__`, via `Input.dispatchMouseEvent`: clics sobre
//      el lanzador y el panel con hit-testing de verdad, checks `top-layer`), teclado, portapapeles, rueda y toques (`__ISOLATION_INPUT__`,
//      check `host-js-isolation`) y pixeles de la pantalla (`__ISOLATION_PIXEL__`, check `top-layer-backdrop`). Ver `scripts/cdp-input.mjs`.
//      REEVALUA la sonda del host (`host-probe-active`, M1) sobre los datos de la pagina: un host con el CSS vacio no puede dar PASS.
//      `--mutation-test` lo comprueba vaciando el CSS del host en una copia temporal.
//   5. Imprime una tabla resumen y sale con codigo 1 si algun check falla. Siempre cierra Chrome y el servidor (incluso ante un
//      error) y comprueba que los puertos quedan libres.
//
// Requisitos: Chrome o Chromium instalado (variable CHROME_PATH para indicarlo), Node 22 o superior (WebSocket global).
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runInputOps, samplePixel } from './cdp-input.mjs'
import { applyMutations, evaluateMutations } from './isolation-mutation.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEMO = resolve(HERE, '..', '..', '..', 'apps', 'demo')
const ISO = join(DEMO, 'isolation')

const ALL_PAGES = ['clean', 'hostile', 'host-tailwind', 'host-plain']
const ALL_SCENARIOS = ['login', 'register', 'error', 'register-error', 'connection']
const ALL_THEMES = ['dark', 'light']
/**
 * Variantes de la pagina hostil (solo login oscuro): `css` y `vars` localizan la fuga; `inter` (el host redefine Inter con @font-face),
 * `ancestor` (transform, filter, contain, will-change, perspective), `ancestor-stack` (contexto de apilamiento con z-index bajo y un
 * hermano con z-index maximo encima) y `overlay` (fixed de la pagina con z-index maximo encima) deben PASAR gracias a la pila de
 * fuentes generica y a la capa superior. Con `--residue` se suma lo que sigue siendo imposible desde el widget (ver spec, 9.8).
 */
const HOSTILE_VARIANTS = ['css', 'vars', 'js', 'inter', 'ancestor', 'ancestor-stack', 'overlay']
/**
 * Residuos documentados (deben FALLAR con `--residue`): `display-none` (un ancestro oculta el host) y `js-capture` (manejadores del sitio en
 * fase de CAPTURA sobre window, que corren antes que cualquier cosa del widget). Si uno deja de fallar, el runner lo marca como error:
 * el spec dice que es un residuo y habria que actualizarlo.
 */
const KNOWN_RESIDUE_VARIANTS = ['display-none', 'js-capture']
const PAGE_TIMEOUT_MS = 90000
const VIEWPORT = { width: 1280, height: 800 }

function parseArgs(argv) {
  const o = { baseUrl: null, shots: null, dist: null, pages: ALL_PAGES, scenarios: ALL_SCENARIOS, themes: ALL_THEMES, jobs: 3, json: null, variants: true, residue: false, verbose: false, live: false, roles: null, noWalk: false, noFunctional: false, mutationTest: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--dist') o.dist = resolve(next())
    else if (a === '--base-url') o.baseUrl = next().replace(/\/$/, '')
    else if (a === '--pages') o.pages = next().split(',')
    else if (a === '--scenarios') o.scenarios = next().split(',')
    else if (a === '--themes') o.themes = next().split(',')
    else if (a === '--jobs') o.jobs = Math.max(1, Number(next()) || 1)
    else if (a === '--json') o.json = resolve(next())
    else if (a === '--screenshots') o.shots = resolve(next())
    else if (a === '--no-variants') o.variants = false
    else if (a === '--residue') o.residue = true
    else if (a === '--verbose') o.verbose = true
    else if (a === '--live') o.live = true
    else if (a === '--roles') o.roles = next().split(',')
    else if (a === '--no-walk') o.noWalk = true
    else if (a === '--no-functional') o.noFunctional = true
    else if (a === '--mutation-test') o.mutationTest = true
    else console.warn(`argumento desconocido: ${a}`)
  }
  return o
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** Ruta de nodo abreviada para las tablas: conserva el final, que es lo que identifica al elemento. */
const shortPath = (p) => (p.length > 110 ? '...' + p.slice(-107) : p)

// ---------------------------------------------------------------------------------------------------------------------
// Build y servidor estatico
// ---------------------------------------------------------------------------------------------------------------------

async function buildDemo(outDir) {
  const { build } = await import('vite')
  await build({
    root: DEMO,
    configFile: join(DEMO, 'vite.config.ts'),
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true, reportCompressedSize: false },
  })
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon', '.json': 'application/json' }

function startServer(root) {
  const base = resolve(root)
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent((req.url || '/').split('?')[0])
    const rel = normalize(pathname === '/' ? '/index.html' : pathname)
    const file = join(base, rel)
    if (!(file === base || file.startsWith(base + sep)) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end('not found')
      return
    }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' })
    res.end(readFileSync(file))
  })
  return new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => ok({ server, port: server.address().port }))
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Chrome y CDP
// ---------------------------------------------------------------------------------------------------------------------

function findChrome() {
  const env = process.env.CHROME_PATH
  const candidates = [
    env,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean)
  return candidates.find((c) => existsSync(c)) || null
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

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.listeners = new Set()
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data)
      if (m.id && this.pending.has(m.id)) {
        const { ok, fail } = this.pending.get(m.id)
        this.pending.delete(m.id)
        if (m.error) fail(new Error(`${m.error.message}`))
        else ok(m.result)
      } else if (m.method) for (const l of this.listeners) l(m)
    }
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id
    return new Promise((ok, fail) => {
      this.pending.set(id, { ok, fail })
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }
  on(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}

/** Lanza Chrome y conecta el DevTools. Devuelve `{ ok: true, proc, cdp, debugPort, exe }` o `{ ok: false, error }` (no lanza por fallos propios). */
async function launchChrome(profileDir, extraEnv = {}) {
  const exe = findChrome()
  if (!exe) return { ok: false, error: 'No se encontro Chrome/Chromium. Define CHROME_PATH con la ruta del ejecutable.' }
  const args = [
    '--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profileDir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--force-color-profile=srgb', 'about:blank',
  ]
  const proc = spawn(exe, args, { stdio: 'ignore', windowsHide: true, env: { ...process.env, ...extraEnv } })
  const portFile = join(profileDir, 'DevToolsActivePort')
  let info = null
  for (let i = 0; i < 120 && !info; i++) {
    if (proc.exitCode !== null) return { ok: false, error: `Chrome termino al arrancar (codigo ${proc.exitCode})` }
    if (existsSync(portFile)) {
      const [port, path] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/)
      if (port && path) info = { port: Number(port), path }
    }
    if (!info) await sleep(250)
  }
  if (!info) { killTree(proc); return { ok: false, error: 'Chrome no publico su puerto de depuracion' } }
  const ws = new WebSocket(`ws://127.0.0.1:${info.port}${info.path}`)
  const connected = await new Promise((ok) => { ws.onopen = () => ok(true); ws.onerror = () => ok(false) })
  if (!connected) { killTree(proc); return { ok: false, error: 'no se pudo conectar al DevTools de Chrome' } }
  return { ok: true, proc, cdp: new Cdp(ws), debugPort: info.port, exe }
}

/** Abre `url` en un contexto aislado, espera `window.__ISOLATION_RESULT__` y lo devuelve (con los errores de consola de la pagina). */
async function runPage(cdp, url, shotFile = null) {
  const ctx = await cdp.send('Target.createBrowserContext')
  let targetId = null
  const errors = []
  try {
    const t = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId })
    targetId = t.targetId
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    const off = cdp.on((m) => {
      if (m.sessionId !== sessionId) return
      if (m.method === 'Runtime.exceptionThrown') errors.push(`excepcion: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`)
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200)}`)
    })
    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, deviceScaleFactor: 1, mobile: false }, sessionId)
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId)
    await cdp.send('Page.navigate', { url }, sessionId)
    const t0 = Date.now()
    let result = null
    let shotTaken = !shotFile
    while (Date.now() - t0 < PAGE_TIMEOUT_MS) {
      if (!shotTaken) {
        const p = await cdp.send('Runtime.evaluate', { expression: 'Boolean(window.__ISOLATION_PAUSED__)', returnByValue: true }, sessionId)
        if (p.result && p.result.value === true) {
          const png = await cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId)
          writeFileSync(shotFile, Buffer.from(png.data, 'base64'))
          shotTaken = true
          await cdp.send('Runtime.evaluate', { expression: 'window.__ISOLATION_CONTINUE__ = true' }, sessionId)
        }
      }
      // Peticiones del verificador de entrada REAL: raton (hit-testing de verdad, sin el atajo de `el.click()`), secuencias de teclado,
      // portapapeles, rueda y toques (`__ISOLATION_INPUT__`) y pixeles de la pagina (`__ISOLATION_PIXEL__`). Ver scripts/cdp-input.mjs.
      const m = await cdp.send('Runtime.evaluate', { expression: POLL_REQUESTS, returnByValue: true }, sessionId)
      if (m.result && typeof m.result.value === 'string') {
        const req = JSON.parse(m.result.value)
        const sessionSend = (method, params) => cdp.send(method, params, sessionId)
        if (req.mouse) {
          const r = req.mouse
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y, button: 'none' }, sessionId)
          if (r.kind === 'click') {
            await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 }, sessionId)
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', clickCount: 1 }, sessionId)
          }
          await cdp.send('Runtime.evaluate', { expression: `window.__ISOLATION_MOUSE_DONE__ = ${Number(r.n)}` }, sessionId)
        }
        if (req.input) {
          const done = await runInputOps(sessionSend, Array.isArray(req.input.ops) ? req.input.ops : [])
          if (!done.ok) errors.push(`entrada real: ${done.error}`)
          await cdp.send('Runtime.evaluate', { expression: `window.__ISOLATION_INPUT_DONE__ = ${Number(req.input.n)}` }, sessionId)
        }
        if (req.pixel) {
          const rgba = await samplePixel(sessionSend, Number(req.pixel.x), Number(req.pixel.y))
          await cdp.send('Runtime.evaluate', { expression: `window.__ISOLATION_PIXEL_RESULT__ = { n: ${Number(req.pixel.n)}, rgba: ${JSON.stringify(rgba)} }` }, sessionId)
        }
        continue
      }
      const r = await cdp.send('Runtime.evaluate', { expression: 'window.__ISOLATION_RESULT__ ? JSON.stringify(window.__ISOLATION_RESULT__) : null', returnByValue: true }, sessionId)
      if (r.result && typeof r.result.value === 'string') { result = JSON.parse(r.result.value); break }
      await sleep(150)
    }
    off()
    if (!result) return { ok: false, error: `sin resultado tras ${PAGE_TIMEOUT_MS / 1000}s`, errors }
    return { ok: true, result, errors }
  } catch (e) {
    return { ok: false, error: e.message, errors }
  } finally {
    try { if (targetId) await cdp.send('Target.closeTarget', { targetId }) } catch { /* ya cerrado */ }
    try { await cdp.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId }) } catch { /* idem */ }
  }
}

/** Un solo `evaluate` que devuelve las peticiones pendientes de la pagina (raton, entrada, pixel) o null. */
const POLL_REQUESTS = `(() => {
  const w = window
  const out = {}
  if (w.__ISOLATION_MOUSE__ && w.__ISOLATION_MOUSE__.n !== w.__ISOLATION_MOUSE_DONE__) out.mouse = w.__ISOLATION_MOUSE__
  if (w.__ISOLATION_INPUT__ && w.__ISOLATION_INPUT__.n !== w.__ISOLATION_INPUT_DONE__) out.input = w.__ISOLATION_INPUT__
  if (w.__ISOLATION_PIXEL__ && !(w.__ISOLATION_PIXEL_RESULT__ && w.__ISOLATION_PIXEL_RESULT__.n === w.__ISOLATION_PIXEL__.n)) out.pixel = w.__ISOLATION_PIXEL__
  return Object.keys(out).length ? JSON.stringify(out) : null
})()`

const portIsFree = (port) => new Promise((ok) => {
  const s = net.createServer()
  s.once('error', () => ok(false))
  s.listen(port, '127.0.0.1', () => s.close(() => ok(true)))
})

// ---------------------------------------------------------------------------------------------------------------------
// Principal
// ---------------------------------------------------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  globalThis.__ISO_VERBOSE = opts.verbose
  const compareMod = await import(pathToFileURL(join(ISO, 'compare.js')).href)
  const { compareFingerprints, comparisonChecks } = compareMod
  const { hostProbeCheck } = await import(pathToFileURL(join(ISO, 'host-probe.js')).href)

  const tmpRoot = mkdtempSync(join(tmpdir(), 'suportum-iso-'))
  const profileDir = join(tmpRoot, 'profile')
  const buildDir = join(tmpRoot, 'dist')
  let serverInfo = null
  let chrome = null
  let exitCode = 1
  const ports = []
  const cleanup = async () => {
    try { if (chrome) { try { await chrome.cdp.send('Browser.close') } catch { /* cerrado */ } } } catch { /* idem */ }
    if (chrome) { await sleep(300); killTree(chrome.proc) }
    if (serverInfo) await new Promise((r) => serverInfo.server.close(r))
    await sleep(300)
    try { rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) } catch { /* se limpia en el siguiente arranque del SO */ }
  }
  const onSignal = () => { void cleanup().finally(() => process.exit(130)) }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  // Unico `try/catch` del runner: lo que lanzan vite, el sistema de archivos y CDP (terceros que solo fallan lanzando) se convierte aqui en
  // un codigo de salida. Los fallos propios (sin Chrome, sin dist) son retornos controlados y salen del bloque con `break body`.
  try {
    body: {
    let dist = opts.dist
    if (!dist && !opts.baseUrl) {
      console.log('Construyendo la demo (vite build) en una carpeta temporal...')
      await buildDemo(buildDir)
      dist = buildDir
    }
    // Prueba de mutacion (M1): se trabaja sobre una COPIA temporal con el CSS del host vaciado y solo con las paginas de referencia.
    let mutations = null
    if (opts.mutationTest) {
      if (opts.baseUrl) {
        console.error('ERROR del runner: --mutation-test necesita una demo construida (no admite --base-url).')
        exitCode = 1
        break body
      }
      const mutDir = join(tmpRoot, 'dist-mutated')
      cpSync(dist, mutDir, { recursive: true })
      mutations = applyMutations(mutDir)
      dist = mutDir
      opts.pages = ['clean', 'hostile', 'host-tailwind', 'host-plain']
      opts.scenarios = ['login']
      opts.themes = ['dark']
      opts.variants = false
      console.log(`Prueba de mutacion: ${mutations.map((m) => `${m.page} (${m.what}${m.applied ? '' : ', NO aplicada'})`).join('; ')}`)
    }
    let baseUrl = opts.baseUrl
    if (!baseUrl) {
      if (!existsSync(join(dist, 'isolation', 'clean.html'))) {
        console.error(`ERROR del runner: no hay isolation/clean.html en ${dist}. Ejecuta el build de la demo.`)
        exitCode = 1
        break body
      }
      serverInfo = await startServer(dist)
      ports.push(serverInfo.port)
      baseUrl = `http://127.0.0.1:${serverInfo.port}`
    }
    const launched = await launchChrome(profileDir, opts.live || opts.mutationTest ? { TZ: 'UTC' } : {})
    if (!launched.ok) {
      console.error(`ERROR del runner: ${launched.error}`)
      exitCode = 1
      break body
    }
    chrome = launched
    ports.push(chrome.debugPort)
    console.log(`${serverInfo ? `Servidor estatico en 127.0.0.1:${serverInfo.port}` : `Servidor externo ${baseUrl}`}, Chrome (${chrome.exe}) con DevTools en ${chrome.debugPort}`)

    if (opts.live) {
      // Modo live (spec seccion 11): backend real temporal + siembra + recorrido con sesion iniciada. Ver scripts/isolation-live.mjs.
      const live = await import(pathToFileURL(join(HERE, 'isolation-live.mjs')).href)
      const liveOpts = { ...opts, pages: opts.pages === ALL_PAGES ? live.LIVE_PAGES : opts.pages, themes: opts.themes, jobs: Math.min(opts.jobs, 4) }
      const code = await live.runLiveMode({ opts: liveOpts, cdp: chrome.cdp, baseUrl, tmpRoot, compare: compareMod })
      exitCode = code
    } else {

    // Lista de ejecuciones.
    const jobs = []
    for (const page of opts.pages) {
      for (const scenario of opts.scenarios) {
        for (const theme of opts.themes) jobs.push({ page, scenario, theme, hostile: null, label: page })
      }
    }
    if (opts.variants && opts.pages.includes('hostile')) {
      const variants = [...HOSTILE_VARIANTS, ...(opts.residue ? KNOWN_RESIDUE_VARIANTS : [])]
      for (const hostile of variants) jobs.push({ page: 'hostile', scenario: 'login', theme: 'dark', hostile, label: `hostile?${hostile}`, residue: KNOWN_RESIDUE_VARIANTS.includes(hostile) })
    }
    // Autoprueba del verificador: la pagina limpia dos veces debe dar la misma huella.
    if (opts.pages.includes('clean')) for (const scenario of opts.scenarios) jobs.push({ page: 'clean', scenario, theme: 'dark', hostile: null, label: 'clean (repeticion)', repeat: true })

    if (opts.shots) mkdirSync(opts.shots, { recursive: true })
    const urlFor = (j) => {
      const q = new URLSearchParams({ scenario: j.scenario, theme: j.theme, compare: 'none', runner: '1' })
      if (j.hostile) q.set('hostile', j.hostile)
      if (opts.shots) q.set('pause', '1')
      return `${baseUrl}/isolation/${j.page}.html?${q}`
    }

    const runJob = async (j) => {
      const shot = opts.shots ? join(opts.shots, `${j.label.replace(/[^\w-]+/g, '_')}-${j.scenario}-${j.theme}.png`) : null
      const r = await runPage(chrome.cdp, urlFor(j), shot)
      j.run = r
      if (opts.verbose) console.log(`  ${j.label} ${j.scenario} ${j.theme}: ${r.ok ? 'ok ' + JSON.stringify(r.result.extras && { focusRestored: r.result.extras.focusRestored }) : r.error}`)
    }
    const pool = async (list) => {
      let next = 0
      await Promise.all(Array.from({ length: Math.min(opts.jobs, list.length) }, async () => {
        while (next < list.length) await runJob(list[next++])
      }))
    }

    // Primero la referencia (clean) y luego el resto.
    const baselineJobs = jobs.filter((j) => j.page === 'clean' && !j.repeat)
    const otherJobs = jobs.filter((j) => !(j.page === 'clean' && !j.repeat))
    console.log(`Ejecutando ${jobs.length} paginas (${opts.jobs} en paralelo)...`)
    await pool(baselineJobs)
    await pool(otherJobs)

    const baselines = new Map()
    for (const j of baselineJobs) if (j.run.ok && j.run.result.fingerprint) baselines.set(`${j.scenario}|${j.theme}`, j.run.result)

    // Comparar y recalcular los checks pendientes.
    const rows = []
    for (const j of jobs) {
      const row = { job: j, checks: [], diffs: [], errors: j.run.errors || [], hash: '', fatal: null }
      if (!j.run.ok) {
        row.fatal = j.run.error
        row.checks.push({ id: 'page-run', ok: false, detail: j.run.error })
        rows.push(row)
        continue
      }
      const res = j.run.result
      row.hash = res.fingerprintHash
      row.checks = res.checks.filter((c) => !['host-css-no-effect', 'host-vars-no-effect', 'works-with-tailwind-host', 'works-with-plain-host'].includes(c.id) || j.page === 'clean')
      if (j.page !== 'clean' || j.repeat) {
        const base = baselines.get(`${j.scenario}|${j.theme}`)
        if (!res.fingerprint) {
          row.checks.push({ id: 'compare', ok: false, detail: 'la pagina no produjo huella' })
        } else if (!base) {
          row.checks.push({ id: 'compare', ok: false, detail: 'no hay huella de referencia (clean.html fallo para este escenario y tema)' })
        } else {
          row.diffs = compareFingerprints(base.fingerprint, res.fingerprint)
          const meta = { nodes: res.fingerprint.nodes.length, zoom: res.fingerprint.zoom }
          if (j.repeat) row.checks.push({ id: 'self-test', ok: row.diffs.length === 0, detail: row.diffs.length === 0 ? 'dos cargas de clean.html dan la misma huella (el verificador es determinista)' : `${row.diffs.length} diferencia(s) entre dos cargas de la pagina limpia` })
          else row.checks.push(...comparisonChecks(j.page, j.hostile || 'all', row.diffs, meta))
        }
      } else {
        row.checks.push(...res.checks.filter((c) => ['host-css-no-effect', 'host-vars-no-effect', 'works-with-tailwind-host', 'works-with-plain-host'].includes(c.id)))
      }
      // La sonda del host se REEVALUA aqui sobre los datos que publica la pagina (`extras.hostProbe`), con la pagina y la variante que el
      // runner conoce: no se confia en el veredicto de la propia pagina. Sin datos, falla (M1).
      row.checks = row.checks.filter((c) => c.id !== 'host-probe-active')
      row.checks.push(res.extras && res.extras.hostProbe
        ? hostProbeCheck(j.page, j.hostile || 'all', res.extras.hostProbe)
        : { id: 'host-probe-active', ok: false, detail: 'la pagina no publico extras.hostProbe: no se puede comprobar que el CSS y el JavaScript del host estan activos' })
      if (row.errors.length) row.checks.push({ id: 'page-errors', ok: j.residue ? true : false, detail: row.errors.slice(0, 3).join(' | ') })
      rows.push(row)
    }

    // Informe
    const failedOf = (r) => r.checks.filter((c) => c.ok === false)
    const knownResidue = (r) => Boolean(r.job.residue)
    const pad = (s, n) => String(s).padEnd(n)
    console.log('')
    console.log(pad('PAGINA', 22) + pad('ESCENARIO', 16) + pad('TEMA', 7) + pad('RESULTADO', 11) + pad('DIFS', 6) + pad('HUELLA', 16) + 'FALLOS')
    for (const r of rows) {
      const failed = failedOf(r)
      const status = failed.length === 0 ? 'PASS' : knownResidue(r) ? 'RESIDUO' : 'FAIL'
      console.log(pad(r.job.label, 22) + pad(r.job.scenario, 16) + pad(r.job.theme, 7) + pad(status, 11) + pad(r.diffs.length, 6) + pad(r.hash || '-', 16) + failed.map((c) => c.id).join(', '))
    }
    // Un residuo documentado que ya no falla es un error del spec: hay que actualizarlo (o el widget lo arreglo y el residuo es historia).
    for (const r of rows) {
      if (knownResidue(r) && !failedOf(r).length) {
        r.checks.push({ id: 'residue-expected', ok: false, detail: `el residuo documentado "${r.job.label}" ya no falla: actualizar el spec y quitarlo de KNOWN_RESIDUE_VARIANTS` })
      }
    }
    const real = rows.filter((r) => failedOf(r).length && (!knownResidue(r) || r.checks.some((c) => c.id === 'residue-expected')))
    console.log('')
    for (const r of rows) {
      const failed = failedOf(r)
      if (!failed.length) continue
      console.log(`${knownResidue(r) ? 'RESIDUO CONOCIDO' : 'FALLO'}: ${r.job.label} ${r.job.scenario} ${r.job.theme}`)
      for (const c of failed) console.log(`  [${c.id}] ${c.detail}`)
      for (const d of r.diffs.slice(0, 12)) console.log(`    ${shortPath(d.path)} | ${d.prop} | esperado "${d.expected}" | obtenido "${d.actual}"`)
      if (r.diffs.length > 12) console.log(`    ... y ${r.diffs.length - 12} diferencias mas`)
    }
    const total = rows.length
    console.log(`\n${total - real.length}/${total} paginas sin fallos${rows.some(knownResidue) ? ` (${rows.filter((r) => knownResidue(r) && failedOf(r).length).length} con residuo conocido, no cuentan)` : ''}.`)
    if (opts.json) writeFileSync(opts.json, JSON.stringify(rows.map((r) => ({ page: r.job.label, scenario: r.job.scenario, theme: r.job.theme, hash: r.hash, checks: r.checks, diffs: r.diffs.slice(0, 200), errors: r.errors })), null, 2))
    exitCode = real.length ? 1 : 0
    if (mutations) {
      const verdict = evaluateMutations(mutations, rows)
      console.log('')
      console.log('PRUEBA DE MUTACION DE LA SONDA DEL HOST')
      for (const line of verdict.lines) console.log(`  ${line}`)
      console.log(verdict.ok ? 'La sonda muerde: con el CSS del host vacio el runner falla por pagina (el fallo de arriba es el esperado).' : 'La sonda NO muerde en todas las paginas.')
      // Los fallos de arriba SON la prueba: lo que cuenta es que cada mutacion haya fallado y el control no.
      exitCode = verdict.ok ? 0 : 1
    }
    }
    }
  } catch (e) {
    console.error(`ERROR del runner: ${e && e.message ? e.message : e}`)
    exitCode = 1
  } finally {
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
    await cleanup()
    const states = []
    for (const p of ports) states.push(`${p}: ${(await portIsFree(p)) ? 'libre' : 'OCUPADO'}`)
    console.log(`Puertos tras cerrar (${states.join(', ') || 'ninguno'}). Chrome: ${chrome && chrome.proc.exitCode === null ? 'SIGUE VIVO' : 'cerrado'}.`)
    if (states.some((s) => s.endsWith('OCUPADO'))) exitCode = exitCode || 1
  }
  process.exit(exitCode)
}

void main()
