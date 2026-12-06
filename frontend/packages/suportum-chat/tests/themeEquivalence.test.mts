// Prueba de la prueba de equivalencia de temas (scripts/theme-equivalence.mjs): el comparador detecta un cambio real de valor y
// acepta lo que debe aceptar (token que resuelve al mismo valor, overrides plegados, tokens nuevos). Con la variable
// SUPORTUM_THEME_BASELINE (un CSS compilado antes de un refactor de tokens) tambien compara el CSS real del paquete.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareCss, computedTokens, main, normValue, parseCss, replaceVars } from '../scripts/theme-equivalence.mjs'

const BEFORE = `
.suportum-root { --color-accent: #4FC3FF; --color-text-on-accent: #000814; --font-ui: system-ui; }
.suportum-root .theme-light-clean { --color-accent: #0066cc; }
.suportum-root .btn { color: #fff; background: rgba(79, 195, 255, 0.28); border-color: var(--color-accent); }
.suportum-root .theme-light-clean .btn { color: #fff; }
.suportum-root .theme-dark-dragon { color-scheme: dark; }
`

test('normValue: mayusculas, espacios, ceros y hex corto o largo comparan igual', () => {
  assert.equal(normValue('#FFF'), normValue('#ffffff'))
  assert.equal(normValue('rgba(255, 255, 255, 0.70)'), normValue('rgba(255,255,255,.7)'))
  assert.equal(normValue('#0066cc22'), normValue('rgba(0, 102, 204, 0.133)'))
  assert.equal(normValue('rgba(1,2,3,1)'), normValue('#010203'))
  assert.notEqual(normValue('#fff'), normValue('#fffffe'))
})

test('replaceVars sustituye var() con y sin respaldo, anidados, y deja intactos los desconocidos', () => {
  const tokens = new Map([['--a', 'red'], ['--rgb', '1, 2, 3']])
  const fn = (name: string) => (tokens.has(name) ? (tokens.get(name) as string) : null)
  assert.equal(replaceVars('var(--a)', fn), 'red')
  assert.equal(replaceVars('var(--a, blue)', fn), 'red')
  assert.equal(replaceVars('rgba(var(--rgb), 0.5)', fn), 'rgba(1, 2, 3, 0.5)')
  assert.equal(replaceVars('var(--x)', fn), 'var(--x)')
  assert.equal(replaceVars('var(--x, rgba(var(--rgb), 0.5))', fn), 'var(--x, rgba(1, 2, 3, 0.5))')
  assert.equal(replaceVars('somevar(--a)', fn), 'somevar(--a)')
})

test('computedTokens modela la herencia: un var() se resuelve donde se declara', () => {
  const css = `
    .suportum-root { --accent: red; --arg: var(--accent); }
    .suportum-root .theme-x { --accent: blue; }
    .suportum-root .theme-y { --accent: blue; --arg: var(--accent); }
  `
  const parsed = parseCss(css)
  assert.equal(computedTokens(parsed, 'x').get('--arg'), 'red')
  assert.equal(computedTokens(parsed, 'y').get('--arg'), 'blue')
})

test('un token y un override equivalentes al literal original no dan diferencias, en los dos temas', () => {
  const after = `
.suportum-root, .suportum-root .theme-crew-dragon { --color-accent: #4FC3FF; --color-text-on-accent: #000814; --font-ui: system-ui; --rgb-accent: 79, 195, 255; --color-solid: #ffffff; }
.suportum-root .theme-light-clean { --color-accent: #0066cc; --rgb-accent: 79, 195, 255; --color-solid: #ffffff; }
.suportum-root .btn { color: var(--color-solid); background: rgba(var(--rgb-accent), 0.28); border-color: var(--color-accent); }
.suportum-root .theme-crew-dragon { color-scheme: dark; }
`
  for (const theme of ['crew-dragon', 'light-clean']) {
    const r = compareCss(BEFORE, after, theme)
    assert.deepEqual(r.diffs, [], theme)
    assert.ok(r.tokensNew >= 2)
  }
})

test('detecta un valor cambiado, un token base que cambia y una regla que desaparece', () => {
  const changed = BEFORE.replace('0.28', '0.30')
  assert.equal(compareCss(BEFORE, changed, 'crew-dragon').diffs.length, 1)
  const tokenChanged = BEFORE.replace('--color-accent: #4FC3FF', '--color-accent: #4FC3FE')
  assert.ok(compareCss(BEFORE, tokenChanged, 'crew-dragon').diffs.some((d: { kind: string }) => d.kind === 'token'))
  const removed = BEFORE.replace('.suportum-root .btn { color: #fff; background: rgba(79, 195, 255, 0.28); border-color: var(--color-accent); }', '')
  assert.ok(compareCss(BEFORE, removed, 'crew-dragon').diffs.length >= 3)
})

test('un override de tema claro mal convertido se detecta solo en ese tema', () => {
  const wrong = BEFORE.replace('.suportum-root .theme-light-clean .btn { color: #fff; }', '.suportum-root .theme-light-clean .btn { color: #eee; }')
  assert.equal(compareCss(BEFORE, wrong, 'crew-dragon').diffs.length, 0)
  assert.equal(compareCss(BEFORE, wrong, 'light-clean').diffs.length, 1)
})

test('el selector heredado .theme-dark-dragon equivale a .theme-crew-dragon', () => {
  const renamed = BEFORE.replace('.theme-dark-dragon', '.theme-crew-dragon')
  assert.deepEqual(compareCss(BEFORE, renamed, 'crew-dragon').diffs, [])
})

test('--allow-additions acepta reglas nuevas pero no cambios en lo que ya existia', () => {
  const extra = `${BEFORE}\n.suportum-root .nuevo { color: red; }`
  assert.ok(compareCss(BEFORE, extra, 'crew-dragon').diffs.length > 0)
  const ok = compareCss(BEFORE, extra, 'crew-dragon', true)
  assert.deepEqual(ok.diffs, [])
  assert.equal(ok.additions, 1)
  const changed = extra.replace('0.28', '0.30')
  assert.equal(compareCss(BEFORE, changed, 'crew-dragon', true).diffs.length, 1)
})

const baseline = process.env.SUPORTUM_THEME_BASELINE
test('CSS real del paquete contra la linea base (SUPORTUM_THEME_BASELINE)', { skip: baseline ? false : 'sin SUPORTUM_THEME_BASELINE: ver scripts/theme-equivalence.mjs' }, async () => {
  assert.equal(await main(['--baseline', baseline as string, '--allow-additions']), 0)
})
