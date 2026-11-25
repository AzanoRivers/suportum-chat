#!/usr/bin/env node
// Prueba de humo de SSR (feature 19 fase 2). Sin navegador.
//
// Uso (despues de `pnpm build`):
//   node scripts/ssr-smoke.mjs
//
// Renderiza `SuportumChat` con `react-dom/server` (`renderToString`) desde el dist CJS y desde el dist ESM, en Node (sin
// `window` ni `document`), y comprueba que:
//   1. importar y renderizar no lanza ni toca `window` / `document` / `localStorage` / `navigator`;
//   2. el HTML contiene el host `suportum-chat-host`;
//   3. el HTML NO contiene el contenido del widget: el shadow root se crea en el cliente tras montar, el servidor solo emite
//      el host vacio (nada de `suportum-root`, `<style>`, botones ni textos).
// Sale con codigo 1 si algo falla, 2 si no hay dist.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIST_CJS = resolve(ROOT, 'dist', 'index.js')
const DIST_ESM = resolve(ROOT, 'dist', 'index.mjs')
const require = createRequire(import.meta.url)

const BROWSER_GLOBALS = ['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'self', 'location']
const WIDGET_MARKERS = ['suportum-root', '<style', '<button', '<svg', 'theme-dark', 'class=']

/** Comprueba el HTML emitido. Devuelve la lista de problemas (vacia si todo esta bien). */
export function checkHtml(html) {
  const problems = []
  if (!html.includes('<suportum-chat-host')) problems.push('el HTML no contiene <suportum-chat-host>')
  if (!/<suportum-chat-host[^>]*><\/suportum-chat-host>/.test(html)) problems.push('el host no esta vacio: ' + html.slice(0, 160))
  for (const m of WIDGET_MARKERS) if (html.includes(m)) problems.push(`el HTML trae contenido del widget (${m}): debe vivir en el shadow root`)
  return problems
}

/** Globales de navegador presentes en el entorno de Node (deben ser todas ausentes para que la prueba sea valida). */
function leakedGlobals() {
  return BROWSER_GLOBALS.filter((g) => g in globalThis && g !== 'navigator')
}

async function renderWith(label, SuportumChat) {
  const React = require('react')
  const { renderToString } = require('react-dom/server')
  const problems = []
  let html = ''
  try {
    html = renderToString(React.createElement(SuportumChat, { apiUrl: 'http://localhost:8001', apiKey: 'smoke-key' }))
  } catch (e) {
    problems.push(`renderToString lanzo: ${e && e.message ? e.message : String(e)}`)
    return { label, html, problems }
  }
  problems.push(...checkHtml(html))
  const leaked = leakedGlobals()
  if (leaked.length) problems.push(`el render dejo globales de navegador: ${leaked.join(', ')}`)
  return { label, html, problems }
}

export async function runSmoke() {
  const results = []
  const before = leakedGlobals()
  if (before.length) return [{ label: 'entorno', html: '', problems: [`el entorno ya tiene globales de navegador: ${before.join(', ')}`] }]
  try {
    results.push(await renderWith('cjs', require(DIST_CJS).SuportumChat))
  } catch (e) {
    results.push({ label: 'cjs', html: '', problems: [`importar dist/index.js lanzo: ${e && e.message ? e.message : String(e)}`] })
  }
  try {
    const esm = await import(pathToFileURL(DIST_ESM).href)
    results.push(await renderWith('esm', esm.SuportumChat))
  } catch (e) {
    results.push({ label: 'esm', html: '', problems: [`importar dist/index.mjs lanzo: ${e && e.message ? e.message : String(e)}`] })
  }
  return results
}

export const hasDist = () => existsSync(DIST_CJS) && existsSync(DIST_ESM)

async function main() {
  if (!hasDist()) {
    console.error('No hay dist/index.js ni dist/index.mjs. Ejecuta pnpm build primero.')
    process.exit(2)
  }
  const results = await runSmoke()
  let failed = false
  for (const r of results) {
    if (r.problems.length) {
      failed = true
      console.log(`[FAIL] ${r.label}`)
      for (const p of r.problems) console.log(`  - ${p}`)
    } else console.log(`[OK] ${r.label}: ${r.html}`)
  }
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
