// Prueba de equivalencia de temas (f35).
//
// Garantiza que un refactor de tokens de tema (sustituir un literal de color por `var(--token)`, mover los tokens a un archivo por
// tema, borrar overrides `.theme-X .clase { color: ... }`) no cambia NI UN VALOR del widget en un tema dado. Compara el CSS que
// se compila hoy por la cadena real de build (`scripts/compile-widget-css.cjs`) contra una linea base compilada ANTES del cambio.
//
// Uso:
//   node scripts/theme-equivalence.mjs --snapshot <archivo.css>     compila el CSS actual (sin minificar) y lo guarda como linea base
//   node scripts/theme-equivalence.mjs --baseline <archivo.css>     compara el CSS actual contra esa linea base
//   Opciones: --theme crew-dragon | light-clean | all (defecto: all), --verbose, --allow-additions (una feature posterior agrego reglas:
//   las entradas que la linea base no tenia no cuentan como diferencia; lo que ya existia sigue debiendo ser identico)
//
// Como compara (por cada tema):
//   1. Calcula los tokens del tema: custom properties de `.suportum-root` y del selector del tema, modelando la herencia (un var()
//      se resuelve en el elemento donde se declara) y las expande por completo.
//   2. Aplana cada regla a entradas (contexto @media/@supports | selector | propiedad) con el valor normalizado: minusculas,
//      espacios, ceros de los decimales, hex corto a largo, y cada `var(--token)` sustituido por su valor calculado.
//   3. Para un tema, los overrides `.theme-<id> X { ... }` se pliegan sobre `X` (ganan a la regla base). Los de otro tema se
//      ignoran. El selector heredado `.theme-dark-dragon` equivale a `.theme-crew-dragon`.
//   4. Compara las dos listas de entradas. Cero diferencias admite que las declaraciones de custom properties de tokens (bloques
//      `.suportum-root` y del tema) cambien de sitio o se agreguen; los tokens existentes si deben conservar su valor calculado.
//
// Sin `throw`: devuelve un codigo de salida (0 equivalente, 1 diferencias, 2 uso o lectura incorrectos).
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))
const postcss = require('postcss')
const { compileWidgetCss } = require('./compile-widget-css.cjs')

const ROOT = '.suportum-root'
const THEMES = ['crew-dragon', 'light-clean']
/** id heredado -> id actual */
const ALIASES = { 'dark-dragon': 'crew-dragon' }

// ── Normalizacion ───────────────────────────────────────────────────

function canonicalThemeClass(selector) {
  let out = selector
  for (const [oldId, id] of Object.entries(ALIASES)) out = out.split(`.theme-${oldId}`).join(`.theme-${id}`)
  return out
}

function normSelector(selector) {
  return canonicalThemeClass(selector.replace(/\s+/g, ' ').trim())
}

/** `#rgb`, `#rrggbb`, `#rgba` y `#rrggbbaa` a `rgb()` / `rgba()`: el mismo color escrito de otra forma compara igual. */
function hexToRgbFunction(match, hex) {
  let h = hex
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('')
  if (h.length !== 6 && h.length !== 8) return match
  const n = (i) => parseInt(h.slice(i, i + 2), 16)
  if (h.length === 6) return `rgb(${n(0)},${n(2)},${n(4)})`
  const alpha = Math.round((n(6) / 255) * 1000) / 1000
  return alpha === 1 ? `rgb(${n(0)},${n(2)},${n(4)})` : `rgba(${n(0)},${n(2)},${n(4)},${alpha})`
}

/** Normaliza un valor de declaracion para comparar. */
export function normValue(value) {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/\s*,\s*/g, ',')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*\/\s*/g, '/')
    .replace(/#([0-9a-f]{3,8})\b/g, hexToRgbFunction)
    .replace(/rgba\((\d+),(\d+),(\d+),1\)/g, 'rgb($1,$2,$3)')
    .replace(/(\d*\.\d+)/g, (m) => String(parseFloat(m)))
    .replace(/\s*!\s*important/g, '!important')
}

// ── var() ───────────────────────────────────────────────────────────

/** Reemplaza cada `var(--x[, fb])` con `fn(name, fallback)` (null deja el var() intacto). Maneja parentesis anidados. */
export function replaceVars(value, fn) {
  let out = ''
  let i = 0
  while (i < value.length) {
    const start = value.indexOf('var(', i)
    if (start === -1) { out += value.slice(i); break }
    // Debe ser el inicio de una palabra (no `somevar(`)
    if (start > 0 && /[\w-]/.test(value[start - 1])) { out += value.slice(i, start + 4); i = start + 4; continue }
    out += value.slice(i, start)
    let depth = 0
    let end = -1
    for (let j = start + 3; j < value.length; j++) {
      if (value[j] === '(') depth++
      else if (value[j] === ')') { depth--; if (depth === 0) { end = j; break } }
    }
    if (end === -1) { out += value.slice(start); break }
    const inner = value.slice(start + 4, end)
    let comma = -1
    let d = 0
    for (let j = 0; j < inner.length; j++) {
      if (inner[j] === '(') d++
      else if (inner[j] === ')') d--
      else if (inner[j] === ',' && d === 0) { comma = j; break }
    }
    const name = (comma === -1 ? inner : inner.slice(0, comma)).trim()
    const fallback = comma === -1 ? null : inner.slice(comma + 1).trim()
    const rep = fn(name, fallback)
    // Sin sustitucion: el var() queda, pero su respaldo puede llevar otros var() (var(--tw-shadow-color, rgba(var(--rgb-base), 0.7))).
    out += rep === null ? (fallback === null ? value.slice(start, end + 1) : `var(${name}, ${replaceVars(fallback, fn)})`) : rep
    i = end + 1
  }
  return out
}

/** Calcula los tokens de un elemento: `declared` (raw) sobre `inherited` (ya resueltos). */
function computeScope(declared, inherited) {
  const memo = new Map()
  const visiting = new Set()
  const get = (name) => {
    if (memo.has(name)) return memo.get(name)
    if (!declared.has(name)) return inherited.has(name) ? inherited.get(name) : null
    if (visiting.has(name)) return null
    visiting.add(name)
    const raw = declared.get(name)
    const value = replaceVars(raw, (n, fb) => {
      const v = get(n)
      if (v !== null && v !== 'initial') return v
      return fb !== null ? fb : null
    })
    visiting.delete(name)
    memo.set(name, value)
    return value
  }
  const out = new Map(inherited)
  for (const name of declared.keys()) {
    const v = get(name)
    if (v !== null) out.set(name, v)
  }
  return out
}

// ── Parseo ──────────────────────────────────────────────────────────

function atContext(rule) {
  const parts = []
  for (let n = rule.parent; n && n.type !== 'root'; n = n.parent) {
    if (n.type === 'atrule') parts.unshift(`@${n.name} ${n.params.replace(/\s+/g, ' ').trim()}`)
  }
  return parts.join(' > ')
}

function themeOfSelector(selector) {
  const m = canonicalThemeClass(selector).match(/\.theme-([a-z0-9-]+)/)
  return m ? m[1] : null
}

/**
 * Lee un CSS: tokens crudos por ambito, propiedades propias del div del tema y entradas aplanadas.
 * @returns {{ rules: number, rootTokens: Map, themeTokens: Record<string, Map>, themeProps: Record<string, Map>, base: any[], overrides: Record<string, any[]> }}
 */
export function parseCss(css) {
  const root = postcss.parse(css)
  const rootTokens = new Map()
  const themeTokens = {}
  const themeProps = {}
  const base = []
  const overrides = {}
  let rules = 0
  root.walkRules((rule) => {
    rules++
    const ctx = atContext(rule)
    const selectors = rule.selectors.map(normSelector)
    rule.each((node) => {
      if (node.type !== 'decl') return
      const prop = node.prop.toLowerCase()
      const value = node.value + (node.important ? ' !important' : '')
      for (const selector of selectors) {
        const theme = themeOfSelector(selector)
        const isRoot = selector === ROOT && ctx === ''
        // El div del tema: sus propiedades propias cuentan sin importar la capa (@layer) en que esten.
        const isThemeRoot = theme !== null && selector === `${ROOT} .theme-${theme}`
        if (prop.startsWith('--') && (isRoot || isThemeRoot)) {
          if (isRoot) rootTokens.set(prop, value)
          else (themeTokens[theme] ??= new Map()).set(prop, value)
          continue
        }
        if (isThemeRoot) {
          (themeProps[theme] ??= new Map()).set(prop, value)
          continue
        }
        const entry = { ctx, prop, value }
        if (theme === null) {
          base.push({ ...entry, selector })
        } else {
          const folded = selector.replace(new RegExp(`\\.theme-${theme}(?![\\w-])`), '').replace(/\s+/g, ' ').trim()
          ;(overrides[theme] ??= []).push({ ...entry, selector: folded })
        }
      }
    })
  })
  return { rules, rootTokens, themeTokens, themeProps, base, overrides }
}

/** Tokens calculados de un tema (modelando la herencia raiz -> div del tema). */
export function computedTokens(parsed, theme) {
  const rootComputed = computeScope(parsed.rootTokens, new Map())
  return computeScope(parsed.themeTokens[theme] ?? new Map(), rootComputed)
}

function substitute(value, tokens) {
  const out = replaceVars(value, (name) => {
    const v = tokens.get(name)
    return v !== undefined && v !== 'initial' ? v : null
  })
  return normValue(out)
}

/** Lista efectiva de un tema: entradas base (en orden) y mapa efectivo (overrides plegados). */
function effective(parsed, theme) {
  const tokens = computedTokens(parsed, theme)
  // Utilidades arbitrarias de Tailwind (`shadow-[0_8px_32px_rgba(var(--rgb-base),0.7)]`): el nombre de la clase lleva el valor. Se
  // desescapa y se sustituye igual que un valor, para que la clase con el token equivalga a la clase con el literal.
  const selectorKey = (selector) =>
    selector.includes('\\[') ? substitute(selector.replace(/\\(.)/g, '$1'), tokens) : selector
  const key = (e) => `${e.ctx} | ${selectorKey(e.selector)} | ${e.prop}`
  const sequence = parsed.base.map((e) => ({ key: key(e), value: substitute(e.value, tokens) }))
  const map = new Map()
  for (const e of sequence) map.set(e.key, e.value)
  for (const e of parsed.overrides[theme] ?? []) map.set(key(e), substitute(e.value, tokens))
  const props = new Map()
  for (const [p, v] of parsed.themeProps[theme] ?? []) props.set(p, substitute(v, tokens))
  return { tokens, sequence, map, props }
}

// ── Comparacion ─────────────────────────────────────────────────────

function compareTheme(before, after, theme, verbose, allowAdditions = false) {
  const b = effective(before, theme)
  const a = effective(after, theme)
  const diffs = []
  // 1. Entradas efectivas
  const keys = new Set([...b.map.keys(), ...a.map.keys()])
  let additions = 0
  for (const k of keys) {
    const bv = b.map.get(k)
    const av = a.map.get(k)
    if (bv === av) continue
    // Con --allow-additions, una entrada que la linea base no tenia (regla nueva de una feature posterior) no es una diferencia.
    if (allowAdditions && bv === undefined) { additions++; continue }
    diffs.push({ kind: 'entry', key: k, before: bv ?? '(ausente)', after: av ?? '(ausente)' })
  }
  // 2. Orden de las entradas base
  const seqB = b.sequence.map((e) => e.key)
  // Las entradas nuevas permitidas se quitan de la lista: lo que ya existia conserva su orden relativo.
  const knownB = new Set(seqB)
  const seqA = a.sequence.map((e) => e.key).filter((k) => !allowAdditions || knownB.has(k))
  let orderDiffs = 0
  if (seqB.length === seqA.length) {
    for (let i = 0; i < seqB.length; i++) if (seqB[i] !== seqA[i]) { orderDiffs++; if (orderDiffs <= 5) diffs.push({ kind: 'order', key: `#${i}`, before: seqB[i], after: seqA[i] }) }
  } else {
    diffs.push({ kind: 'order', key: 'longitud', before: String(seqB.length), after: String(seqA.length) })
  }
  // 3. Propiedades propias del div del tema (color, color-scheme)
  for (const k of new Set([...b.props.keys(), ...a.props.keys()])) {
    if (b.props.get(k) !== a.props.get(k)) diffs.push({ kind: 'theme-root', key: k, before: b.props.get(k) ?? '(ausente)', after: a.props.get(k) ?? '(ausente)' })
  }
  // 4. Tokens: todo token de la base conserva su valor calculado
  let tokensKept = 0
  let tokensNew = 0
  for (const [name, bv] of b.tokens) {
    const av = a.tokens.get(name)
    if (av === undefined) diffs.push({ kind: 'token', key: name, before: bv, after: '(ausente)' })
    else if (normValue(av) !== normValue(bv)) diffs.push({ kind: 'token', key: name, before: bv, after: av })
    else tokensKept++
  }
  for (const name of a.tokens.keys()) if (!b.tokens.has(name)) tokensNew++
  const newTokens = [...a.tokens.keys()].filter((n) => !b.tokens.has(n))
  return {
    theme,
    rulesBefore: before.rules,
    rulesAfter: after.rules,
    entries: keys.size,
    tokensKept,
    tokensNew,
    additions,
    newTokens: verbose ? newTokens : undefined,
    diffs,
  }
}

/** Compara dos CSS (texto) para un tema. Sirve a las pruebas unitarias del propio script. */
export function compareCss(beforeCss, afterCss, theme, allowAdditions = false) {
  return compareTheme(parseCss(beforeCss), parseCss(afterCss), theme, true, allowAdditions)
}

// ── Entrada ─────────────────────────────────────────────────────────

function readFlag(argv, name) {
  const i = argv.indexOf(name)
  return i === -1 ? null : (argv[i + 1] ?? null)
}

async function compileCurrent() {
  const r = await compileWidgetCss(resolve(here, '../src/styles/tailwind.css'), { minify: false })
  return r.ok ? { ok: true, css: r.css } : { ok: false, error: r.error }
}

export async function main(argv) {
  const verbose = argv.includes('--verbose')
  const allowAdditions = argv.includes('--allow-additions')
  const snapshot = readFlag(argv, '--snapshot')
  const baselinePath = readFlag(argv, '--baseline')
  const themeArg = readFlag(argv, '--theme') ?? 'all'
  const current = await compileCurrent()
  if (!current.ok) { console.error(current.error); return 2 }
  if (snapshot) {
    writeFileSync(resolve(snapshot), current.css)
    console.log(`Linea base guardada: ${resolve(snapshot)} (${current.css.length} caracteres)`)
    return 0
  }
  if (!baselinePath || !existsSync(resolve(baselinePath))) {
    console.error('Uso: node scripts/theme-equivalence.mjs --baseline <css> [--theme crew-dragon|light-clean|all] [--verbose]')
    console.error('     node scripts/theme-equivalence.mjs --snapshot <css>')
    return 2
  }
  const themes = themeArg === 'all' ? THEMES : [themeArg]
  if (themes.some((t) => !THEMES.includes(t))) { console.error(`Tema desconocido: ${themeArg}`); return 2 }
  const before = parseCss(readFileSync(resolve(baselinePath), 'utf8'))
  const after = parseCss(current.css)
  let total = 0
  for (const theme of themes) {
    const r = compareTheme(before, after, theme, verbose, allowAdditions)
    console.log(`\n[${theme}] reglas base: ${r.rulesBefore}, reglas actuales: ${r.rulesAfter}, entradas comparadas: ${r.entries}`)
    console.log(`[${theme}] tokens base conservados: ${r.tokensKept}, tokens nuevos: ${r.tokensNew}, entradas nuevas permitidas: ${r.additions}, diferencias: ${r.diffs.length}`)
    if (verbose && r.newTokens) console.log(`[${theme}] tokens nuevos: ${r.newTokens.join(' ')}`)
    for (const d of r.diffs.slice(0, 60)) console.log(`  ${d.kind} ${d.key}\n    antes:   ${d.before}\n    despues: ${d.after}`)
    if (r.diffs.length > 60) console.log(`  ... y ${r.diffs.length - 60} mas`)
    total += r.diffs.length
  }
  console.log(`\nResultado: ${total === 0 ? 'EQUIVALENTE (0 diferencias)' : `${total} diferencias`}`)
  return total === 0 ? 0 : 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code })
}
