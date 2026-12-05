// Pruebas de la convencion de `details` de una orden (lib/orderDetails).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  extraDetails,
  formatAmount,
  humanizeKey,
  isOverdue,
  orderProgress,
  readAmount,
  readDueAt,
  readNotes,
  readPriority,
  readReference,
} from '../src/lib/orderDetails.ts'

test('readPriority: solo valores reconocidos', () => {
  assert.equal(readPriority({ priority: 'urgent' }), 'urgent')
  assert.equal(readPriority({ priority: 'low' }), 'low')
  assert.equal(readPriority({ priority: 'critical' }), null)
  assert.equal(readPriority({ priority: 3 }), null)
  assert.equal(readPriority({}), null)
  assert.equal(readPriority(null), null)
  assert.equal(readPriority(undefined), null)
})

test('readAmount: numero finito y moneda en mayusculas', () => {
  assert.deepEqual(readAmount({ amount: 49.9, currency: 'usd' }), { amount: 49.9, currency: 'USD' })
  assert.deepEqual(readAmount({ amount: 0 }), { amount: 0, currency: null })
  assert.equal(readAmount({ amount: '49' }), null)
  assert.equal(readAmount({ amount: Number.NaN }), null)
  assert.equal(readAmount({ amount: Infinity }), null)
  assert.equal(readAmount({ currency: 'USD' }), null)
  assert.deepEqual(readAmount({ amount: 5, currency: 12 }), { amount: 5, currency: null })
})

test('formatAmount: con moneda valida, sin moneda y con codigo invalido sin lanzar', () => {
  assert.match(formatAmount({ amount: 1234.5, currency: 'USD' }, 'en'), /\$1,234\.50/)
  assert.match(formatAmount({ amount: 12, currency: null }, 'en'), /12/)
  assert.equal(formatAmount({ amount: 7, currency: '??' }, 'es'), '7 ??')
})

test('readReference: la propia o los 6 primeros del id', () => {
  assert.equal(readReference({ id: 'abcdef123', details: { reference: ' ORD-1042 ' } }), 'ORD-1042')
  assert.equal(readReference({ id: 'abcdef123', details: {} }), 'ABCDEF')
  assert.equal(readReference({ id: 'abcdef123', details: { reference: 42 } }), 'ABCDEF')
  assert.equal(readReference({ id: 'abcdef123' }), 'ABCDEF')
  assert.equal(readReference({ id: 'abcdef123', details: { reference: '   ' } }), 'ABCDEF')
})

test('readNotes y readDueAt', () => {
  assert.equal(readNotes({ notes: '  hola ' }), 'hola')
  assert.equal(readNotes({ notes: 5 }), null)
  assert.equal(readDueAt({ due_at: '2026-12-01T10:00:00Z' }), '2026-12-01T10:00:00Z')
  assert.equal(readDueAt({ due_at: 'manana' }), null)
  assert.equal(readDueAt({ due_at: 5 }), null)
  assert.equal(readDueAt(null), null)
})

test('isOverdue: vencida solo si no es final y la fecha ya paso', () => {
  const now = new Date('2026-12-01T12:00:00Z').getTime()
  const past = { due_at: '2026-11-30T00:00:00Z' }
  const future = { due_at: '2026-12-05T00:00:00Z' }
  assert.equal(isOverdue({ status: 'pending', details: past }, now), true)
  assert.equal(isOverdue({ status: 'taken', details: past }, now), true)
  assert.equal(isOverdue({ status: 'completed', details: past }, now), false)
  assert.equal(isOverdue({ status: 'cancelled', details: past }, now), false)
  assert.equal(isOverdue({ status: 'pending', details: future }, now), false)
  assert.equal(isOverdue({ status: 'pending', details: {} }, now), false)
  assert.equal(isOverdue({ status: 'pending' }, now), false)
})

test('humanizeKey', () => {
  assert.equal(humanizeKey('device_model'), 'Device model')
  assert.equal(humanizeKey('warehouse-id'), 'Warehouse id')
  assert.equal(humanizeKey('plan'), 'Plan')
  assert.equal(humanizeKey('__'), '__')
})

test('extraDetails: omite reconocidas, internas y vacias; formatea tipos', () => {
  const rows = extraDetails({
    priority: 'high',
    amount: 5,
    currency: 'USD',
    reference: 'ORD-1',
    notes: 'x',
    due_at: '2026-12-01T10:00:00Z',
    _seed: 'orders-v1',
    channel: 'web',
    express: true,
    cold: false,
    items: 3,
    tags: ['a', 'b'],
    empty: '',
    nothing: null,
    device_model: 'X-200',
  }, { yes: 'Si', no: 'No' })
  assert.deepEqual(rows.map((r) => r.key), ['channel', 'express', 'cold', 'items', 'tags', 'device_model'])
  assert.deepEqual(rows.map((r) => r.value), ['web', 'Si', 'No', '3', '["a","b"]', 'X-200'])
  assert.equal(rows[5].label, 'Device model')
})

test('extraDetails: fechas ISO formateadas, textos largos y JSON truncados, nunca lanza', () => {
  const rows = extraDetails({
    shipped_at: '2026-10-21T14:32:00',
    long: 'a'.repeat(500),
    obj: { text: 'b'.repeat(500) },
    inf: Number.POSITIVE_INFINITY,
  })
  assert.equal(rows.find((r) => r.key === 'shipped_at')?.value, '21-10-2026 14:32')
  assert.ok((rows.find((r) => r.key === 'long')?.value.length ?? 0) <= 303)
  assert.ok((rows.find((r) => r.key === 'obj')?.value.length ?? 0) <= 123)
  assert.equal(rows.some((r) => r.key === 'inf'), false)
  assert.deepEqual(extraDetails(null), [])
  assert.deepEqual(extraDetails(undefined), [])
  assert.deepEqual(extraDetails([1, 2] as unknown as Record<string, unknown>), [])
  assert.deepEqual(extraDetails('texto' as unknown as Record<string, unknown>), [])
  const circular: Record<string, unknown> = {}
  circular.self = circular
  assert.deepEqual(extraDetails({ circular }), [])
})

test('orderProgress: pasos hechos, actual y futuros', () => {
  const states = (status: Parameters<typeof orderProgress>[0]) => orderProgress(status, false).steps.map((s) => s.state)
  assert.deepEqual(states('pending'), ['current', 'todo', 'todo', 'todo', 'todo'])
  assert.deepEqual(states('active'), ['done', 'current', 'todo', 'todo', 'todo'])
  assert.deepEqual(states('taken'), ['done', 'done', 'current', 'todo', 'todo'])
  assert.deepEqual(states('completed'), ['done', 'done', 'done', 'done', 'todo'])
  assert.deepEqual(states('settled'), ['done', 'done', 'done', 'done', 'done'])
  assert.equal(orderProgress('active', false).cancelled, false)
})

test('orderProgress: cancelada muestra el tramo recorrido y el final', () => {
  const withAgent = orderProgress('cancelled', true)
  assert.equal(withAgent.cancelled, true)
  assert.deepEqual(withAgent.steps.map((s) => s.id), ['pending', 'active', 'taken'])
  assert.ok(withAgent.steps.every((s) => s.state === 'done'))
  const noAgent = orderProgress('cancelled', false)
  assert.deepEqual(noAgent.steps.map((s) => s.id), ['pending'])
})

test('isOverdue: una fecha limite solo con dia vence al final de ese dia local, no a las 00:00 UTC', () => {
  const details = { due_at: '2026-05-10' }
  const endOfDay = new Date(2026, 4, 10, 23, 59, 59, 999).getTime()
  assert.equal(isOverdue({ status: 'pending', details }, endOfDay), false)
  assert.equal(isOverdue({ status: 'pending', details }, new Date(2026, 4, 10, 12, 0, 0).getTime()), false)
  assert.equal(isOverdue({ status: 'pending', details }, endOfDay + 1), true)
  assert.equal(isOverdue({ status: 'pending', details }, new Date(2026, 4, 11, 0, 0, 1).getTime()), true)
})
