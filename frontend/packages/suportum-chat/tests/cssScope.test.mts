// Auditoria del CSS inyectado en dist/index.mjs (scope .suportum-root, hover protegido, temas, duplicados).
// Si dist/ no existe (no se ha corrido `pnpm build`) esas pruebas se omiten para no ralentizar ni romper la suite.
// Para la auditoria completa antes de publicar: `pnpm build && node scripts/audit-css.mjs`.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { animationNames, auditCss, extractCss, loadDistCss } from '../scripts/audit-css.mjs'

const distCss: string | null = loadDistCss()
const skip = distCss === null ? 'dist/index.mjs no existe: ejecutar pnpm build' : false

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

test('extractCss recupera el template literal inyectado y sus escapes', () => {
  const bt = String.fromCharCode(96)
  const bs = String.fromCharCode(92)
  const js = `x(${bt}/*! tailwindcss */.a{content:${bs}"${bs}${bs}"}${bt});y()`
  assert.equal(extractCss(js), '/*! tailwindcss */.a{content:"' + bs + '"}')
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
