// Contraste de los 8 temas de Cartum (f42, umbrales de los oscuros subidos en f43), calculo WCAG sobre los valores resueltos de cada
// archivo de tema. Crew Dragon y Light Clean no entran: no cambian (f35) y sus paletas son anteriores a estos umbrales.
//
// Los 6 oscuros (dark, cyber-soft, dusk, matrix, cyber-human, stranger-things) cumplen los umbrales de f43 sin excepciones: para eso
// se aclararon sus fondos y se ajusto lo que hiciera falta en el mismo matiz. Los 3 claros (light y le-art, mas light-clean fuera de
// esta prueba) conservan los umbrales de f42 y la lista CARTUM_EXCEPTIONS: colores ENTREGADOS por Cartum que no llegan y no se alteran.
// La prueba falla si algo por debajo del umbral no esta en la lista, si una excepcion ya no hace falta y si aparece una de un tema oscuro.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { THEME_IDS } from '../src/lib/themes.ts'
import { contrastRatio } from '../src/lib/noteColor.ts'
import { asHex, compositeOver, deltaE, resolveToken, themeTokens } from './helpers/themeCss.mts'

const CARTUM_THEMES = THEME_IDS.filter((id) => id !== 'crew-dragon' && id !== 'light-clean')
const LIGHT_THEMES: readonly string[] = ['light', 'le-art']
const DARK_THEMES = CARTUM_THEMES.filter((id) => !LIGHT_THEMES.includes(id))

// Umbrales de los claros (f42)
const LIGHT_TEXT_MIN = 4.5
const LIGHT_ACCENT_MIN = 3
// Umbrales de los oscuros (f43)
const TEXT_PRIMARY_MIN = 7
const TEXT_SOFT_MIN = 4.5
const ACCENT_BG_MIN = 3.5
const ACCENT_SURFACE_MIN = 3
const ON_COLOR_MIN = 4.5
const STATE_MIN = 3
/** Distancia CIE76 minima entre dos estados del mismo tema para tenerlos por distintos. */
const STATE_DISTINCT_MIN = 15

const STATES = ['pending', 'active', 'taken', 'completed', 'cancelled', 'priority', 'refund', 'closed', 'settled'] as const
const PAY = ['paid', 'partial', 'voided', 'underpaid', 'overpaid', 'held'] as const

/** `tema:comprobacion` a la razon. Solo temas claros: todos son colores de Cartum que no llegan al umbral (no se alteran). */
const CARTUM_EXCEPTIONS: Record<string, string> = {
  // primary #6366f1 con el casi negro del tema: 4.4995, a 0.0005 del 4.5 (el blanco da 4.47)
  'light:on-accent': 'color de Cartum (primary #6366f1)',
  // warning #f59e0b y success #22c55e de Le'Art sobre su superficie casi blanca #fdfbff
  'le-art:state:pending': 'color de Cartum (warning #f59e0b)',
  'le-art:state:completed': 'color de Cartum (success #22c55e)',
}

function value(id: string, name: string): string {
  const hex = asHex(resolveToken(themeTokens(id), name))
  assert.ok(hex, `${id}: ${name} no resuelve a un hex`)
  return hex
}

/** Color de un token rgba(r, g, b, a) compuesto sobre un fondo opaco. */
function composite(id: string, name: string, backdrop: string): string {
  const hex = compositeOver(resolveToken(themeTokens(id), name), backdrop)
  assert.ok(hex, `${id}: ${name} no es un rgba simple`)
  return hex
}

/** Comprobaciones que fallan por tema (clave `tema:comprobacion`) con su razon de contraste, para comparar con las excepciones. */
function failures(): Map<string, string> {
  const out = new Map<string, string>()
  const check = (key: string, ratio: number, min: number) => { if (ratio < min) out.set(key, `${ratio.toFixed(4)} < ${min}`) }
  for (const id of CARTUM_THEMES) {
    const light = LIGHT_THEMES.includes(id)
    const bg = value(id, '--color-bg-base')
    const surface = value(id, '--color-bg-surface')
    const elevated = value(id, '--color-bg-elevated')
    const text = value(id, '--color-text-primary')
    const accent = value(id, '--color-accent')
    const textMin = light ? LIGHT_TEXT_MIN : TEXT_PRIMARY_MIN
    check(`${id}:text-bg`, contrastRatio(text, bg), textMin)
    check(`${id}:text-surface`, contrastRatio(text, surface), textMin)
    check(`${id}:text-elevated`, contrastRatio(text, elevated), textMin)
    check(`${id}:accent-bg`, contrastRatio(accent, bg), light ? LIGHT_ACCENT_MIN : ACCENT_BG_MIN)
    if (!light) {
      check(`${id}:accent-surface`, contrastRatio(accent, surface), ACCENT_SURFACE_MIN)
      for (const [label, backdrop] of [['surface', surface], ['elevated', elevated]] as const) {
        check(`${id}:secondary-${label}`, contrastRatio(composite(id, '--color-text-secondary', backdrop), backdrop), TEXT_SOFT_MIN)
        check(`${id}:muted-${label}`, contrastRatio(value(id, '--color-text-muted'), backdrop), TEXT_SOFT_MIN)
      }
      check(`${id}:label-surface`, contrastRatio(value(id, '--color-text-label'), surface), TEXT_SOFT_MIN)
    }
    check(`${id}:on-accent`, contrastRatio(value(id, '--color-text-on-accent'), accent), ON_COLOR_MIN)
    check(`${id}:on-danger`, contrastRatio(value(id, '--color-text-on-danger'), value(id, '--color-status-cancelled')), ON_COLOR_MIN)
    for (const s of STATES) check(`${id}:state:${s}`, contrastRatio(value(id, `--color-status-${s}`), surface), STATE_MIN)
    for (const p of PAY) check(`${id}:pay:${p}`, contrastRatio(value(id, `--color-pay-${p}`), surface), STATE_MIN)
  }
  return out
}

test('los 6 temas oscuros cumplen los umbrales de f43 y los claros los de f42, salvo las excepciones documentadas de colores de Cartum', () => {
  const failed = failures()
  const unexpected = [...failed].filter(([key]) => !(key in CARTUM_EXCEPTIONS)).map(([key, why]) => `${key} (${why})`)
  assert.deepEqual(unexpected, [], 'contraste por debajo del umbral sin excepcion de Cartum')
})

test('la lista de excepciones no tiene entradas viejas, es solo de temas claros y cada una dice que es un color de Cartum', () => {
  const failed = failures()
  assert.deepEqual([...DARK_THEMES].sort(), ['cyber-human', 'cyber-soft', 'dark', 'dusk', 'matrix', 'stranger-things'])
  for (const [key, reason] of Object.entries(CARTUM_EXCEPTIONS)) {
    assert.ok(failed.has(key), `${key} ya cumple el umbral: quitar la excepcion`)
    assert.match(reason, /^color de Cartum/)
    assert.ok(LIGHT_THEMES.includes(key.split(':')[0]), `${key}: los temas oscuros no admiten excepciones (f43)`)
  }
})

test('el texto principal de los oscuros llega a 7 sobre bg, surface y elevated, y sobre el acento el texto llega a 4.5', () => {
  for (const id of DARK_THEMES) {
    const text = value(id, '--color-text-primary')
    for (const name of ['--color-bg-base', '--color-bg-surface', '--color-bg-elevated']) {
      assert.ok(contrastRatio(text, value(id, name)) >= TEXT_PRIMARY_MIN, `${id}: texto sobre ${name}`)
    }
    assert.ok(contrastRatio(value(id, '--color-text-on-accent'), value(id, '--color-accent')) >= ON_COLOR_MIN, `${id}: texto sobre el acento`)
  }
})

test('los estados de la orden son distintos entre si en cada tema (hex distinto y tono separado)', () => {
  for (const id of CARTUM_THEMES) {
    const colors = STATES.map((s) => [s, value(id, `--color-status-${s}`)] as const)
    assert.equal(new Set(colors.map(([, c]) => c)).size, colors.length, `${id}: hay dos estados con el mismo hex`)
    for (let i = 0; i < colors.length; i++) {
      for (let j = i + 1; j < colors.length; j++) {
        const d = deltaE(colors[i][1], colors[j][1])
        assert.ok(d >= STATE_DISTINCT_MIN, `${id}: ${colors[i][0]} y ${colors[j][0]} se parecen demasiado (${d.toFixed(1)})`)
      }
    }
  }
})

test('los estados de pago son distintos entre si en cada tema', () => {
  for (const id of CARTUM_THEMES) {
    const colors = PAY.map((p) => [p, value(id, `--color-pay-${p}`)] as const)
    for (let i = 0; i < colors.length; i++) {
      for (let j = i + 1; j < colors.length; j++) {
        const d = deltaE(colors[i][1], colors[j][1])
        assert.ok(d >= STATE_DISTINCT_MIN, `${id}: pago ${colors[i][0]} y ${colors[j][0]} se parecen demasiado (${d.toFixed(1)})`)
      }
    }
  }
})
