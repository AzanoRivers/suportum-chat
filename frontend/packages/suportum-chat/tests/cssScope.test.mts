// Auditoria del CSS inyectado en dist/index.mjs (scope .suportum-root, hover protegido, temas, duplicados).
// Si dist/ no existe (no se ha corrido `pnpm build`) esas pruebas se omiten para no ralentizar ni romper la suite.
// Para la auditoria completa antes de publicar: `pnpm build && node scripts/audit-css.mjs`.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { warnIfDistMissing } from './helpers/distWarning.mts'
import { CSS_MARKER, animationNames, auditCss, extractCss, loadDistCss } from '../scripts/audit-css.mjs'

const distCss: string | null = loadDistCss()
const skip = warnIfDistMissing('cssScope.test.mts', distCss === null) ? 'dist/index.mjs no existe: ejecutar pnpm test:full (o pnpm build)' : false

test('el dist inyecta CSS y no tiene hallazgos ERROR', { skip }, () => {
  const { findings } = auditCss(distCss as string)
  const errors = findings.filter((f: { severity: string }) => f.severity === 'ERROR')
  assert.deepEqual(errors, [])
})

test('el dist no repite @keyframes ni reglas masivamente', { skip }, () => {
  const { findings } = auditCss(distCss as string)
  assert.deepEqual(findings.filter((f: { code: string; severity: string }) => f.code === 'KEYFRAMES_DUPLICATED' || (f.code === 'DUPLICATE_RULES' && f.severity === 'WARN')), [])
})

test('auditCss detecta selectores sin scope y hover sin proteger', () => {
  const css = '/*! tailwindcss */.suportum-root .ok{color:red}button{color:red}.suportum-root .b:hover{color:red}@media (hover: hover){.x:hover{color:red}}'
  const codes = auditCss(css).findings.map((f: { code: string; detail: string }) => `${f.code}:${f.detail}`)
  assert.ok(codes.includes('UNSCOPED_SELECTOR:button'))
  assert.ok(codes.includes('UNSCOPED_SELECTOR:.x:hover'))
  assert.ok(codes.includes('HOVER_UNGUARDED:.suportum-root .b:hover'))
})

test('auditCss detecta el tema en el mismo elemento (nunca coincide con el DOM)', () => {
  const css = '.suportum-root.theme-light-clean .a{color:red}'
  assert.ok(auditCss(css).findings.some((f: { code: string }) => f.code === 'THEME_SAME_ELEMENT_NEVER_MATCHES'))
})

test('extractCss recupera el literal con la marca del widget con cualquier comilla y sus escapes', () => {
  const bt = String.fromCharCode(96)
  const bs = String.fromCharCode(92)
  const css = `.a{content:"${bs}"}.b{content:'x'}${String.fromCharCode(10)}.c{color:red}`
  const body = CSS_MARKER + css
  const escape = (quote: string) => body.replaceAll(bs, bs + bs).replaceAll(quote, bs + quote).replaceAll(String.fromCharCode(10), bs + 'n')
  for (const quote of ['"', "'", bt]) {
    assert.equal(extractCss(`var a=1;var ef=${quote}${escape(quote)}${quote};y()`), css, `comilla ${quote}`)
  }
  assert.equal(extractCss(`x(${JSON.stringify(body)})`), css)
  assert.equal(extractCss('var a="sin css"'), null)
})

test('extractCss decodifica escapes \\x, \\u y \\u{}', () => {
  const bs = String.fromCharCode(92)
  assert.equal(extractCss(`"${CSS_MARKER}.a{content:${bs}x41${bs}u00e9${bs}u{1F600}}"`), '.a{content:Aé\u{1F600}}')
})

type Finding = { code: string; severity: string; detail: string }
const findingsOf = (css: string, code: string): Finding[] => (auditCss(css).findings as Finding[]).filter((f) => f.code === code)

// CSS sintetico minimo que cumple las reglas de aislamiento de entrada (se rompe una por una en las pruebas).
const ROOT = '.suportum-root{all:initial;display:block;direction:ltr;font:400 16px/1.5 sans-serif;color:#fff;text-align:left;letter-spacing:normal}'
const FORMS = '.suportum-root *{margin:0;padding:0}.suportum-root button,.suportum-root input,.suportum-root textarea,.suportum-root select{font:inherit;color:inherit;background-color:transparent}'

test('KEYFRAMES_UNPREFIXED es ERROR y distingue los prefijados', () => {
  const css = `${ROOT}@keyframes pop{from{opacity:0}}@keyframes suportum-ok{from{opacity:0}}.suportum-root .a{animation:suportum-ok 1s}`
  const f = findingsOf(css, 'KEYFRAMES_UNPREFIXED')
  assert.equal(f.length, 1)
  assert.equal(f[0].severity, 'ERROR')
  assert.match(f[0].detail, /pop/)
  assert.doesNotMatch(f[0].detail, /suportum-ok/)
})

test('KEYFRAME_REF_MISSING detecta animation y animation-name sin @keyframes', () => {
  const css = '@keyframes suportum-a{from{opacity:0}}.suportum-root .x{animation:suportum-a 1s ease-in-out infinite}.suportum-root .y{animation:suportum-gone 1s cubic-bezier(0,0,.2,1)}.suportum-root .z{animation-name:suportum-nope}.suportum-root .w{-webkit-animation:suportum-old .2s steps(4,end) both}'
  const f = findingsOf(css, 'KEYFRAME_REF_MISSING')
  assert.ok(f.every((x) => x.severity === 'ERROR'))
  assert.deepEqual(f.map((x) => x.detail.split(' ')[0]).sort(), ['suportum-gone', 'suportum-nope', 'suportum-old'])
})

test('KEYFRAME_REF_MISSING ignora none/inherit/initial/unset, timing keywords y var()', () => {
  const css = '@keyframes suportum-a{from{opacity:0}}.suportum-root .a{animation:none}.suportum-root .b{animation:inherit}.suportum-root .c{animation-name:initial}.suportum-root .d{animation:unset}.suportum-root .e{animation:var(--animate-x)}.suportum-root .f{animation:suportum-a var(--d) linear 2s infinite alternate forwards}.suportum-root .g{animation-name:suportum-a,suportum-a}.suportum-root .h{animation-duration:1s;animation-timing-function:ease}'
  assert.deepEqual(findingsOf(css, 'KEYFRAME_REF_MISSING'), [])
})

test('animationNames extrae solo los nombres de las capas', () => {
  assert.deepEqual(animationNames('animation:a 1s ease, b 2s linear infinite'), ['a', 'b'])
  assert.deepEqual(animationNames('color:red;animation-name:x,y;animation-duration:1s'), ['x', 'y'])
})

test('RAW_REM_UNIT detecta rem y respeta strings, url y comentarios', () => {
  assert.equal(findingsOf(`${ROOT}${FORMS}.suportum-root .a{padding:1.5rem;margin:-.5rem}@media (min-width:40rem){.suportum-root .b{top:0}}`, 'RAW_REM_UNIT').length, 1)
  assert.deepEqual(findingsOf(`${ROOT}${FORMS}.suportum-root .a{padding:16px;--remove:1;background:url(a-2rem.png);content:"1rem"}/* 2rem */`, 'RAW_REM_UNIT'), [])
})

test('ROOT_RESET_MISSING y ROOT_BASE_VALUES_MISSING vigilan la raiz del widget', () => {
  assert.deepEqual(findingsOf(`${ROOT}${FORMS}`, 'ROOT_RESET_MISSING'), [])
  assert.deepEqual(findingsOf(`${ROOT}${FORMS}`, 'ROOT_BASE_VALUES_MISSING'), [])
  assert.equal(findingsOf(`.suportum-root{color:red}${FORMS}`, 'ROOT_RESET_MISSING').length, 1)
  const noDirection = '.suportum-root{all:initial;font:400 16px/1.5 sans-serif;color:#fff;text-align:left;letter-spacing:normal}'
  assert.match(findingsOf(`${noDirection}${FORMS}`, 'ROOT_BASE_VALUES_MISSING')[0].detail, /direction/)
  const longhand = '.suportum-root{all:initial;direction:ltr;color:#fff;text-align:left;letter-spacing:normal}'
  assert.match(findingsOf(`${longhand}${FORMS}`, 'ROOT_BASE_VALUES_MISSING')[0].detail, /line-height, font-family/)
})

test('FORM_RESET_MISSING exige el reset de button, input, textarea, select y margin', () => {
  assert.deepEqual(findingsOf(`${ROOT}${FORMS}`, 'FORM_RESET_MISSING'), [])
  const noInput = FORMS.replace('.suportum-root input,', '')
  assert.ok(findingsOf(`${ROOT}${noInput}`, 'FORM_RESET_MISSING').some((f) => /input/.test(f.detail)))
  assert.ok(findingsOf(`${ROOT}.suportum-root *{box-sizing:border-box}`, 'FORM_RESET_MISSING').some((f) => /margin/.test(f.detail)))
})

test('PROPERTY_AT_RULE: cualquier @property es ERROR (un shadow root las ignora)', () => {
  const css = `${ROOT}${FORMS}@property --tw-x{syntax:"*";inherits:false}`
  const f = findingsOf(css, 'PROPERTY_AT_RULE')
  assert.equal(f.length, 1)
  assert.equal(f[0].severity, 'ERROR')
  assert.deepEqual(findingsOf(`${ROOT}${FORMS}`, 'PROPERTY_AT_RULE'), [])
})

test('HOST_RULE_MISSING exige :host con all: initial y :host es un selector valido sin prefijo', () => {
  const HOST = ':host{all:initial;display:block}'
  assert.equal(findingsOf(`${ROOT}${FORMS}`, 'HOST_RULE_MISSING').length, 1)
  assert.deepEqual(findingsOf(`@layer base{${HOST}}${ROOT}${FORMS}`, 'HOST_RULE_MISSING'), [])
  assert.equal(findingsOf(`:host{display:block}${ROOT}${FORMS}`, 'HOST_RULE_MISSING').length, 1)
  assert.deepEqual(findingsOf(`${HOST}${ROOT}${FORMS}`, 'UNSCOPED_SELECTOR'), [])
  assert.deepEqual(findingsOf(`.suportum-root,:host{--a:1}${ROOT}${FORMS}`, 'UNSCOPED_SELECTOR'), [])
  assert.ok(findingsOf(`:hostile{color:red}${ROOT}${FORMS}`, 'UNSCOPED_SELECTOR').length > 0)
})

test('HOST_BACKDROP_MISSING exige :host::backdrop neutralizado con !important y :host::backdrop es un selector valido sin prefijo', () => {
  const OK = ':host::backdrop{display:none!important;background:transparent!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}'
  assert.equal(findingsOf(`${ROOT}${FORMS}`, 'HOST_BACKDROP_MISSING').length, 4)
  assert.deepEqual(findingsOf(`@layer base{${OK}}${ROOT}${FORMS}`, 'HOST_BACKDROP_MISSING'), [])
  assert.deepEqual(findingsOf(`@layer base{${OK}}${ROOT}${FORMS}`, 'UNSCOPED_SELECTOR'), [])
  assert.deepEqual(findingsOf(`@layer base{${OK}}${ROOT}${FORMS}`, 'AT_RULE_UNSCOPED'), [])
  // Sin !important el `!important` de la pagina ganaria: no basta.
  const weak = ':host::backdrop{display:none;background:transparent;backdrop-filter:none;-webkit-backdrop-filter:none}'
  assert.equal(findingsOf(`${weak}${ROOT}${FORMS}`, 'HOST_BACKDROP_MISSING').length, 4)
  // Falta solo el filtro prefijado.
  const noWebkit = ':host::backdrop{display:none!important;background:transparent!important;backdrop-filter:none!important}'
  const f = findingsOf(`${noWebkit}${ROOT}${FORMS}`, 'HOST_BACKDROP_MISSING')
  assert.equal(f.length, 1)
  assert.match(f[0].detail, /-webkit-backdrop-filter/)
})

test('TW_PROPS_UNINITIALIZED y TW_PROPS_CONDITIONAL vigilan la inicializacion de --tw-*', () => {
  const use = '.suportum-root .r{box-shadow:var(--tw-shadow)}'
  const init = '@layer properties{.suportum-root *,.suportum-root ::before{--tw-shadow:0 0 #0000}}'
  const conditional = '@layer properties{@supports (not (margin-trim:block)){.suportum-root *,.suportum-root ::before{--tw-shadow:0 0 #0000}}}'
  assert.deepEqual(findingsOf(`${ROOT}${FORMS}${use}${init}`, 'TW_PROPS_UNINITIALIZED'), [])
  assert.deepEqual(findingsOf(`${ROOT}${FORMS}${use}${init}`, 'TW_PROPS_CONDITIONAL'), [])
  const missing = findingsOf(`${ROOT}${FORMS}${use}`, 'TW_PROPS_UNINITIALIZED')
  assert.equal(missing.length, 1)
  assert.match(missing[0].detail, /--tw-shadow/)
  // Solo dentro de @supports: equivale a no estar inicializada en un navegador moderno.
  assert.equal(findingsOf(`${ROOT}${FORMS}${use}${conditional}`, 'TW_PROPS_UNINITIALIZED').length, 1)
  assert.equal(findingsOf(`${ROOT}${FORMS}${use}${conditional}`, 'TW_PROPS_CONDITIONAL').length, 1)
  // Una lectura con valor de respaldo no necesita inicializacion.
  assert.deepEqual(findingsOf(`${ROOT}${FORMS}.suportum-root .d{transition-duration:var(--tw-duration,150ms)}`, 'TW_PROPS_UNINITIALIZED'), [])
})

test('CUSTOM_PROP_NOT_DEFINED: var() sin respaldo y sin declarar heredaria del host', () => {
  const css = '.suportum-root .a{color:var(--host-leak)}.suportum-root .b{color:var(--own)}.suportum-root{--own:red}'
  const f = findingsOf(css, 'CUSTOM_PROP_NOT_DEFINED')
  assert.equal(f.length, 1)
  assert.match(f[0].detail, /--host-leak/)
})

test('CUSTOM_PROP_NOT_DEFINED: declarar la variable (aunque sea initial) la resuelve; --tw-* se excluyen', () => {
  const css = '.suportum-root{--set-inline:initial}.suportum-root .a{color:var(--set-inline);width:var(--tw-width)}'
  assert.deepEqual(findingsOf(css, 'CUSTOM_PROP_NOT_DEFINED'), [])
})

test('CUSTOM_PROP_FALLBACK_INHERITS: el respaldo no protege si la pagina declara la variable', () => {
  const css = '.suportum-root .a{animation-duration:var(--dur,200ms)}.suportum-root .b{opacity:var(--ok,1)}.suportum-root{--ok:initial}'
  const f = findingsOf(css, 'CUSTOM_PROP_FALLBACK_INHERITS')
  assert.equal(f.length, 1)
  assert.match(f[0].detail, /--dur/)
})

test('CUSTOM_PROP_NOT_DEFINED: una variable con y sin respaldo se informa solo como sin respaldo', () => {
  const css = '.suportum-root .a{width:var(--m)}.suportum-root .b{width:var(--m,1px)}'
  assert.equal(findingsOf(css, 'CUSTOM_PROP_NOT_DEFINED').length, 1)
  assert.equal(findingsOf(css, 'CUSTOM_PROP_FALLBACK_INHERITS').length, 0)
})

test('FONT_FAMILY_NAMED: un nombre de familia concreto en font-family, font o --font-* es ERROR', () => {
  const named = (css: string) => findingsOf(css, 'FONT_FAMILY_NAMED').map((f: { detail: string }) => f.detail)
  assert.equal(named(".suportum-root .a{font-family:Inter,sans-serif}").length, 1)
  assert.equal(named(".suportum-root .a{font-family:'Segoe UI',system-ui}").length, 1)
  assert.equal(named('.suportum-root .a{font:400 16px/1.5 Roboto,sans-serif}').length, 1)
  assert.equal(named(".suportum-root{--font-ui:'Inter',system-ui,sans-serif}").length, 1)
  assert.equal(named('.suportum-root{--default-font-family:Arial}').length, 1)
  // Una familia concreta como respaldo de var() tambien cuenta; una palabra clave entre comillas es un nombre, no la palabra clave.
  assert.equal(named('.suportum-root .a{font-family:var(--font-ui,Helvetica)}').length, 1)
  assert.equal(named('.suportum-root .a{font-family:"sans-serif"}').length, 1)
})

test('FONT_FAMILY_NAMED: solo palabras clave genericas, var(--font-*) y valores CSS-wide pasan', () => {
  const named = (css: string) => findingsOf(css, 'FONT_FAMILY_NAMED')
  assert.deepEqual(named('.suportum-root{--font-ui:system-ui,ui-sans-serif,sans-serif;--font-mono:monospace}'), [])
  // `ui-monospace` NO es palabra clave inmune: en Chrome fuera de Apple es un nombre de familia y un @font-face del host lo redefine.
  assert.equal(named('.suportum-root{--font-mono:ui-monospace,monospace}').length, 1)
  assert.equal(named('.suportum-root .a{font-family:ui-monospace}').length, 1)
  assert.deepEqual(named('.suportum-root .a{font-family:var(--font-mono);font:inherit}.suportum-root .b{font-family:inherit}'), [])
  assert.deepEqual(named('.suportum-root{font:400 16px/1.5 var(--font-ui)}'), [])
  // Otras custom properties que contienen "font" y no son familias no se confunden.
  assert.deepEqual(named('.suportum-root{--feedback-font:0.75rem;--font-weight-medium:500}'), [])
})
