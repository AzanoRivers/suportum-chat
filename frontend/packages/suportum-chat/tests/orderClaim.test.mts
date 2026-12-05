// Pruebas del reclamo de una compra (lib/orderClaim): normalizacion y validacion de lo escrito, clasificacion del fallo y
// textos. Tambien comprueba que los textos existen en los dos idiomas.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  claimFailureKey,
  classifyClaimFailure,
  isValidReference,
  MAX_PAYMENT_ID_CHARS,
  MAX_REFERENCE_CHARS,
  normalizePaymentId,
  normalizeReference,
  retryAfterMinutes,
  validateClaim,
} from '../src/lib/orderClaim.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

test('normalizeReference: mayusculas, sin espacios y con tope de largo', () => {
  assert.equal(normalizeReference(' ord-1a2b 3c4d '), 'ORD-1A2B3C4D')
  assert.equal(normalizeReference('1a2b3c4d'), '1A2B3C4D')
  assert.equal(normalizeReference('x'.repeat(40)).length, MAX_REFERENCE_CHARS)
  assert.equal(normalizeReference(undefined), '')
  assert.equal(normalizeReference(12), '')
})

test('normalizePaymentId: solo recorta los bordes y conserva el resto tal cual', () => {
  assert.equal(normalizePaymentId('  pi_3Nx AbC  '), 'pi_3Nx AbC')
  assert.equal(normalizePaymentId(null), '')
})

test('isValidReference: ORD- mas 8 hex, o 8 hex', () => {
  assert.equal(isValidReference('ORD-1A2B3C4D'), true)
  assert.equal(isValidReference('1A2B3C4D'), true)
  assert.equal(isValidReference('ORD-1A2B3C4'), false)
  assert.equal(isValidReference('ORD-1A2B3C4DE'), false)
  assert.equal(isValidReference('ORD-1A2B3C4G'), false)
  assert.equal(isValidReference('ORD1A2B3C4D'), false)
  assert.equal(isValidReference(''), false)
  // Sin normalizar (minusculas) no vale: se valida siempre sobre lo normalizado.
  assert.equal(isValidReference('ord-1a2b3c4d'), false)
})

test('validateClaim: referencia valida con prefijo y id de pago recortado', () => {
  assert.deepEqual(validateClaim('ord-1a2b3c4d', ' pi_1 '), { ok: true, reference: 'ORD-1A2B3C4D', paymentId: 'pi_1' })
  // Sin prefijo se envia con prefijo.
  assert.deepEqual(validateClaim('1a2b3c4d', 'pi_1'), { ok: true, reference: 'ORD-1A2B3C4D', paymentId: 'pi_1' })
})

test('validateClaim: referencia mal formada o id de pago vacio o demasiado largo', () => {
  assert.deepEqual(validateClaim('nope', 'pi_1'), { ok: false, field: 'reference' })
  assert.deepEqual(validateClaim('', 'pi_1'), { ok: false, field: 'reference' })
  assert.deepEqual(validateClaim('ORD-1A2B3C4D', '   '), { ok: false, field: 'paymentId' })
  assert.deepEqual(validateClaim('ORD-1A2B3C4D', ''), { ok: false, field: 'paymentId' })
  assert.deepEqual(validateClaim('ORD-1A2B3C4D', 'x'.repeat(MAX_PAYMENT_ID_CHARS + 1)), { ok: false, field: 'paymentId' })
  assert.equal(validateClaim('ORD-1A2B3C4D', 'x'.repeat(MAX_PAYMENT_ID_CHARS)).ok, true)
  // Si fallan las dos, se marca primero la referencia.
  assert.deepEqual(validateClaim('', ''), { ok: false, field: 'reference' })
})

test('classifyClaimFailure: 404, 400 y 422 son lo mismo; 429, red y el resto aparte', () => {
  assert.equal(classifyClaimFailure(404), 'notFound')
  assert.equal(classifyClaimFailure(400), 'notFound')
  assert.equal(classifyClaimFailure(422), 'notFound')
  assert.equal(classifyClaimFailure(429), 'rateLimited')
  assert.equal(classifyClaimFailure(0), 'network')
  assert.equal(classifyClaimFailure(500), 'other')
  assert.equal(classifyClaimFailure(403), 'other')
})

test('retryAfterMinutes: hacia arriba, minimo 1, y nulo si no sirve', () => {
  assert.equal(retryAfterMinutes(30), 1)
  assert.equal(retryAfterMinutes(60), 1)
  assert.equal(retryAfterMinutes(61), 2)
  assert.equal(retryAfterMinutes(3600), 60)
  assert.equal(retryAfterMinutes(undefined), null)
  assert.equal(retryAfterMinutes(0), null)
  assert.equal(retryAfterMinutes(-5), null)
  assert.equal(retryAfterMinutes(Number.NaN), null)
})

test('claimFailureKey: todos los fallos de datos comparten un solo mensaje', () => {
  assert.equal(claimFailureKey('notFound', null), 'orders.claim.notFound')
  assert.equal(claimFailureKey('rateLimited', null), 'orders.claim.rateLimited')
  assert.equal(claimFailureKey('rateLimited', 5), 'orders.claim.rateLimitedIn')
  assert.equal(claimFailureKey('network', null), 'errors.NETWORK_ERROR')
  assert.equal(claimFailureKey('other', null), 'errors.INTERNAL_ERROR')
})

// Busca una clave con puntos dentro de un diccionario anidado.
function lookup(dict: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), dict)
}

test('los textos del reclamo existen en espanol e ingles, sin em dash, y el de red y error general tambien', () => {
  const keys = [
    'orders.claim.open', 'orders.claim.title', 'orders.claim.body', 'orders.claim.reference', 'orders.claim.paymentId',
    'orders.claim.email', 'orders.claim.emailNote', 'orders.claim.submit', 'orders.claim.sending',
    'orders.claim.referenceInvalid', 'orders.claim.paymentIdInvalid', 'orders.claim.notFound', 'orders.claim.rateLimited',
    'orders.claim.rateLimitedIn', 'orders.claim.done', 'orders.emptyClientHint', 'orders.refreshing',
    'errors.NETWORK_ERROR', 'errors.INTERNAL_ERROR',
  ]
  for (const dict of [es, en]) {
    for (const key of keys) {
      const text = lookup(dict, key)
      assert.equal(typeof text, 'string', key)
      assert.ok((text as string).length > 0, key)
      assert.ok(!(text as string).includes(String.fromCharCode(0x2014)), key)
    }
    assert.ok((lookup(dict, 'orders.claim.rateLimitedIn') as string).includes('{n}'))
  }
})
