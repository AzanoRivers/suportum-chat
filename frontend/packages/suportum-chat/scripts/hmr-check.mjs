#!/usr/bin/env node
// Verificacion de DESARROLLO del HMR de la demo (feature 19, nota de HMR). NO es parte de la puerta de publicacion.
//
//   pnpm hmr:check        (o `node scripts/hmr-check.mjs`; `--verbose` imprime los mensajes de consola del navegador)
//
// Levanta un Vite PROPIO desde `apps/demo` (puerto alto libre, API apuntando a una direccion muerta: la pantalla de error de
// conexion o de configuracion basta para ver estilos), abre la demo en un Chrome headless propio (perfil temporal, CDP) y, SIN
// recargar la pagina, edita un archivo del paquete y mira el `<style>` del shadow root:
//   1. un `.css` con una regla marcador   -> el `<style>` debe cambiar y la pagina NO debe recargarse;
//   2. un `.tsx` con una clase Tailwind nueva (`bg-[#123456]`) -> el `<style>` debe traer la utilidad nueva;
//   3. un `.ts` de `lib` con otra clase nueva -> idem;
//   4. tras `Page.reload`, el `<style>` sigue conteniendo el cambio del paso 3 (el servidor no sirve un modulo viejo).
// Cada archivo editado se restaura a su contenido exacto (se compara y se informa). Al terminar cierra Chrome y Vite, comprueba que
// los puertos quedan libres y borra el perfil temporal. Nunca toca el servidor de desarrollo del usuario (5173).
// Sin `throw` propio: el unico try/catch esta en `main`.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { findChrome } from './consumer-smoke.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(HERE, '..')
const DEMO = resolve(PKG, '..', '..', 'apps', 'demo')
const SRC = join(PKG, 'src')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const VERBOSE = process.argv.includes('--verbose')

const FILES = {
  css: join(SRC, 'styles', 'animations.css'),
  tsx: join(SRC, 'atoms', 'Spinner.tsx'),
  ts: join(SRC, 'lib', 'dayLabel.ts'),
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

async function freePort(from) {
  for (let p = from; p < from + 200; p++) if (await portIsFree(p)) return p
  return 0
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
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore', windowsHide: true })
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

async function startVite(port) {
  const bin = join(DEMO, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!existsSync(bin)) return { ok: false, error: `no se encontro vite en ${bin}` }
  const proc = spawn(process.execPath, [bin, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
    cwd: DEMO,
    env: { ...process.env, VITE_API_URL: 'http://127.0.0.1:9', VITE_API_KEY: '' },
    stdio: 'ignore',
    windowsHide: true,
  })
  for (let i = 0; i < 120; i++) {
    if (proc.exitCode !== null) return { ok: false, error: `Vite termino al arrancar (${proc.exitCode})` }
    try { const r = await fetch(`http://127.0.0.1:${port}/`); if (r.ok) return { ok: true, proc } } catch { /* aun no */ }
    await sleep(250)
  }
  killTree(proc)
  return { ok: false, error: 'Vite no respondio a tiempo' }
}

export async function runHmrCheck() {
  const result = { ok: false, checks: [], error: '', portsFree: false }
  const check = (id, ok, detail) => result.checks.push({ id, ok, detail })
  const originals = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, readFileSync(f, 'utf8')]))
  const tmp = mkdtempSync(join(tmpdir(), 'suportum-hmr-'))
  let vite = null
  let chrome = null
  let targetId = null
  const vitePort = await freePort(5391)
  try {
    const started = await startVite(vitePort)
    if (!started.ok) { result.error = started.error; return result }
    vite = started.proc
    const launched = await launchChrome(join(tmp, 'profile'))
    if (!launched.ok) { result.error = launched.error; return result }
    chrome = launched
    const { cdp } = chrome
    const t = await cdp.send('Target.createTarget', { url: 'about:blank' })
    targetId = t.targetId
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (m, p) => cdp.send(m, p, sessionId)
    const logs = []
    cdp.listeners.add((m) => {
      if (m.sessionId !== sessionId) return
      if (m.method === 'Runtime.consoleAPICalled') {
        const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
        logs.push(text)
        if (VERBOSE) console.log(`  [console] ${text}`)
      }
    })
    await send('Runtime.enable')
    await send('Page.enable')
    const evalIn = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      return r.result ? r.result.value : undefined
    }
    const readStyle = () => evalIn(`(() => { const h = document.querySelector('suportum-chat-host'); const s = h && h.shadowRoot && h.shadowRoot.querySelector('style'); return s ? s.textContent : null })()`)
    await send('Page.navigate', { url: `http://127.0.0.1:${vitePort}/` })
    let base = null
    for (let i = 0; i < 80 && !base; i++) { await sleep(250); base = await readStyle() }
    check('boot', !!base, base ? `style del shadow: ${base.length} bytes` : 'el shadow root no tiene <style>')
    if (!base) return result
    await evalIn('window.__hmrMark = 12345')

    /** Edita `file` (contenido original + `suffix`), espera a que `needle` aparezca en el <style>, informa y restaura. */
    const scenario = async (id, key, suffix, needle) => {
      logs.length = 0
      writeFileSync(FILES[key], originals[key] + suffix)
      let seen = false
      let ms = 0
      const t0 = Date.now()
      while (Date.now() - t0 < 10000 && !seen) { await sleep(150); const s = await readStyle().catch(() => null); seen = !!s && s.includes(needle) }
      ms = Date.now() - t0
      const reloaded = (await evalIn('window.__hmrMark').catch(() => undefined)) !== 12345
      check(id, seen, `${seen ? 'el <style> se actualizo' : 'el <style> NO cambio'} en ${ms} ms, ${reloaded ? 'con recarga de pagina' : 'sin recarga de pagina'}`)
      return { seen, reloaded }
    }
    const restore = async (key) => { writeFileSync(FILES[key], originals[key]); await sleep(600) }

    const cssNeedle = 'hmr-probe-9f3'
    const r1 = await scenario('css-hot', 'css', `\n.suportum-root .${cssNeedle} { color: red }\n`, cssNeedle)
    check('css-no-reload', r1.seen && !r1.reloaded, r1.reloaded ? 'la pagina se recargo' : 'sin recarga')
    await restore('css')
    const gone = await readStyle()
    check('css-restored-live', !!gone && !gone.includes(cssNeedle), 'al restaurar el archivo el marcador desaparece del <style>')
    if (await evalIn('window.__hmrMark') !== 12345) { await send('Page.navigate', { url: `http://127.0.0.1:${vitePort}/` }); await sleep(1500); await evalIn('window.__hmrMark = 12345') }

    await scenario('tsx-tailwind', 'tsx', `\n// bg-[#123456]\n`, '#123456')
    await restore('tsx')
    await scenario('ts-tailwind', 'ts', `\n// bg-[#654321]\n`, '#654321')
    // Sin restaurar todavia: el reload debe traer el cambio ya compilado.
    await send('Page.reload')
    let afterReload = null
    for (let i = 0; i < 80 && !(afterReload && afterReload.includes('#654321')); i++) { await sleep(250); afterReload = await readStyle().catch(() => null) }
    check('after-reload', !!afterReload && afterReload.includes('#654321'), afterReload && afterReload.includes('#654321') ? 'tras Page.reload el <style> trae el cambio' : 'tras Page.reload el <style> es VIEJO')
    await restore('ts')
    result.ok = result.checks.every((c) => c.ok)
  } catch (e) {
    result.error = String((e && e.message) || e)
  } finally {
    for (const [k, f] of Object.entries(FILES)) {
      try { writeFileSync(f, originals[k]) } catch { /* se informa abajo */ }
      const same = readFileSync(f, 'utf8') === originals[k]
      check(`restore-${k}`, same, same ? 'archivo restaurado byte a byte' : 'NO se pudo restaurar')
      if (!same) result.ok = false
    }
    if (chrome) {
      try { if (targetId) await chrome.cdp.send('Target.closeTarget', { targetId }) } catch { /* ya cerrado */ }
      try { await chrome.cdp.send('Browser.close') } catch { /* cerrado */ }
      await sleep(300)
      killTree(chrome.proc)
    }
    killTree(vite)
    await sleep(500)
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) } catch { /* lo limpia el SO */ }
    const states = []
    for (const p of [vitePort, chrome && chrome.debugPort].filter(Boolean)) states.push(await portIsFree(p))
    result.portsFree = states.every(Boolean)
  }
  return result
}

async function main() {
  const r = await runHmrCheck()
  if (r.error) console.error(`ERROR: ${r.error}`)
  for (const c of r.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id}: ${c.detail}`)
  const ok = r.ok && r.portsFree && !r.error
  console.log(`Puertos ${r.portsFree ? 'libres' : 'OCUPADOS'}. ${ok ? 'HMR OK' : 'HMR FALLA'}`)
  process.exit(ok ? 0 : 1)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) void main()
