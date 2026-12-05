// Compilacion del CSS del widget (feature 19 fase 2): la cadena del paquete, el plugin esbuild de tsup y el plugin de Vite de la
// demo deben producir EXACTAMENTE el mismo CSS (lo que se ve en desarrollo es lo que se publica).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join, sep } from 'node:path'
import { test } from 'node:test'
import { CSS_MARKER, auditCss, extractCss } from '../scripts/audit-css.mjs'
import suportumWidgetCss, { isInPackageSrc } from '../scripts/vite-plugin-widget-css.mjs'
import { PKG_ROOT } from './helpers/css.mts'

const require = createRequire(import.meta.url)
const { compileWidgetCss } = require('../scripts/compile-widget-css.cjs')
const { widgetCssPlugin, toModule } = require('../scripts/esbuild-plugin-widget-css.cjs')
const esbuild = require('esbuild')

const ENTRY = join(PKG_ROOT, 'src', 'styles', 'tailwind.css')
const LIB_FILE = join(PKG_ROOT, 'src', 'lib', 'widgetCss.ts')
const DEMO_APP = join(PKG_ROOT, '..', '..', 'apps', 'demo', 'src', 'App.tsx')
const VIRTUAL_PREFIX = '\0suportum-widget-css:'

type Compiled = { ok: true; css: string; dependencies: string[] } | { ok: false; error: string }
const compiled: Promise<Compiled> = compileWidgetCss(ENTRY)

test('compileWidgetCss devuelve el CSS con marca, sin @property, sin rem y con :host', async () => {
  const r = await compiled
  assert.ok(r.ok, r.ok ? '' : r.error)
  if (!r.ok) return
  assert.ok(r.css.startsWith(CSS_MARKER))
  assert.equal(r.css.includes('@property'), false)
  assert.equal(/\d(?:\.\d+)?rem\b/.test(r.css), false)
  assert.ok(r.css.includes(':host{all:initial'))
  assert.ok(r.dependencies.length > 0)
})

test('el CSS compilado pasa la auditoria sin errores', async () => {
  const r = await compiled
  if (!r.ok) return assert.fail(r.error)
  const errors = auditCss(r.css.slice(CSS_MARKER.length)).findings.filter((f: { severity: string }) => f.severity === 'ERROR')
  assert.deepEqual(errors, [])
})

test('compileWidgetCss no lanza ante una entrada inexistente: devuelve ok false', async () => {
  const r = await compileWidgetCss(join(PKG_ROOT, 'src', 'styles', 'no-existe.css'))
  assert.equal(r.ok, false)
})

test('el plugin esbuild produce un modulo que exporta el mismo CSS (tsup)', async () => {
  const r = await compiled
  if (!r.ok) return assert.fail(r.error)
  const out = await esbuild.build({
    stdin: { contents: "import css from './tailwind.css?inline'; globalThis.__css = css", resolveDir: join(PKG_ROOT, 'src', 'styles') },
    bundle: true,
    write: false,
    format: 'esm',
    plugins: [widgetCssPlugin()],
  })
  const bundled = extractCss(out.outputFiles[0].text)
  assert.equal(bundled, r.css.slice(CSS_MARKER.length))
})

test('el plugin de Vite (dev de la demo) produce el mismo modulo que el de esbuild (build)', async () => {
  const r = await compiled
  if (!r.ok) return assert.fail(r.error)
  const plugin = suportumWidgetCss()
  const id = plugin.resolveId('../styles/tailwind.css?inline', LIB_FILE)
  assert.ok(typeof id === 'string' && id.startsWith(VIRTUAL_PREFIX))
  const watched: string[] = []
  const code = await plugin.load.call({ error: (m: string) => assert.fail(m), addWatchFile: (f: string) => watched.push(f) }, id)
  assert.equal(code, toModule(r.css))
  assert.ok(watched.length > 0)
})

test('el plugin de Vite ignora lo que no es el CSS del paquete', () => {
  const plugin = suportumWidgetCss()
  assert.equal(plugin.resolveId('./otra.css?inline', DEMO_APP), null)
  assert.equal(plugin.resolveId('./x.css', LIB_FILE), null)
})

test('el hotUpdate del plugin de Vite invalida el modulo virtual al editar un archivo del paquete', async () => {
  const plugin = suportumWidgetCss()
  const id = plugin.resolveId('../styles/tailwind.css?inline', LIB_FILE)
  await plugin.load.call({ error: () => {}, addWatchFile: () => {} }, id)
  const virtual = { id }
  const invalidated: unknown[] = []
  const graph = { getModuleById: (i: string) => (i === id ? virtual : undefined), invalidateModule: (m: unknown) => invalidated.push(m) }
  const ctx = { environment: { name: 'client', moduleGraph: graph } }
  const own = { id: 'otro' }
  const edited = plugin.hotUpdate.call(ctx, { file: join(PKG_ROOT, 'src', 'styles', 'organisms', 'chat-panel.css'), modules: [own], timestamp: 1 })
  assert.deepEqual(edited, [own, virtual])
  assert.deepEqual(invalidated, [virtual])
  // Vite entrega `file` con barras `/` incluso en Windows (la ruta nativa de arriba no reproduce lo que pasa en el servidor real).
  const viaVite = plugin.hotUpdate.call(ctx, { file: join(PKG_ROOT, 'src', 'lib', 'x.ts').replace(/\\/g, '/'), modules: [], timestamp: 2 })
  assert.deepEqual(viaVite, [virtual])
  assert.ok(id !== null && !id.includes('\\'), 'el id virtual usa solo barras /')
  assert.equal(plugin.hotUpdate.call(ctx, { file: DEMO_APP, modules: [], timestamp: 1 }), undefined)
  const ssr = { environment: { name: 'ssr', moduleGraph: graph } }
  assert.equal(plugin.hotUpdate.call(ssr, { file: join(PKG_ROOT, 'src', 'x.css'), modules: [], timestamp: 1 }), undefined)
})

test('el CSS no depende de NODE_ENV (vite build lo fija en production y no debe cambiar el resultado)', async () => {
  const r = await compiled
  if (!r.ok) return assert.fail(r.error)
  const script = "const { compileWidgetCss } = require('./scripts/compile-widget-css.cjs');compileWidgetCss(process.argv[1]).then((r) => process.stdout.write(r.ok ? r.css : 'ERROR'))"
  const out = execFileSync(process.execPath, ['-e', script, ENTRY], { cwd: PKG_ROOT, env: { ...process.env, NODE_ENV: 'production' }, maxBuffer: 64 * 1024 * 1024 })
  assert.equal(out.toString('utf8'), r.css)
})

test('isInPackageSrc: dentro de src/ del paquete, fuera no, y en Windows la letra de unidad no distingue mayusculas', () => {
  const inside = join(PKG_ROOT, 'src', 'lib', 'widgetCss.ts').split(sep).join('/')
  assert.equal(isInPackageSrc(inside), true)
  assert.equal(isInPackageSrc(join(PKG_ROOT, 'scripts', 'x.mjs').split(sep).join('/')), false)
  if (process.platform === 'win32') {
    const flipped = inside.charAt(0) === inside.charAt(0).toUpperCase() ? inside.charAt(0).toLowerCase() + inside.slice(1) : inside.charAt(0).toUpperCase() + inside.slice(1)
    assert.notEqual(flipped, inside)
    assert.equal(isInPackageSrc(flipped), true)
  }
})
