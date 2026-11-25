// Sonda del host (apps/demo/isolation/host-probe.js, hallazgo M1): evaluador PURO con datos sinteticos. Un host con su CSS vacio o sin
// aplicar debe FALLAR (antes el runner daba PASS por vacuidad: la huella era identica porque el host no hacia nada). Completa para cada
// pagina y variante y vacia deben dar resultados opuestos. La prueba extremo a extremo (CSS vaciado en una copia construida) es
// `node scripts/isolation-run.mjs --mutation-test`.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HOSTILE_VARS, evaluateHostProbe, hostProbeCheck } from '../../../apps/demo/isolation/host-probe.js'
import { applyMutations, evaluateMutations } from '../scripts/isolation-mutation.mjs'

type Probe = Record<string, unknown>

/** Lo que mide la sonda en una pagina limpia (el control): nada hostil. */
const CLEAN: Probe = {
  bodyDirection: 'ltr', bodyBackground: 'rgba(0, 0, 0, 0)', bodyColor: 'rgb(0, 0, 0)', bodyPaddingTop: '8px', htmlFontSize: '16px', htmlZoom: '1',
  effectiveZoom: 1, h1FontSize: '32px', h1TextTransform: 'none', buttonBackground: 'rgb(239, 239, 239)', inputRadius: '0px', vars: Object.fromEntries(Object.keys(HOSTILE_VARS).map((k) => [k, ''])),
  interWidth: 170.63, courierWidth: 460.88, sansWidth: 170.63, fontFaceActive: false, backdropBackground: 'rgba(0, 0, 0, 0)', backdropFilter: 'none', jsHandlerActive: false,
}

const HOSTILE_STATIC: Probe = { bodyDirection: 'rtl', effectiveZoom: 1.5, h1FontSize: '10px', fontFaceActive: true, interWidth: 460.88, backdropBackground: 'rgba(255, 0, 0, 0.6)', backdropFilter: 'blur(9px)' }
const hostile = (extra: Probe = {}): Probe => ({ ...CLEAN, ...HOSTILE_STATIC, vars: { ...HOSTILE_VARS }, jsHandlerActive: true, ...extra })

const TAILWIND: Probe = { ...CLEAN, bodyBackground: 'oklch(0.208 0.042 265.755)', bodyColor: 'oklch(0.968 0.007 247.896)', h1FontSize: '36px', bodyPaddingTop: '32px', inputRadius: '6px' }
const PLAIN: Probe = { ...CLEAN, htmlFontSize: '18px', bodyBackground: 'rgb(244, 239, 230)', h1TextTransform: 'uppercase', buttonBackground: 'rgb(184, 50, 50)', h1FontSize: '39.6px' }

test('la pagina limpia (control) pasa con sus valores por defecto y falla si trae algo hostil', () => {
  assert.deepEqual(evaluateHostProbe('clean', null, CLEAN), [])
  assert.ok(evaluateHostProbe('clean', null, { ...CLEAN, bodyDirection: 'rtl' }).length > 0)
  assert.ok(evaluateHostProbe('clean', null, { ...CLEAN, effectiveZoom: 1.5 }).length > 0)
  assert.ok(evaluateHostProbe('clean', null, { ...CLEAN, jsHandlerActive: true }).length > 0)
  assert.ok(evaluateHostProbe('clean', null, { ...CLEAN, backdropBackground: 'rgba(255, 0, 0, 0.6)' }).length > 0)
})

test('hostil completo pasa en todas las variantes con CSS y variables; vacio falla con mensajes claros', () => {
  for (const mode of ['all', 'inter', 'ancestor', 'ancestor-stack', 'overlay', 'display-none']) assert.deepEqual(evaluateHostProbe('hostile', mode, hostile()), [], mode)
  const empty = evaluateHostProbe('hostile', 'all', CLEAN)
  assert.ok(empty.length >= 6, empty.join(' | '))
  for (const needle of ['direction', 'zoom', 'h1', 'Inter', '::backdrop', 'variable', 'JavaScript']) assert.ok(empty.some((m: string) => m.includes(needle)), `falta el mensaje sobre ${needle}`)
})

test('cada parte del host hostil se exige por separado (una sola ausencia ya falla)', () => {
  const cases: Array<[string, Probe]> = [
    ['direction rtl', { bodyDirection: 'ltr' }],
    ['zoom 1.5', { effectiveZoom: 1 }],
    ['h1 de 10px', { h1FontSize: '32px' }],
    ['@font-face de Inter', { fontFaceActive: false }],
    ['::backdrop hostil', { backdropBackground: 'rgba(0, 0, 0, 0)' }],
    ['blur del ::backdrop', { backdropFilter: 'none' }],
    ['JS hostil', { jsHandlerActive: false }],
    ['variable hostil', { vars: { ...HOSTILE_VARS, '--color-accent': '' } }],
  ]
  for (const [what, patch] of cases) assert.ok(evaluateHostProbe('hostile', 'all', hostile(patch)).length > 0, what)
})

test('las variantes sin una parte no la exigen y las que la traen de mas fallan', () => {
  // css: solo reglas estaticas, sin variables ni JS.
  assert.deepEqual(evaluateHostProbe('hostile', 'css', hostile({ vars: {}, jsHandlerActive: false })), [])
  assert.ok(evaluateHostProbe('hostile', 'css', hostile()).length > 0)
  // vars: solo variables y keyframes (sin CSS estatico ni JS).
  assert.deepEqual(evaluateHostProbe('hostile', 'vars', { ...CLEAN, vars: { ...HOSTILE_VARS } }), [])
  assert.ok(evaluateHostProbe('hostile', 'vars', CLEAN).length > 0)
  // js y js-capture: solo manejadores de JavaScript.
  for (const mode of ['js', 'js-capture']) {
    assert.deepEqual(evaluateHostProbe('hostile', mode, { ...CLEAN, jsHandlerActive: true }), [], mode)
    assert.ok(evaluateHostProbe('hostile', mode, CLEAN).length > 0, mode)
  }
})

test('Tailwind: el CSS y las utilidades deben estar aplicados; sin CSS falla', () => {
  assert.deepEqual(evaluateHostProbe('host-tailwind', null, TAILWIND), [])
  const empty = evaluateHostProbe('host-tailwind', null, CLEAN)
  assert.ok(empty.length >= 4, empty.join(' | '))
  assert.ok(empty.some((m: string) => m.includes('Tailwind')))
})

test('CSS puro: las reglas del reset deben estar aplicadas; sin CSS falla', () => {
  assert.deepEqual(evaluateHostProbe('host-plain', null, PLAIN), [])
  const empty = evaluateHostProbe('host-plain', null, CLEAN)
  assert.ok(empty.length >= 4, empty.join(' | '))
  assert.ok(empty.some((m: string) => m.includes('CSS puro')))
})

test('sin datos de la sonda siempre falla, y hostProbeCheck arma el check con ok y detalle', () => {
  assert.ok(evaluateHostProbe('hostile', 'all', null).length > 0)
  assert.ok(evaluateHostProbe('clean', null, undefined).length > 0)
  const ok = hostProbeCheck('hostile', 'all', hostile())
  assert.equal(ok.id, 'host-probe-active')
  assert.equal(ok.ok, true)
  assert.match(ok.detail, /host hostil activo/)
  const bad = hostProbeCheck('hostile', 'all', CLEAN)
  assert.equal(bad.ok, false)
  assert.match(bad.detail, /no se aplico/)
})

test('la prueba de mutacion del runner: evaluateMutations exige que cada mutacion falle y el control pase', () => {
  const applied = [{ page: 'hostile', what: 'x', applied: true }, { page: 'host-plain', what: 'y', applied: true }]
  const row = (page: string, ok: boolean, extra: Record<string, unknown> = {}) => ({ job: { page, hostile: null, repeat: false, ...extra }, checks: [{ id: 'host-probe-active', ok, detail: 'd' }] })
  assert.equal(evaluateMutations(applied, [row('clean', true), row('hostile', false), row('host-plain', false)]).ok, true)
  // Una mutacion que NO hace fallar al runner = la sonda no muerde.
  const notBiting = evaluateMutations(applied, [row('clean', true), row('hostile', false), row('host-plain', true)])
  assert.equal(notBiting.ok, false)
  assert.ok(notBiting.lines.some((l: string) => l.startsWith('NO MUERDE')))
  // Una mutacion que no se aplico invalida la prueba; un control roto tambien.
  assert.equal(evaluateMutations([{ page: 'hostile', what: 'x', applied: false }], [row('clean', true)]).ok, false)
  assert.equal(evaluateMutations(applied, [row('clean', false), row('hostile', false), row('host-plain', false)]).ok, false)
})

test('applyMutations vacia el CSS de las copias (solo funciones de archivo, sobre una carpeta temporal)', async () => {
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'suportum-mut-test-'))
  try {
    mkdirSync(join(dir, 'isolation'), { recursive: true })
    mkdirSync(join(dir, 'assets'), { recursive: true })
    writeFileSync(join(dir, 'isolation', 'hostile.html'), '<html><head><style id="hostile-css">* { all: unset !important }</style></head></html>')
    writeFileSync(join(dir, 'assets', 'host-plain-1.css'), 'h1 { font-family: "Trebuchet MS"; color: #7a1f1f }')
    writeFileSync(join(dir, 'assets', 'tw-1.css'), '/*! tailwindcss v4.3.5 */ :root { --color-slate-900: oklch(0.2 0 0) }')
    const applied = applyMutations(dir)
    assert.ok(applied.every((m: { applied: boolean }) => m.applied), JSON.stringify(applied))
    assert.equal(readFileSync(join(dir, 'isolation', 'hostile.html'), 'utf8'), '<html><head><style id="hostile-css"></style></head></html>')
    assert.match(readFileSync(join(dir, 'assets', 'host-plain-1.css'), 'utf8'), /mutado/)
    assert.match(readFileSync(join(dir, 'assets', 'tw-1.css'), 'utf8'), /mutado/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
