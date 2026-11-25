#!/usr/bin/env node
// Prueba de CONSUMIDOR (feature 19, puerta de publicacion): el paquete tal como lo recibe otra web.
//
//   node scripts/consumer-smoke.mjs        (tras `pnpm build`; tambien `pnpm smoke:consumer`)
//
// Que hace, en carpetas temporales propias y sin red:
//   1. `pnpm pack` del paquete a un tarball y lo extrae como `node_modules/suportum-chat` de un proyecto CONSUMIDOR minimo (Vite + React,
//      SIN alias a `src`: lo que se prueba es `dist` y el `package.json` publicados).
//   2. Las dependencias de terceros (react, react-dom, lucide-react, socket.io-client, zustand, vite y @vitejs/plugin-react) se enlazan
//      con junctions al `node_modules` del monorepo (no hay red). Al terminar se borran SOLO los enlaces, nunca su destino.
//   3. El consumidor renderiza `<SuportumChat apiUrl apiKey />` en una pagina con CSS hostil basico (`button { display: none !important }`,
//      `html { font-size: 62.5% }`, `div { border: 3px solid red !important }`) y un manejador global de teclado hostil, y se compara con
//      la misma pagina SIN nada hostil (`?clean=1`). `vite build`, servidor estatico propio en un puerto alto libre y Chrome headless propio.
//   4. Con CDP verifica: host con shadow root abierto, CSS del widget DENTRO del shadow (cero reglas en `document.styleSheets` ni en
//      `<head>`), el widget abre y muestra el login (fetch interceptado en la pagina), misma geometria del panel y mismo color de boton que
//      la pagina limpia, un clic real abre el panel, teclear `a b/c` con `Input.dispatchKeyEvent` da `a b/c` y no hay errores de consola.
// Cierra Chrome y el servidor y comprueba que los puertos quedan libres. Sin `throw` propio: el unico try/catch esta en `main`.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, statSync, unlinkSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runInputOps } from './cdp-input.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(HERE, '..')
const MONOREPO_NODE_MODULES = [join(PKG, 'node_modules'), join(PKG, '..', '..', 'apps', 'demo', 'node_modules'), join(PKG, '..', '..', 'node_modules')]
const LINKED_DEPS = ['react', 'react-dom', 'lucide-react', 'socket.io-client', 'zustand', 'vite', '@vitejs/plugin-react']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function hasDist() {
  return existsSync(join(PKG, 'dist', 'index.mjs'))
}

export function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean)
  return candidates.find((c) => existsSync(c)) || null
}

function killTree(proc) {
  if (!proc || proc.exitCode !== null) return
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
    else proc.kill('SIGKILL')
  } catch { /* ya termino */ }
}

const portIsFree = (port) => new Promise((ok) => {
  const s = net.createServer()
  s.once('error', () => ok(false))
  s.listen(port, '127.0.0.1', () => s.close(() => ok(true)))
})

// ---------------------------------------------------------------------------------------------------------------------
// Proyecto consumidor
// ---------------------------------------------------------------------------------------------------------------------

function findDep(name) {
  for (const base of MONOREPO_NODE_MODULES) {
    const p = join(base, ...name.split('/'))
    if (existsSync(p)) return realpathSync(p)
  }
  return null
}

const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Consumer smoke</title>
    <script>
      // Backend falso minimo (el consumidor real tendria el suyo): solo lo que necesita el login.
      var json = function (status, body) { return Promise.resolve(new Response(JSON.stringify(body), { status: status, headers: { 'Content-Type': 'application/json' } })) }
      window.fetch = function (input) {
        var path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname
        if (path === '/api/v1/projects/verify') return json(200, { status: 'ready' })
        if (path === '/api/v1/setup/branding') return json(200, { logo_url: null, project_name: 'Consumer Smoke' })
        if (path === '/api/v1/auth/refresh') return json(401, { error: { code: 'AUTH_TOKEN_INVALID' } })
        return json(404, { error: { code: 'NOT_FOUND' } })
      }
      // CSS y JavaScript hostiles de la pagina, salvo con ?clean=1 (la pagina de control).
      if (location.search.indexOf('clean=1') < 0) {
        var st = document.createElement('style')
        st.id = 'hostile'
        st.textContent = 'button { display: none !important } html { font-size: 62.5% } div { border: 3px solid red !important }'
        document.head.appendChild(st)
        window.__hostileKeys = 0
        document.addEventListener('keydown', function (e) {
          window.__hostileKeys++
          if (!/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && (e.key === ' ' || e.key === '/')) e.preventDefault()
        })
      }
    </script>
  </head>
  <body>
    <h1>Consumer page</h1>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
`

const MAIN_JSX = `import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { SuportumChat } from 'suportum-chat'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <SuportumChat apiUrl="https://consumer.invalid" apiKey="consumer-test-key" locale="en" persist={false} />
  </StrictMode>,
)
`

/** Construye el consumidor. Devuelve `{ ok, dist, links, tmp }` o `{ ok: false, error }`. */
async function buildConsumer(tmp) {
  const packDir = join(tmp, 'pack')
  const app = join(tmp, 'consumer')
  mkdirSync(packDir, { recursive: true })
  mkdirSync(join(app, 'src'), { recursive: true })
  mkdirSync(join(app, 'node_modules'), { recursive: true })

  let pack = spawnSync(`pnpm pack --pack-destination "${packDir}"`, { cwd: PKG, encoding: 'utf8', shell: true })
  if (pack.status !== 0) pack = spawnSync(`npm pack --pack-destination "${packDir}"`, { cwd: PKG, encoding: 'utf8', shell: true })
  const tarball = readdirSync(packDir).find((f) => f.endsWith('.tgz'))
  if (pack.status !== 0 || !tarball) return { ok: false, error: `no se pudo empacar el paquete: ${(pack.stderr || pack.stdout || '').slice(0, 300)}` }

  const pkgDir = join(app, 'node_modules', 'suportum-chat')
  mkdirSync(pkgDir, { recursive: true })
  // Rutas relativas desde `pack/`: el tar de GNU (Git Bash) toma `C:` de una ruta absoluta de Windows como un host remoto.
  const untar = spawnSync('tar', ['-xzf', tarball, '-C', '../consumer/node_modules/suportum-chat', '--strip-components=1'], { cwd: packDir, encoding: 'utf8' })
  if (untar.status !== 0) return { ok: false, error: `no se pudo extraer el tarball: ${(untar.stderr || '').slice(0, 300)}` }
  // Lo publicado: solo dist y README (el campo "files"); ni src ni scripts ni tests.
  const published = readdirSync(pkgDir).sort()
  const links = []
  for (const dep of LINKED_DEPS) {
    const target = findDep(dep)
    if (!target) return { ok: false, error: `no se encontro la dependencia ${dep} en el node_modules del monorepo`, links }
    const link = join(app, 'node_modules', ...dep.split('/'))
    mkdirSync(dirname(link), { recursive: true })
    symlinkSync(target, link, 'junction')
    links.push(link)
  }
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'consumer-smoke', private: true, type: 'module' }, null, 2))
  writeFileSync(join(app, 'index.html'), INDEX_HTML)
  writeFileSync(join(app, 'src', 'main.jsx'), MAIN_JSX)

  const req = createRequire(join(app, 'package.json'))
  const { build } = await import(pathToFileURL(req.resolve('vite')).href)
  const reactPlugin = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default
  await build({ root: app, configFile: false, logLevel: 'warn', plugins: [reactPlugin()], build: { outDir: join(app, 'dist'), emptyOutDir: true, reportCompressedSize: false } })
  return { ok: true, dist: join(app, 'dist'), links, published, tarball }
}

// ---------------------------------------------------------------------------------------------------------------------
// Servidor, Chrome y CDP
// ---------------------------------------------------------------------------------------------------------------------

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }

function startServer(root) {
  const base = resolve(root)
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent((req.url || '/').split('?')[0])
    const file = join(base, normalize(pathname === '/' ? '/index.html' : pathname))
    if (!(file === base || file.startsWith(base + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end('not found'); return }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' })
    res.end(readFileSync(file))
  })
  return new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok({ server, port: server.address().port })) })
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
        if (m.error) fail(new Error(m.error.message)); else ok(m.result)
      } else if (m.method) for (const l of this.listeners) l(m)
    }
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id
    return new Promise((ok, fail) => { this.pending.set(id, { ok, fail }); this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })) })
  }
}

async function launchChrome(profileDir) {
  const exe = findChrome()
  if (!exe) return { ok: false, error: 'No se encontro Chrome/Chromium. Define CHROME_PATH.' }
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore', windowsHide: true })
  const portFile = join(profileDir, 'DevToolsActivePort')
  let info = null
  for (let i = 0; i < 120 && !info; i++) {
    if (proc.exitCode !== null) return { ok: false, error: `Chrome termino al arrancar (${proc.exitCode})` }
    if (existsSync(portFile)) { const [port, path] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/); if (port && path) info = { port: Number(port), path } }
    if (!info) await sleep(250)
  }
  if (!info) { killTree(proc); return { ok: false, error: 'Chrome no publico su puerto de depuracion' } }
  const ws = new WebSocket(`ws://127.0.0.1:${info.port}${info.path}`)
  const connected = await new Promise((ok) => { ws.onopen = () => ok(true); ws.onerror = () => ok(false) })
  if (!connected) { killTree(proc); return { ok: false, error: 'no se pudo conectar al DevTools' } }
  return { ok: true, proc, cdp: new Cdp(ws), debugPort: info.port }
}

const charKey = (c) => (c === ' ' ? { t: 'key', key: ' ', code: 'Space', vk: 32, text: ' ' } : c === '/' ? { t: 'key', key: '/', code: 'Slash', vk: 191, text: '/' } : { t: 'key', key: c, code: `Key${c.toUpperCase()}`, vk: c.toUpperCase().charCodeAt(0), text: c })

/** Abre `url`, abre el widget con un clic real, mide y (si `typing`) teclea en el campo de correo. Devuelve las medidas. */
async function probePage(cdp, url, typing) {
  const out = { errors: [], ok: false }
  const ctx = await cdp.send('Target.createBrowserContext')
  let targetId = null
  try {
    const t = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId: ctx.browserContextId })
    targetId = t.targetId
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (m, p) => cdp.send(m, p, sessionId)
    cdp.listeners.add((m) => {
      if (m.sessionId !== sessionId) return
      if (m.method === 'Runtime.exceptionThrown') out.errors.push(`excepcion: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`)
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') out.errors.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200)}`)
    })
    await send('Page.enable'); await send('Runtime.enable')
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await send('Page.navigate', { url })
    const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.exceptionDetails ? null : r.result.value }
    const waitFor = async (expr, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(expr)) return true; await sleep(100) } return false }
    const SH = `document.querySelector('suportum-chat-host').shadowRoot`

    out.hostFound = await waitFor(`Boolean(document.querySelector('suportum-chat-host'))`)
    out.shadowOpen = Boolean(await ev(`Boolean(${SH})`))
    out.cssInShadow = Boolean(await ev(`(() => { const s = ${SH}; const st = s && s.querySelector('style'); return Boolean(st && st.textContent.includes('.suportum-root')) })()`))
    out.cssInDocument = await ev(`(() => { let n = 0; for (const sheet of document.styleSheets) { try { for (const r of sheet.cssRules) if (r.cssText.includes('suportum')) n++ } catch {} } for (const el of document.head.querySelectorAll('style, link')) if ((el.textContent || '').includes('suportum')) n++; return n })()`)
    await waitFor(`Boolean(${SH}.querySelector('button.chat-btn'))`)
    const center = async (sel) => ev(`(() => { const e = ${SH}.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
    const launcher = await center('button.chat-btn')
    if (launcher) await runInputOps(send, [{ t: 'click', x: launcher.x, y: launcher.y }])
    out.loginShown = await waitFor(`Boolean(${SH}.querySelector('#login-email'))`)
    await sleep(1500)
    out.panel = await ev(`(() => { const s = ${SH}; for (const e of s.querySelectorAll('*')) { if (getComputedStyle(e).position === 'fixed') { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(',') } } return null })()`)
    out.buttonColor = await ev(`(() => { const b = ${SH}.querySelector('.widget-login-panel button[type="submit"]'); return b ? getComputedStyle(b).backgroundColor : null })()`)
    if (typing) {
      const field = await center('#login-email')
      if (field) await runInputOps(send, [{ t: 'click', x: field.x, y: field.y }])
      await sleep(200)
      await runInputOps(send, 'a b/c'.split('').map(charKey))
      await sleep(200)
      out.typed = await ev(`${SH}.querySelector('#login-email') ? ${SH}.querySelector('#login-email').value : null`)
      out.hostileKeyCalls = await ev('window.__hostileKeys || 0')
    }
    out.ok = true
  } catch (e) {
    out.errors.push(`excepcion del conductor: ${(e && e.message) || e}`)
  } finally {
    try { if (targetId) await cdp.send('Target.closeTarget', { targetId }) } catch { /* ya cerrado */ }
    try { await cdp.send('Target.disposeBrowserContext', { browserContextId: ctx.browserContextId }) } catch { /* idem */ }
  }
  return out
}

/** Comprobaciones puras sobre las medidas (se prueban sin navegador). Devuelve la lista de checks `{ id, ok, detail }`. */
export function evaluateConsumer(hostile, clean, published) {
  const checks = []
  const add = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), detail })
  add('package-contents', Array.isArray(published) && published.includes('dist') && !published.includes('src') && !published.includes('scripts') && !published.includes('tests'), `el tarball trae: ${(published || []).join(', ')}`)
  add('host-open-shadow', hostile.hostFound && hostile.shadowOpen, hostile.shadowOpen ? 'suportum-chat-host con shadow root abierto' : 'no hay host o su shadow root no es abierto')
  add('css-inside-shadow', hostile.cssInShadow && hostile.cssInDocument === 0 && clean.cssInDocument === 0, `CSS del widget en el shadow: ${hostile.cssInShadow}; reglas o estilos del widget en document: ${hostile.cssInDocument} (hostil) y ${clean.cssInDocument} (limpia)`)
  add('login-shown', hostile.loginShown && clean.loginShown, `login visible: ${hostile.loginShown} (hostil), ${clean.loginShown} (limpia)`)
  add('same-geometry', Boolean(hostile.panel) && hostile.panel === clean.panel, `panel ${hostile.panel} (hostil) contra ${clean.panel} (limpia)`)
  add('same-button-color', Boolean(hostile.buttonColor) && hostile.buttonColor === clean.buttonColor, `boton ${hostile.buttonColor} (hostil) contra ${clean.buttonColor} (limpia)`)
  add('typing', hostile.typed === 'a b/c' && clean.typed === 'a b/c', `teclear a, espacio, b, /, c da "${hostile.typed}" (hostil, el manejador del sitio vio ${hostile.hostileKeyCalls} teclas en document) y "${clean.typed}" (limpia)`)
  add('no-console-errors', hostile.errors.length === 0 && clean.errors.length === 0, [...hostile.errors, ...clean.errors].slice(0, 3).join(' | ') || 'sin errores de consola ni excepciones')
  return checks
}

export async function runConsumerSmoke() {
  const t0 = Date.now()
  const result = { ok: false, checks: [], error: null, seconds: 0, portsFree: null }
  const tmp = mkdtempSync(join(tmpdir(), 'suportum-consumer-'))
  let links = []
  let chrome = null
  let serverInfo = null
  try {
    const built = await buildConsumer(tmp)
    links = built.links || []
    if (!built.ok) { result.error = built.error; return result }
    serverInfo = await startServer(built.dist)
    const launched = await launchChrome(join(tmp, 'profile'))
    if (!launched.ok) { result.error = launched.error; return result }
    chrome = launched
    const base = `http://127.0.0.1:${serverInfo.port}/`
    const hostile = await probePage(chrome.cdp, base, true)
    const clean = await probePage(chrome.cdp, `${base}?clean=1`, true)
    result.checks = evaluateConsumer(hostile, clean, built.published)
    result.ok = result.checks.every((c) => c.ok)
  } catch (e) {
    result.error = `excepcion del consumidor: ${(e && e.message) || e}`
  } finally {
    if (chrome) { try { await chrome.cdp.send('Browser.close') } catch { /* cerrado */ } await sleep(300); killTree(chrome.proc) }
    if (serverInfo) await new Promise((r) => serverInfo.server.close(r))
    // Solo los enlaces (junctions): se quitan SIN seguir el destino. Si alguno no se pudo quitar, NO se borra la carpeta.
    let linksGone = true
    for (const l of links) {
      try { unlinkSync(l) } catch { try { rmdirSync(l) } catch { /* ver comprobacion siguiente */ } }
      if (existsSync(l)) linksGone = false
    }
    await sleep(300)
    if (linksGone) { try { rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) } catch { /* lo limpia el SO */ } }
    else result.error = (result.error || '') + ` | enlaces sin quitar, carpeta conservada: ${tmp}`
    const ports = [serverInfo && serverInfo.port, chrome && chrome.debugPort].filter(Boolean)
    const states = []
    for (const p of ports) states.push(await portIsFree(p))
    result.portsFree = states.every(Boolean)
    result.seconds = Math.round((Date.now() - t0) / 100) / 10
  }
  return result
}

async function main() {
  if (!hasDist()) { console.error('dist/ no existe: ejecuta `pnpm build` antes (o `pnpm test:full`).'); process.exit(1) }
  const r = await runConsumerSmoke()
  if (r.error) console.error(`ERROR: ${r.error}`)
  for (const c of r.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id}: ${c.detail}`)
  console.log(`Puertos ${r.portsFree ? 'libres' : 'OCUPADOS'}. ${r.seconds} s. ${r.ok && r.portsFree ? 'CONSUMIDOR OK' : 'CONSUMIDOR FALLA'}`)
  process.exit(r.ok && r.portsFree ? 0 : 1)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) void main()
