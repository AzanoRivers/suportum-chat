// Contraste de los 8 temas de Cartum (f42), calculo WCAG sobre los valores resueltos de cada archivo de tema.
// Crew Dragon y Light Clean no entran: no cambian (f35) y sus paletas son anteriores a estos umbrales.
//
// Si un color ENTREGADO por Cartum no llega al umbral, no se cambia: queda como excepcion explicita en CARTUM_EXCEPTIONS con su razon.
// La prueba falla si algo por debajo del umbral no esta en la lista, y tambien si una excepcion ya no hace falta (lista sin entradas viejas).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { THEME_IDS } from '../src/lib/themes.ts'
import { contrastRatio } from '../src/lib/noteColor.ts'
import { asHex, deltaE, resolveToken, themeTokens } from './helpers/themeCss.mts'

const CARTUM_THEMES = THEME_IDS.filter((id) => id !== 'crew-dragon' && id !== 'light-clean')
const TEXT_MIN = 4.5
const ACCENT_MIN = 3
const STATE_MIN = 3
/** Distancia CIE76 minima entre dos estados del mismo tema para tenerlos por distintos. */
const STATE_DISTINCT_MIN = 15

const STATES = ['pending', 'active', 'taken', 'completed', 'cancelled', 'priority', 'refund', 'closed', 'settled'] as const
const PAY = ['paid', 'partial', 'voided', 'underpaid', 'overpaid', 'held'] as const

/** `tema:comprobacion` a la razon. Todos son colores de Cartum que no llegan al umbral (no se alteran). */
const CARTUM_EXCEPTIONS: Record<string, string> = {
  // primary #6366f1 con el casi negro del tema: 4.4995, a 0.0005 del 4.5 (el blanco da 4.47)
  'dark:on-accent': 'color de Cartum (primary #6366f1)',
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

/** Comprobaciones que fallan por tema (clave `tema:comprobacion`) con su razon de contraste, para comparar con las excepciones. */
function failures(): Map<string, string> {
  const out = new Map<string, string>()
  const check = (key: string, ratio: number, min: number) => { if (ratio < min) out.set(key, `${ratio.toFixed(4)} < ${min}`) }
  for (const id of CARTUM_THEMES) {
    const bg = value(id, '--color-bg-base')
    const surface = value(id, '--color-bg-surface')
    const elevated = value(id, '--color-bg-elevated')
    const text = value(id, '--color-text-primary')
    const accent = value(id, '--color-accent')
    check(`${id}:text-bg`, contrastRatio(text, bg), TEXT_MIN)
    check(`${id}:text-surface`, contrastRatio(text, surface), TEXT_MIN)
    check(`${id}:text-elevated`, contrastRatio(text, elevated), TEXT_MIN)
    check(`${id}:accent-bg`, contrastRatio(accent, bg), ACCENT_MIN)
    check(`${id}:on-accent`, contrastRatio(value(id, '--color-text-on-accent'), accent), TEXT_MIN)
    check(`${id}:on-danger`, contrastRatio(value(id, '--color-text-on-danger'), value(id, '--color-status-cancelled')), TEXT_MIN)
    for (const s of STATES) check(`${id}:state:${s}`, contrastRatio(value(id, `--color-status-${s}`), surface), STATE_MIN)
    for (const p of PAY) check(`${id}:pay:${p}`, contrastRatio(value(id, `--color-pay-${p}`), surface), STATE_MIN)
  }
  return out
}

test('los 8 temas de Cartum cumplen el contraste, salvo las excepciones documentadas de colores de Cartum', () => {
  const failed = failures()
  const unexpected = [...failed].filter(([key]) => !(key in CARTUM_EXCEPTIONS)).map(([key, why]) => `${key} (${why})`)
  assert.deepEqual(unexpected, [], 'contraste por debajo del umbral sin excepcion de Cartum')
})

test('la lista de excepciones no tiene entradas viejas y cada una dice que es un color de Cartum', () => {
  const failed = failures()
  for (const [key, reason] of Object.entries(CARTUM_EXCEPTIONS)) {
    assert.ok(failed.has(key), `${key} ya cumple el umbral: quitar la excepcion`)
    assert.match(reason, /^color de Cartum/)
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
