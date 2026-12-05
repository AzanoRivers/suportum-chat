import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ESTIMATE_SHORTCUTS,
  EXTRA_LABEL_MAX,
  EXTRA_MAX_ITEMS,
  EXTRA_VALUE_MAX,
  canAddRow,
  draftFromItems,
  estimateInRange,
  estimateRemaining,
  estimateText,
  fromLocalInput,
  isLate,
  paymentStateParam,
  readEstimatedAt,
  readExtraDetails,
  readPaymentState,
  sameExtraDetails,
  shortcutEstimate,
  toLocalInput,
  validateExtraDraft,
} from '../src/lib/orderExecution.ts'
import { appliedOrderFilterCount, hasNonStatusFilters, ORDER_SORT_FIELDS } from '../src/lib/orderView.ts'
import { buildOrderQuery, type OrderQueryView } from '../src/lib/orderQuery.ts'

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0)
const HOUR = 3_600_000
const DAY = 24 * HOUR
const tr = (key: string): string => key

test('atajos: 2 horas, 1 dia, 3 dias, 1 semana desde ahora', () => {
  assert.deepEqual(ESTIMATE_SHORTCUTS.map((s) => s.id), ['h2', 'd1', 'd3', 'w1'])
  assert.equal(new Date(shortcutEstimate('h2', NOW)).getTime(), NOW + 2 * HOUR)
  assert.equal(new Date(shortcutEstimate('d1', NOW)).getTime(), NOW + DAY)
  assert.equal(new Date(shortcutEstimate('d3', NOW)).getTime(), NOW + 3 * DAY)
  assert.equal(new Date(shortcutEstimate('w1', NOW)).getTime(), NOW + 7 * DAY)
})

test('readEstimatedAt: solo fechas validas', () => {
  assert.equal(readEstimatedAt({ estimated_at: '2026-12-05T10:00:00Z' }), '2026-12-05T10:00:00Z')
  assert.equal(readEstimatedAt({ estimated_at: '  2026-12-05T10:00:00Z ' }), '2026-12-05T10:00:00Z')
  assert.equal(readEstimatedAt({ estimated_at: null }), null)
  assert.equal(readEstimatedAt({ estimated_at: '' }), null)
  assert.equal(readEstimatedAt({ estimated_at: 'manana' }), null)
  assert.equal(readEstimatedAt({ estimated_at: 123 }), null)
  assert.equal(readEstimatedAt({}), null)
})

test('isLate: pasada y sin terminar; distinta de la fecha limite', () => {
  const past = new Date(NOW - HOUR).toISOString()
  const future = new Date(NOW + HOUR).toISOString()
  assert.equal(isLate({ status: 'active', estimated_at: past }, NOW), true)
  assert.equal(isLate({ status: 'pending', estimated_at: past }, NOW), true)
  assert.equal(isLate({ status: 'active', estimated_at: future }, NOW), false)
  assert.equal(isLate({ status: 'completed', estimated_at: past }, NOW), false)
  assert.equal(isLate({ status: 'cancelled', estimated_at: past }, NOW), false)
  assert.equal(isLate({ status: 'active', estimated_at: null }, NOW), false)
  assert.equal(isLate({ status: 'active' }, NOW), false)
  assert.equal(isLate({ status: 'active', estimated_at: 'x' }, NOW), false)
})

test('estimateRemaining: unidad mas grande y sentido', () => {
  const at = (ms: number) => new Date(NOW + ms).toISOString()
  assert.deepEqual(estimateRemaining(at(30_000), NOW), { past: false, unit: 'now', n: 0 })
  assert.deepEqual(estimateRemaining(at(5 * 60_000), NOW), { past: false, unit: 'minutes', n: 5 })
  assert.deepEqual(estimateRemaining(at(3 * HOUR + 10), NOW), { past: false, unit: 'hours', n: 3 })
  assert.deepEqual(estimateRemaining(at(2 * DAY + HOUR), NOW), { past: false, unit: 'days', n: 2 })
  assert.deepEqual(estimateRemaining(at(-2 * HOUR - 5), NOW), { past: true, unit: 'hours', n: 2 })
  assert.deepEqual(estimateRemaining(at(-40 * DAY), NOW), { past: true, unit: 'days', n: 40 })
  assert.equal(estimateRemaining('nope', NOW), null)
})

test('estimateText: claves de i18n y reemplazo de {n}', () => {
  const t = (key: string) => (key === 'orders.estimate.in.hours' ? 'In {n} h' : key)
  assert.equal(estimateText(new Date(NOW + 3 * HOUR + 5).toISOString(), NOW, t), 'In 3 h')
  assert.equal(estimateText(new Date(NOW + 1000).toISOString(), NOW, tr), 'orders.estimate.now')
  assert.equal(estimateText(new Date(NOW - 5 * 60_000).toISOString(), NOW, tr), 'orders.estimate.ago.minutes')
  assert.equal(estimateText('nope', NOW, tr), '')
})

test('estimateInRange: desde hace 1 dia hasta 2 anos', () => {
  assert.equal(estimateInRange(NOW, NOW), true)
  assert.equal(estimateInRange(NOW - DAY, NOW), true)
  assert.equal(estimateInRange(NOW - DAY - 1, NOW), false)
  assert.equal(estimateInRange(NOW + 2 * 365 * DAY, NOW), true)
  assert.equal(estimateInRange(NOW + 2 * 365 * DAY + 1, NOW), false)
  assert.equal(estimateInRange(Number.NaN, NOW), false)
})

test('datetime-local: ida y vuelta sin perder el minuto', () => {
  const local = toLocalInput('2026-12-05T10:30:00Z')
  assert.match(local, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  assert.equal(new Date(fromLocalInput(local) ?? '').toISOString(), '2026-12-05T10:30:00.000Z')
  assert.equal(toLocalInput(null), '')
  assert.equal(toLocalInput('nope'), '')
  assert.equal(fromLocalInput(''), null)
  assert.equal(fromLocalInput('2026-12-05'), null)
  assert.equal(fromLocalInput('2026-13-45T99:99'), null)
})

test('estado de pago: solo valores conocidos; editables solo anulado y retenido', () => {
  assert.equal(readPaymentState({ payment_state: 'paid' }), 'paid')
  assert.equal(readPaymentState({ payment_state: 'held' }), 'held')
  assert.equal(readPaymentState({ payment_state: 'refunded' }), null)
  assert.equal(readPaymentState({ payment_state: null }), null)
  assert.equal(readPaymentState({}), null)
})

test('paymentStateParam: orden canonico, sin repetidos ni desconocidos, none permitido', () => {
  assert.equal(paymentStateParam([]), '')
  assert.equal(paymentStateParam(['held', 'paid']), 'paid,held')
  assert.equal(paymentStateParam(['none', 'voided', 'voided', 'x']), 'voided,none')
  assert.equal(paymentStateParam(['none']), 'none')
})

test('readExtraDetails: lectura defensiva', () => {
  assert.deepEqual(readExtraDetails(undefined), [])
  assert.deepEqual(readExtraDetails('x'), [])
  assert.deepEqual(readExtraDetails({ label: 'a' }), [])
  assert.deepEqual(
    readExtraDetails([
      { label: 'Color', value: 'Rojo' },
      { label: '  ', value: 'sin etiqueta' },
      { label: 5, value: 'x' },
      null,
      [],
      'texto',
      { label: 'Solo etiqueta' },
      { label: 'Num', value: 7 },
    ]),
    [
      { label: 'Color', value: 'Rojo' },
      { label: 'Solo etiqueta', value: '' },
      { label: 'Num', value: '' },
    ],
  )
})

test('readExtraDetails: recorta largos y cantidad; el HTML queda como texto', () => {
  const long = readExtraDetails([{ label: 'a'.repeat(100), value: 'b'.repeat(900) }])
  assert.equal(long[0].label.length, EXTRA_LABEL_MAX)
  assert.equal(long[0].value.length, EXTRA_VALUE_MAX)
  const many = readExtraDetails(Array.from({ length: 30 }, (_, i) => ({ label: `L${i}`, value: '' })))
  assert.equal(many.length, EXTRA_MAX_ITEMS)
  assert.equal(readExtraDetails([{ label: '<b>x</b>', value: '<script>' }])[0].value, '<script>')
})

test('validateExtraDraft: limpia, descarta vacias y valida limites', () => {
  assert.deepEqual(validateExtraDraft([]), { ok: true, items: [] })
  assert.deepEqual(
    validateExtraDraft([
      { label: '  Color ', value: 'Rojo' },
      { label: '', value: '' },
      { label: 'Nota', value: '' },
    ]),
    { ok: true, items: [{ label: 'Color', value: 'Rojo' }, { label: 'Nota', value: '' }] },
  )
  assert.deepEqual(validateExtraDraft([{ label: 'ok', value: '' }, { label: ' ', value: 'valor' }]), {
    ok: false,
    error: 'labelRequired',
    row: 1,
  })
  assert.deepEqual(validateExtraDraft([{ label: 'a'.repeat(61), value: '' }]), { ok: false, error: 'labelTooLong', row: 0 })
  assert.deepEqual(validateExtraDraft([{ label: 'a', value: 'b'.repeat(501) }]), { ok: false, error: 'valueTooLong', row: 0 })
  assert.equal(validateExtraDraft([{ label: 'a'.repeat(60), value: 'b'.repeat(500) }]).ok, true)
  const rows = Array.from({ length: 21 }, (_, i) => ({ label: `L${i}`, value: '' }))
  const res = validateExtraDraft(rows)
  assert.equal(res.ok, false)
  assert.equal(res.ok === false && res.error, 'tooMany')
  assert.equal(validateExtraDraft(rows.slice(0, 20)).ok, true)
})

test('borrador: llaves estables, igualdad y tope de filas', () => {
  const items = [{ label: 'a', value: '1' }, { label: 'b', value: '2' }]
  assert.deepEqual(draftFromItems(items, 5).map((r) => r.key), [5, 6])
  assert.equal(sameExtraDetails(items, [{ label: 'a', value: '1' }, { label: 'b', value: '2' }]), true)
  assert.equal(sameExtraDetails(items, [items[1], items[0]]), false)
  assert.equal(sameExtraDetails(items, items.slice(0, 1)), false)
  assert.equal(canAddRow(19), true)
  assert.equal(canAddRow(20), false)
})

const baseView: OrderQueryView = {
  statuses: [],
  types: [],
  priority: 'all',
  assignment: 'all',
  source: 'all',
  search: '',
  sortField: 'activity',
  sortDirection: 'desc',
  page: 1,
  pageSize: 20,
}

test('orderQuery: payment_state solo para staff, canonico, y sort=estimated', () => {
  assert.equal(buildOrderQuery(baseView, true).get('payment_state'), null)
  assert.equal(buildOrderQuery({ ...baseView, paymentStates: ['held', 'none', 'paid'] }, true).get('payment_state'), 'paid,held,none')
  assert.equal(buildOrderQuery({ ...baseView, paymentStates: ['none'] }, true).get('payment_state'), 'none')
  assert.equal(buildOrderQuery({ ...baseView, paymentStates: ['paid'] }, false).get('payment_state'), null)
  assert.equal(buildOrderQuery({ ...baseView, sortField: 'estimated', sortDirection: 'asc' }, false).get('sort'), 'estimated')
  assert.ok(ORDER_SORT_FIELDS.includes('estimated'))
})

test('filtros: el pago cuenta como un grupo solo para staff', () => {
  const none = { statuses: [], types: [], priority: 'all' as const, assignment: 'all' as const }
  assert.equal(appliedOrderFilterCount({ ...none, paymentStates: ['paid', 'held'] }), 1)
  assert.equal(appliedOrderFilterCount({ ...none, paymentStates: ['paid'] }, false), 0)
  assert.equal(appliedOrderFilterCount({ ...none, paymentStates: [] }), 0)
  const view = { types: [], priority: 'all' as const, assignment: 'all' as const, source: 'all' as const, search: '' }
  assert.equal(hasNonStatusFilters({ ...view, paymentStates: ['none'] }, true), true)
  assert.equal(hasNonStatusFilters({ ...view, paymentStates: ['none'] }, false), false)
})
