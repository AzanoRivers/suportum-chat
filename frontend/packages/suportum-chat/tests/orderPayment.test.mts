// Pruebas de las ordenes que llegan por pago: lectura defensiva de `payment` e `items` (lib/orderDetails) y opciones de
// origen (lib/orderView). La busqueda y el filtro por origen los hace el servidor.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  extraDetails,
  isGuestOrder,
  isPaid,
  readExternalText,
  readItems,
  readPayment,
  readSource,
} from '../src/lib/orderDetails.ts'
import {
  appliedOrderFilterCount,
  DEFAULT_SOURCE_FILTER,
  SOURCE_FILTERS,
} from '../src/lib/orderView.ts'

test('readPayment: campos de texto y ausencia', () => {
  assert.deepEqual(
    readPayment({ payment: { provider: 'stripe', id: 'ch_1', status: 'paid' } }),
    { provider: 'stripe', id: 'ch_1', status: 'paid' },
  )
  assert.deepEqual(readPayment({ payment: { status: 'paid' } }), { provider: null, id: null, status: 'paid' })
  assert.equal(readPayment({}), null)
  assert.equal(readPayment(null), null)
  assert.equal(readPayment({ payment: {} }), null)
})

test('readPayment: tipos inesperados se ignoran sin lanzar', () => {
  assert.equal(readPayment({ payment: 'paid' }), null)
  assert.equal(readPayment({ payment: ['paid'] }), null)
  assert.equal(readPayment({ payment: 7 }), null)
  assert.deepEqual(
    readPayment({ payment: { provider: 5, id: { a: 1 }, status: 'paid' } }),
    { provider: null, id: null, status: 'paid' },
  )
})

test('isPaid: solo status paid (sin distinguir mayusculas)', () => {
  assert.equal(isPaid({ payment: { status: 'paid' } }), true)
  assert.equal(isPaid({ payment: { status: 'PAID' } }), true)
  assert.equal(isPaid({ payment: { status: 'pending' } }), false)
  assert.equal(isPaid({ payment: { status: true } }), false)
  assert.equal(isPaid({}), false)
})

test('readItems: lista valida con campos opcionales', () => {
  const items = readItems({ items: [{ sku: 'A1', name: 'Camisa', quantity: 2, unit_amount: 19.9 }, { name: 'Solo nombre' }, { sku: 'S' }] })
  assert.deepEqual(items, [
    { sku: 'A1', name: 'Camisa', quantity: 2, unitAmount: 19.9 },
    { sku: null, name: 'Solo nombre', quantity: null, unitAmount: null },
    { sku: 'S', name: null, quantity: null, unitAmount: null },
  ])
})

test('readItems: lo inesperado se ignora y nunca lanza', () => {
  assert.deepEqual(readItems({}), [])
  assert.deepEqual(readItems(null), [])
  assert.deepEqual(readItems({ items: 'x' }), [])
  assert.deepEqual(readItems({ items: { sku: 'a' } }), [])
  assert.deepEqual(readItems({ items: [null, 3, 'a', [], {}, { sku: '', name: '  ' }] }), [])
  assert.deepEqual(
    readItems({ items: [{ name: 'X', quantity: '2', unit_amount: Number.NaN }, { name: 'Y', quantity: Infinity }] }),
    [
      { sku: null, name: 'X', quantity: null, unitAmount: null },
      { sku: null, name: 'Y', quantity: null, unitAmount: null },
    ],
  )
})

test('readItems: tope de 50 elementos', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ name: `n${i}` }))
  assert.equal(readItems({ items: many }).length, 50)
})

test('payment e items no se repiten en los detalles extra', () => {
  const extras = extraDetails({ payment: { status: 'paid' }, items: [{ name: 'a' }], server: 'EU' })
  assert.deepEqual(extras.map((e) => e.key), ['server'])
})

test('readSource e isGuestOrder son defensivos', () => {
  assert.equal(readSource({ source: 'api' }), 'api')
  assert.equal(readSource({ source: 'chat' }), 'chat')
  assert.equal(readSource({ source: 'otro' }), 'chat')
  assert.equal(readSource({}), 'chat')
  assert.equal(isGuestOrder({ client_id: null }), true)
  assert.equal(isGuestOrder({ client_id: 'u1' }), false)
  assert.equal(isGuestOrder({}), false)
})

test('readExternalText: recorta y rechaza lo que no es texto', () => {
  assert.equal(readExternalText('  ana@correo.com '), 'ana@correo.com')
  assert.equal(readExternalText(''), null)
  assert.equal(readExternalText(42), null)
  assert.equal(readExternalText(null), null)
  assert.equal(readExternalText('x'.repeat(400), 10), 'xxxxxxxxxx...')
})

test('opciones de origen: todas, chat y web, y el defecto es todas', () => {
  assert.deepEqual([...SOURCE_FILTERS], ['all', 'chat', 'api'])
  assert.equal(DEFAULT_SOURCE_FILTER, 'all')
})

test('appliedOrderFilterCount: el origen cuenta solo para staff', () => {
  const base = { statuses: [], types: [], priority: 'all' as const, assignment: 'all' as const }
  assert.equal(appliedOrderFilterCount({ ...base, source: 'api' }), 1)
  assert.equal(appliedOrderFilterCount({ ...base, source: 'api' }, false), 0)
  assert.equal(appliedOrderFilterCount({ ...base, source: 'all' }), 0)
  assert.equal(appliedOrderFilterCount(base), 0)
})
