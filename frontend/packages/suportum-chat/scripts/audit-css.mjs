#!/usr/bin/env node
// Auditoria del CSS del widget (feature 19 fase 2). El CSS ya NO se inyecta en el documento: viaja como string dentro de
// dist/index.mjs (plugin esbuild de tsup + cadena postcss del paquete) y se renderiza como <style> dentro del shadow root.
//
// Uso (despues de `pnpm build`):
//   node scripts/audit-css.mjs [ruta/a/index.mjs] [--json]
//
// Sale con codigo 1 si hay hallazgos de severidad ERROR. `tests/cssScope.test.mts` reutiliza `auditCss`.
// Sin dependencias: parser por profundidad de llaves, valido para el CSS minificado de Tailwind v4.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BACKSLASH = String.fromCharCode(92)
const BACKTICK = String.fromCharCode(96)
const NEWLINE = String.fromCharCode(10)
export const ROOT_CLASS = '.suportum-root'

/** Marca que `scripts/compile-widget-css.cjs` antepone al CSS del widget (comentario legal que sobrevive al minificado). */
export const CSS_MARKER = '/*! suportum-widget-css */'

/** Decodifica el cuerpo de un literal JS (comillas dobles, simples o plantilla) desde `from`. Devuelve null si no cierra. */
function readJsString(js, from, quote) {
  let out = ''
  for (let i = from; i < js.length; i++) {
    const c = js[i]
    if (c === quote) return out
    if (c !== BACKSLASH) {
      out += c
      continue
    }
    const n = js[++i]
    if (n === 'n') out += NEWLINE
    else if (n === 'r') out += String.fromCharCode(13)
    else if (n === 't') out += String.fromCharCode(9)
    else if (n === 'b') out += String.fromCharCode(8)
    else if (n === 'f') out += String.fromCharCode(12)
    else if (n === 'v') out += String.fromCharCode(11)
    else if (n === '0' && !/\d/.test(js[i + 1] ?? '')) out += String.fromCharCode(0)
    else if (n === 'x') {
      out += String.fromCharCode(parseInt(js.slice(i + 1, i + 3), 16))
      i += 2
    } else if (n === 'u' && js[i + 1] === '{') {
      const close = js.indexOf('}', i)
      out += String.fromCodePoint(parseInt(js.slice(i + 2, close), 16))
      i = close
    } else if (n === 'u') {
      out += String.fromCharCode(parseInt(js.slice(i + 1, i + 5), 16))
      i += 4
    } else if (n === NEWLINE) {
      // continuacion de linea: no aporta caracteres
    } else out += n
  }
  return null
}

/**
 * Extrae el CSS del widget del bundle: el literal de cadena JS (esbuild elige la comilla) que empieza por `CSS_MARKER`.
 * Devuelve el CSS sin el marcador, o null si no esta.
 */
export function extractCss(js) {
  const at = js.indexOf(CSS_MARKER)
  if (at < 1) return null
  const quote = js[at - 1]
  if (quote !== '"' && quote !== "'" && quote !== BACKTICK) return null
  return readJsString(js, at + CSS_MARKER.length, quote)
}

/** Parsea bloques `prelude { ... }` con su cadena de at-rules ancestros y su cuerpo directo. */
export function parseCss(css) {
  const s = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = []
  const stack = []
  let start = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '{') {
      const prelude = s.slice(start, i).trim()
      const rule = { prelude, ancestors: stack.map((r) => r.prelude), body: '', children: 0 }
      if (stack.length) stack[stack.length - 1].children++
      rules.push(rule)
      stack.push({ prelude, rule, bodyStart: i + 1 })
      start = i + 1
    } else if (c === '}') {
      const top = stack.pop()
      if (top) top.rule.body = s.slice(top.bodyStart, i)
      start = i + 1
    } else if (c === ';') start = i + 1
  }
  return rules
}

function splitSelectors(prelude) {
  const parts = []
  let depth = 0
  let cur = ''
  for (const ch of prelude) {
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

/** Valores que pueden aparecer en `animation` / `animation-name` sin ser el nombre de un @keyframes. */
const ANIMATION_KEYWORDS = new Set([
  'none', 'inherit', 'initial', 'unset', 'revert', 'revert-layer',
  'ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear', 'step-start', 'step-end',
  'infinite', 'normal', 'reverse', 'alternate', 'alternate-reverse',
  'forwards', 'backwards', 'both', 'running', 'paused',
])

/** Nombres de @keyframes referenciados por las declaraciones `animation` / `animation-name` de un cuerpo de regla. */
export function animationNames(body) {
  const names = []
  for (const m of body.matchAll(/(?:^|[;\s{])(?:-webkit-)?animation(-name)?\s*:\s*([^;}]*)/g)) {
    const isName = Boolean(m[1])
    // Fuera funciones (cubic-bezier, steps, var...): contienen comas y numeros que no son nombres. `var(...)` se ignora.
    let value = m[2]
    if (/var\(/.test(value)) continue
    value = value.replace(/[\w-]+\([^()]*(?:\([^()]*\)[^()]*)*\)/g, ' ').replace(/!important/g, ' ')
    for (const layer of value.split(',')) {
      for (const tok of layer.trim().split(/\s+/)) {
        if (!tok || /^[+-]?(\d|\.\d)/.test(tok) || ANIMATION_KEYWORDS.has(tok.toLowerCase())) continue
        names.push(tok)
        if (!isName) break // en el shorthand solo hay un nombre por capa
      }
    }
  }
  return names
}

/**
 * Familias tipograficas permitidas (feature 19, cierre de residuos). Las fuentes que declara el documento host con `@font-face` son
 * visibles dentro de un shadow root: si el widget nombra una familia concreta ("Inter", "Roboto", "Arial", "Segoe UI"...) el host puede
 * redefinirla y cambiar la fuente del widget. Las palabras clave genericas (`system-ui`, `sans-serif`, `monospace`...) no son nombres
 * de familia y un `@font-face` no puede redefinirlas. Lista blanca explicita y pequena; los valores CSS-wide solo delegan.
 */
export const GENERIC_FONT_FAMILIES = new Set(['system-ui', 'ui-sans-serif', 'sans-serif', 'monospace'])
const CSS_WIDE_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer'])

/** Parte de la lista de familias de un valor de `font-family` o de `font` (shorthand). Cadena vacia si no hay lista que revisar. */
function familyListOf(prop, value) {
  const v = value.replace(/!important/g, '').trim()
  if (prop !== 'font') return v
  const m = v.match(/\d(?:px|em|%|pt)(?:\/\S+)?\s+(.+)$/)
  return m ? m[1] : ''
}

/** Divide por comas de nivel 0 (respeta parentesis y comillas). */
function splitTopLevelCommas(text) {
  const parts = []
  let depth = 0
  let quote = ''
  let cur = ''
  for (const ch of text) {
    if (quote) { if (ch === quote) quote = ''; cur += ch; continue }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue }
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = '' } else cur += ch
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

/** Nombres concretos (o cualquier cosa fuera de la lista blanca) que aparecen en una lista de familias. Resuelve el respaldo de `var(--x, ...)`. */
export function namedFontFamilies(list) {
  const bad = []
  for (const token of splitTopLevelCommas(list)) {
    const varMatch = token.match(/^var\(\s*(--[\w-]+)\s*(?:,([\s\S]*))?\)$/)
    if (varMatch) {
      // La variable se revisa en su propia declaracion; el respaldo, aqui.
      if (varMatch[2] !== undefined) bad.push(...namedFontFamilies(varMatch[2]))
      continue
    }
    const lower = token.toLowerCase()
    if (!GENERIC_FONT_FAMILIES.has(lower) && !CSS_WIDE_KEYWORDS.has(lower)) bad.push(token)
  }
  return bad
}

/** `:host` (el elemento host del shadow root) es el unico selector valido fuera de `.suportum-root`. */
const isHostSelector = (sel) => sel === ':host' || sel.startsWith(':host(') || sel.startsWith(':host ') || sel.startsWith(':host::')
const isStyleRule = (r) => !r.prelude.startsWith('@')
const inKeyframes = (r) => r.ancestors.some((a) => /^@(-webkit-)?keyframes/.test(a))
const isHoverGuard = (p) => /^@media\b[^{]*\(hover:\s*hover\)/.test(p)

/**
 * Audita el CSS emitido. Devuelve { findings, stats }.
 * finding: { severity: 'ERROR' | 'WARN' | 'INFO', code, detail }
 */
export function auditCss(css) {
  const rules = parseCss(css)
  const styleRules = rules.filter((r) => isStyleRule(r) && !inKeyframes(r))
  const findings = []
  const add = (severity, code, detail) => findings.push({ severity, code, detail })

  // (a) Todo selector del widget debe llevar .suportum-root o ser :host (at-rules como keyframes/font-face no son selectores).
  const unscoped = new Set()
  for (const r of styleRules) {
    for (const sel of splitSelectors(r.prelude)) {
      if (!sel.includes(ROOT_CLASS) && !isHostSelector(sel)) unscoped.add(sel)
    }
  }
  for (const sel of unscoped) add('ERROR', 'UNSCOPED_SELECTOR', sel)

  // Selectores que apuntan al documento host aun llevando el prefijo.
  for (const r of styleRules) {
    for (const sel of splitSelectors(r.prelude)) {
      if (/(^|[\s>+~,(])(html|body)(?![\w-])/.test(sel.replaceAll(ROOT_CLASS, ''))) add('ERROR', 'HOST_ELEMENT_SELECTOR', sel)
    }
  }

  // (b) Nombres globales: keyframes, @property y @font-face comparten namespace con la pagina host.
  const keyframes = [...new Set(rules.filter((r) => /^@(-webkit-)?keyframes\s/.test(r.prelude)).map((r) => r.prelude.replace(/^@(-webkit-)?keyframes\s+/, '')))]
  const unprefixedKf = keyframes.filter((k) => !k.startsWith('suportum'))
  const props = [...new Set(rules.filter((r) => r.prelude.startsWith('@property')).map((r) => r.prelude.replace('@property', '').trim()))]
  const fontFaces = rules.filter((r) => r.prelude.startsWith('@font-face')).length
  if (fontFaces) add('WARN', 'FONT_FACE_GLOBAL', `${fontFaces} regla(s) @font-face (global al host)`)
  // Dentro de un shadow root `@property` se ignora: el CSS final no debe traer ninguno (feature 19 fase 2).
  if (props.length) add('ERROR', 'PROPERTY_AT_RULE', `${props.length} regla(s) @property (un shadow root las ignora): ${props.slice(0, 4).join(', ')}`)
  const customProps = new Set()
  for (const r of styleRules) for (const m of r.body.matchAll(/(^|;)\s*(--[\w-]+)\s*:/g)) customProps.add(m[2])
  const unprefixedCustom = [...customProps].filter((p) => !p.startsWith('--suportum'))
  // Los keyframes comparten namespace global con el host: sin prefijo pueden pisarse o ser pisados (feature 19 fase 0).
  if (unprefixedKf.length) add('ERROR', 'KEYFRAMES_UNPREFIXED', `${unprefixedKf.length}/${keyframes.length} sin prefijo suportum: ${unprefixedKf.join(', ')}`)
  // Toda referencia `animation` / `animation-name` debe apuntar a un @keyframes que exista en el mismo CSS.
  const knownKf = new Set(keyframes)
  const missingRefs = new Set()
  for (const r of styleRules) {
    for (const name of animationNames(r.body)) if (!knownKf.has(name)) missingRefs.add(`${name} (en ${r.prelude.slice(0, 80)})`)
  }
  for (const m of missingRefs) add('ERROR', 'KEYFRAME_REF_MISSING', m)
  if (unprefixedCustom.length) add('INFO', 'CUSTOM_PROPS_UNPREFIXED', `${unprefixedCustom.length}/${customProps.size} definidas bajo ${ROOT_CLASS} (acotadas al widget, sin fuga): muestra ${unprefixedCustom.slice(0, 8).join(', ')}`)

  // (b2) Aislamiento de entrada (feature 19 fase 1): sin rem, herencia cortada en la raiz y reset de controles.
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
  const noLiterals = css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/url\([^)]*\)/g, ' ').replace(/"(?:[^"\x5c]|\x5c.)*"|'(?:[^'\x5c]|\x5c.)*'/g, ' ')
  const remHits = noLiterals.match(/(?<![\w.#$-])[+-]?(?:\d+\.?\d*|\.\d+)rem(?![\w-])/gi) ?? []
  if (remHits.length) add('ERROR', 'RAW_REM_UNIT', `${remHits.length} valor(es) en rem (dependen del font-size de html del host): ${[...new Set(remHits)].slice(0, 6).join(', ')}`)

  const bodiesFor = (sel) => styleRules.filter((r) => splitSelectors(r.prelude).includes(sel)).map((r) => r.body).join(';')
  const hasProp = (body, prop) => new RegExp('(^|;)[ \x09\x0a\x0d]*' + prop + '[ \x09\x0a\x0d]*:').test(body)
  const rootBody = bodiesFor(ROOT_CLASS)
  if (!/(^|;)\s*all\s*:\s*initial/.test(rootBody)) add('ERROR', 'ROOT_RESET_MISSING', `${ROOT_CLASS} no declara all: initial (la herencia del host entra al widget)`)
  const hasFontShorthand = hasProp(rootBody, 'font')
  const rootNeeds = ['direction', 'text-align', 'letter-spacing', 'color', ...(hasFontShorthand ? [] : ['line-height', 'font-family'])]
  const rootMissing = rootNeeds.filter((p) => !hasProp(rootBody, p))
  if (rootMissing.length) add('ERROR', 'ROOT_BASE_VALUES_MISSING', `${ROOT_CLASS} no define: ${rootMissing.join(', ')}`)
  for (const el of ['button', 'input', 'textarea', 'select']) {
    const body = bodiesFor(`${ROOT_CLASS} ${el}`)
    const miss = ['font', 'color', 'background-color'].filter((p) => !hasProp(body, p))
    if (miss.length) add('ERROR', 'FORM_RESET_MISSING', `${ROOT_CLASS} ${el} no resetea: ${miss.join(', ')}`)
  }
  if (!hasProp(bodiesFor(`${ROOT_CLASS} *`), 'margin')) add('ERROR', 'FORM_RESET_MISSING', `${ROOT_CLASS} * no resetea margin`)

  // (b2b) Fuentes (feature 19, cierre de residuos): solo palabras clave genericas, ningun nombre de familia concreto.
  const fontDecl = /(?:^|[;{\s])(font-family|font|--font-(?!weight|size|style|stretch|feature|variation)[\w-]+|--[\w-]*font-family)\s*:\s*([^;}]+)/g
  const fontNamed = new Set()
  for (const m of noComments.matchAll(fontDecl)) {
    const prop = m[1] === 'font' ? 'font' : 'family'
    for (const name of namedFontFamilies(familyListOf(prop, m[2]))) fontNamed.add(`${m[1]}: ${name}`)
  }
  for (const n of fontNamed) add('ERROR', 'FONT_FAMILY_NAMED', `${n} (un @font-face del host puede redefinir ese nombre; usa solo ${[...GENERIC_FONT_FAMILIES].join(', ')})`)

  // (b3) Aislamiento de shadow (feature 19 fase 2): regla :host y --tw-* inicializados sin condicion.
  const hostBody = styleRules.filter((r) => splitSelectors(r.prelude).includes(':host') && r.ancestors.every((a) => a.startsWith('@layer'))).map((r) => r.body).join(';')
  if (!/(^|;)\s*all\s*:\s*initial/.test(hostBody)) add('ERROR', 'HOST_RULE_MISSING', 'falta la regla :host con all: initial (respaldo del estilo del host)')
  // El ::backdrop del host (capa superior) se neutraliza desde el shadow con !important: sin esta regla un `::backdrop` global de la pagina tiñe todo.
  const backdropBody = styleRules.filter((r) => splitSelectors(r.prelude).includes(':host::backdrop')).map((r) => r.body).join(';')
  for (const [re, what] of [[/display\s*:\s*none\s*!important/, 'display: none !important'], [/background\s*:\s*transparent\s*!important/, 'background: transparent !important'], [/(^|;)\s*backdrop-filter\s*:\s*none\s*!important/, 'backdrop-filter: none !important'], [/-webkit-backdrop-filter\s*:\s*none\s*!important/, '-webkit-backdrop-filter: none !important']]) {
    if (!re.test(backdropBody)) add('ERROR', 'HOST_BACKDROP_MISSING', `la regla :host::backdrop no neutraliza el backdrop del host: falta ${what}`)
  }
  const twDeclared = (r) => [...r.body.matchAll(/(?:^|;)\s*(--tw-[\w-]+)\s*:/g)].map((m) => m[1])
  for (const r of styleRules) {
    if (twDeclared(r).length && r.ancestors.some((a) => a.startsWith('@supports'))) {
      add('ERROR', 'TW_PROPS_CONDITIONAL', `--tw-* dentro de ${r.ancestors.join(' > ')}: solo se aplicaria sin soporte de @property`)
    }
  }
  // Inicializadas = declaradas por una regla universal (`.suportum-root *`, `::before`...) fuera de @supports.
  const twInitialized = new Set()
  for (const r of styleRules) {
    if (r.ancestors.some((a) => a.startsWith('@supports'))) continue
    if (!splitSelectors(r.prelude).some((s) => s.endsWith(' *') || s.endsWith('::before') || s.endsWith(':before'))) continue
    for (const p of twDeclared(r)) twInitialized.add(p)
  }
  // Solo las lecturas SIN valor de respaldo: `var(--tw-duration, ...)` ya trae el suyo y no necesita inicializacion.
  const twUsed = new Set([...css.matchAll(/var\(\s*(--tw-[\w-]+)\s*\)/g)].map((m) => m[1]))
  const twMissing = [...twUsed].filter((p) => !twInitialized.has(p))
  if (twMissing.length) add('ERROR', 'TW_PROPS_UNINITIALIZED', `${twMissing.length} variable(s) --tw-* usadas sin inicializar incondicionalmente: ${twMissing.slice(0, 8).join(', ')}`)

  // (b4) Custom properties que heredarian de la pagina host (feature 19 fase 4). Las custom properties cruzan la frontera del shadow
  // root: un `var(--x)` cuyo `--x` el widget nunca declara toma el valor que la pagina tenga en :root, y con valor de respaldo
  // (`var(--x, 0)`) el respaldo solo vale si la pagina NO la declara. Toda variable leida (salvo las `--tw-*`, que ya inicializa
  // `postcss-tw-properties`) debe estar declarada en algun sitio del CSS del widget (basta `--x: initial` bajo `.suportum-root`).
  const declaredProps = new Set()
  for (const r of styleRules) for (const m of r.body.matchAll(/(?:^|[;\s{])(--[\w-]+)\s*:/g)) declaredProps.add(m[1])
  const readNoFallback = new Set()
  const readWithFallback = new Set()
  for (const m of css.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) (m[2] ? readWithFallback : readNoFallback).add(m[1])
  const notDeclared = (n) => !n.startsWith('--tw-') && !declaredProps.has(n)
  for (const n of [...readNoFallback].filter(notDeclared)) add('ERROR', 'CUSTOM_PROP_NOT_DEFINED', `var(${n}) sin respaldo y sin declarar en el CSS del widget: heredaria el valor de la pagina host`)
  for (const n of [...readWithFallback].filter((x) => notDeclared(x) && !readNoFallback.has(x))) add('ERROR', 'CUSTOM_PROP_FALLBACK_INHERITS', `var(${n}, ...) sin declarar en el CSS del widget: si la pagina host define ${n}, el respaldo no se usa`)

  // (c) Hover protegido y at-rules prefijados. Tailwind genera `hover:` ya dentro de @media (hover:hover).
  for (const r of styleRules) {
    if (!r.prelude.includes(':hover')) continue
    if (r.ancestors.some(isHoverGuard)) continue
    add('ERROR', 'HOVER_UNGUARDED', r.prelude)
  }
  for (const r of styleRules) {
    if (r.ancestors.length === 0) continue
    if (r.ancestors.some((a) => a.startsWith('@layer properties') || a.startsWith('@supports'))) continue
    for (const sel of splitSelectors(r.prelude)) {
      if (!sel.includes(ROOT_CLASS) && !isHostSelector(sel)) add('ERROR', 'AT_RULE_UNSCOPED', `${r.ancestors.join(' > ')} > ${sel}`)
    }
  }

  // (d) Temas: ThemeProvider renderiza `<div class="theme-X">` HIJO de `.suportum-root` (nunca el mismo elemento).
  // El selector valido tras el prefijado es `.suportum-root .theme-X ...` (con espacio). `.suportum-root.theme-X`
  // (mismo elemento) no coincidiria nunca con ese DOM.
  const allSelectors = styleRules.flatMap((r) => splitSelectors(r.prelude))
  const themeSameElement = allSelectors.filter((s) => /\.suportum-root\.theme-/.test(s))
  for (const s of themeSameElement) add('ERROR', 'THEME_SAME_ELEMENT_NEVER_MATCHES', s)
  const themeDescendant = allSelectors.filter((s) => /\.suportum-root\s+\.theme-(light|dark)-[\w-]+/.test(s))
  if (!themeDescendant.length) add('ERROR', 'THEME_RULES_MISSING', 'no hay selectores `.suportum-root .theme-*` en el CSS emitido')

  // (e) Duplicados: misma regla (contexto + selector + cuerpo) repetida.
  const seen = new Map()
  for (const r of rules) {
    if (!isStyleRule(r) || !r.body || r.children) continue
    const key = `${r.ancestors.join('>')}|${r.prelude}|${r.body}`
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  let dupBytes = 0
  const dupes = []
  for (const [key, n] of seen) {
    if (n > 1) {
      dupBytes += key.length * (n - 1)
      dupes.push(key.slice(0, 80))
    }
  }
  if (dupes.length) add(dupBytes > 2000 ? 'WARN' : 'INFO', 'DUPLICATE_RULES', `${dupes.length} regla(s) identicas repetidas, ~${dupBytes} bytes. Ej: ${dupes.slice(0, 3).join(' || ')}`)

  // Un @keyframes definido dos veces indica un archivo importado dos veces.
  const kfCount = new Map()
  for (const r of rules) {
    if (/^@(-webkit-)?keyframes\s/.test(r.prelude)) kfCount.set(r.prelude, (kfCount.get(r.prelude) ?? 0) + 1)
  }
  for (const [name, n] of kfCount) if (n > 1) add('WARN', 'KEYFRAMES_DUPLICATED', `${name} x${n}`)

  // Piezas que no pueden perderse al prefijar o minificar (hover guardado, container, clip-path, color-mix, webkit, reglas nuevas).
  const must = [
    ['@media (hover: hover)', rules.some((r) => isHoverGuard(r.prelude))],
    ['@container', rules.some((r) => r.prelude.startsWith('@container'))],
    ['clip-path', css.includes('clip-path:')],
    ['color-mix(', css.includes('color-mix(')],
    ['-webkit-backdrop-filter', css.includes('-webkit-backdrop-filter')],
    ['-webkit-user-select', css.includes('-webkit-user-select')],
    ['user-select en .suportum-root button', /\.suportum-root button[^{]*\{[^}]*user-select:none/.test(css)],
    ['.app-tooltip', /\.suportum-root \.app-tooltip/.test(css)],
    ['.captcha', /\.suportum-root \.captcha/.test(css)],
    ['.inbox-', /\.suportum-root \.inbox-/.test(css)],
    ['.user-card', /\.suportum-root \.user-card/.test(css)],
    ['.dialog', /\.suportum-root \.dialog/.test(css)],
    ['.app-lang--sparks', /\.suportum-root \.app-lang--sparks/.test(css)],
    ['suportum-list-out', css.includes('@keyframes suportum-list-out')],
  ]
  for (const [name, ok] of must) if (!ok) add('ERROR', 'MISSING_PIECE', name)

  const stats = {
    bytes: css.length,
    rules: rules.length,
    keyframes: keyframes.length,
    hoverGuardBlocks: rules.filter((r) => isHoverGuard(r.prelude)).length,
    containerBlocks: rules.filter((r) => r.prelude.startsWith('@container')).length,
    clipPath: (css.match(/clip-path:/g) ?? []).length,
    colorMix: (css.match(/color-mix\(/g) ?? []).length,
    webkit: (css.match(/-webkit-/g) ?? []).length,
    themeDescendantSelectors: themeDescendant.length,
    twPropsInitialized: twInitialized.size,
  }
  return { findings, stats, rules, styleRules }
}

export const DEFAULT_DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.mjs')

export function loadDistCss(file = DEFAULT_DIST) {
  if (!existsSync(file)) return null
  return extractCss(readFileSync(file, 'utf8'))
}

function main() {
  const args = process.argv.slice(2)
  const json = args.includes('--json')
  const file = args.find((a) => !a.startsWith('--')) ?? DEFAULT_DIST
  const css = loadDistCss(file)
  if (css === null) {
    console.error(`No se encontro el CSS del widget en ${file}. Ejecuta pnpm build primero.`)
    process.exit(2)
  }
  const { findings, stats } = auditCss(css)
  if (json) console.log(JSON.stringify({ findings, stats }, null, 2))
  else {
    console.log(`CSS del widget: ${stats.bytes} bytes, ${stats.rules} bloques`)
    console.log(JSON.stringify(stats))
    for (const f of findings) console.log(`[${f.severity}] ${f.code}: ${f.detail}`)
    if (!findings.length) console.log('Sin hallazgos.')
  }
  process.exit(findings.some((f) => f.severity === 'ERROR') ? 1 : 0)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
