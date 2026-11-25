// Prueba de CONSUMIDOR (scripts/consumer-smoke.mjs): empaca el paquete y lo usa desde un proyecto Vite + React aparte. Se omite sin dist
// (con aviso visible) o sin Chrome. La logica de decision (`evaluateConsumer`) se prueba siempre, con medidas sinteticas.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { warnIfDistMissing } from './helpers/distWarning.mts'
import { evaluateConsumer, findChrome, hasDist, runConsumerSmoke } from '../scripts/consumer-smoke.mjs'

const good = { hostFound: true, shadowOpen: true, cssInShadow: true, cssInDocument: 0, loginShown: true, panel: '1,2,3,4', buttonColor: 'rgb(1, 2, 3)', typed: 'a b/c', hostileKeyCalls: 0, errors: [] as string[] }
const published = ['README.md', 'dist', 'package.json']

test('evaluateConsumer: medidas correctas pasan todos los checks', () => {
  const checks = evaluateConsumer(good, good, published)
  assert.equal(checks.length, 8)
  assert.ok(checks.every((c: { ok: boolean }) => c.ok), JSON.stringify(checks.filter((c: { ok: boolean }) => !c.ok)))
})

test('evaluateConsumer: cada fallo se detecta por separado', () => {
  const failing = (patch: object, which: string, pub = published) => {
    const checks = evaluateConsumer({ ...good, ...patch }, good, pub)
    assert.equal(checks.find((c: { id: string }) => c.id === which)?.ok, false, which)
  }
  failing({ shadowOpen: false }, 'host-open-shadow')
  failing({ cssInShadow: false }, 'css-inside-shadow')
  failing({ cssInDocument: 3 }, 'css-inside-shadow')
  failing({ loginShown: false }, 'login-shown')
  failing({ panel: '9,9,9,9' }, 'same-geometry')
  failing({ buttonColor: 'red' }, 'same-button-color')
  failing({ typed: 'abc' }, 'typing')
  failing({ errors: ['console.error: x'] }, 'no-console-errors')
  failing({}, 'package-contents', ['README.md', 'dist', 'package.json', 'src'])
})

const skip = warnIfDistMissing('consumerSmoke.test.mts', !hasDist()) ? 'dist/ no existe: ejecutar pnpm test:full (o pnpm build)' : findChrome() ? false : 'no hay Chrome (define CHROME_PATH)'

test('el paquete empacado funciona desde un proyecto consumidor aparte (pnpm smoke:consumer)', { skip, timeout: 240000 }, async () => {
  const r = await runConsumerSmoke()
  assert.equal(r.error, null, String(r.error))
  assert.deepEqual(r.checks.filter((c: { ok: boolean }) => !c.ok), [])
  assert.equal(r.portsFree, true)
})
