// Compilador unico del CSS del widget (feature 19 fase 2).
//
// El CSS vive DENTRO del shadow root: nada se inyecta en `document.head`. Para eso el modulo del widget importa el CSS como
// string (`import css from '../styles/tailwind.css?inline'`) y `atoms/ShadowHost.tsx` lo renderiza como `<style>`.
//
// Dos entornos deben producir EXACTAMENTE el mismo CSS, asi que ambos llaman a esta funcion:
//   (a) build del paquete: plugin esbuild de `tsup.config.ts`;
//   (b) dev de la demo: plugin de Vite `scripts/vite-plugin-widget-css.mjs` (Vite no procesaria `?inline` con la cadena del
//       paquete: la demo ni siquiera tiene prefijado ni rem-to-px).
// Cadena: la de `postcss.config.cjs` (tailwind -> rem a px -> prefijado -> --tw-* incondicionales) y un minificado final con
// esbuild (mismo resultado en dev y en build, asi lo que se ve en desarrollo es lo que se publica).
//
// Sin `throw`: devuelve `{ ok: true, css, dependencies }` o `{ ok: false, error }`.
'use strict'

const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')

/** Marca (comentario legal que sobrevive al minificado) que usan `audit-css.mjs` y `ssr-smoke.mjs` para ubicar el CSS en el bundle. */
const CSS_MARKER = '/*! suportum-widget-css */'

/** Resuelve un modulo opcional sin lanzar (esbuild y postcss son devDependencies). */
function load(name) {
  try {
    return { ok: true, mod: require(name) }
  } catch (e) {
    return { ok: false, error: `No se pudo cargar ${name}: ${e && e.message ? e.message : String(e)}` }
  }
}

/** Deduplica las dependencias que Tailwind reporta (archivos y directorios con glob de `@source`). */
function collectDependencies(messages) {
  const files = new Set()
  const dirs = []
  for (const m of messages) {
    if (m.type === 'dependency' && typeof m.file === 'string') files.add(m.file)
    else if (m.type === 'dir-dependency' && typeof m.dir === 'string') dirs.push({ dir: m.dir, glob: m.glob })
  }
  return { files: [...files], dirs }
}

/**
 * Compila el CSS de entrada con la cadena postcss del paquete.
 * @param {string} file ruta absoluta de `src/styles/tailwind.css`
 * @param {{ minify?: boolean }} [opts]
 * @returns {Promise<{ ok: true, css: string, dependencies: string[], dirDependencies: {dir: string, glob?: string}[] } | { ok: false, error: string }>}
 */
async function compileWidgetCss(file, opts = {}) {
  const minify = opts.minify !== false
  const pc = load('postcss')
  if (!pc.ok) return pc
  const es = minify ? load('esbuild') : { ok: true, mod: null }
  if (!es.ok) return es
  try {
    const abs = resolve(file)
    const config = require('../postcss.config.cjs')
    const source = readFileSync(abs, 'utf8')
    const result = await pc.mod(config.plugins).process(source, { from: abs, to: abs, map: false })
    let css = result.css
    if (minify) {
      const out = await es.mod.transform(css, { loader: 'css', minify: true, legalComments: 'inline' })
      css = out.code.trim()
    }
    const deps = collectDependencies(result.messages)
    return { ok: true, css: CSS_MARKER + css, dependencies: deps.files, dirDependencies: deps.dirs }
  } catch (e) {
    return { ok: false, error: `CSS del widget: ${e && e.message ? e.message : String(e)}` }
  }
}

module.exports = { compileWidgetCss, CSS_MARKER }
