// Pruebas de la logica pura de la lista de Ordenes (lib/orderView).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appliedOrderFilterCount,
  buildOrderSearchIndex,
  countByStatus,
  DEFAULT_ORDER_STATUSES,
  filterOrders,
  searchOrders,
  sortOrders,
  typesOf,
  type OrderFilterState,
} from '../src/lib/orderView.ts'
import type { Order } from '../src/store/orderStore.ts'

function order(id: string, over: Partial<Order> = {}): Order {
  return {
    id,
    project_id: 'p1',
    status: 'pending',
    type: 'purchase',
    title: `Orden ${id}`,
    client_id: 'c1',
    client_name: 'Ana',
    agent_id: null,
    agent_name: null,
    details: {},
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-01T10:00:00Z',
    ...over,
  }
}

const none: OrderFilterState = { statuses: [], types: [], priority: 'all', assignment: 'all' }
const ids = (list: readonly Order[]) => list.map((o) => o.id)

test('filterOrders: sin filtros devuelve todo (copia)', () => {
  const list = [order('a'), order('b')]
  const out = filterOrders(list, none, null)
  assert.deepEqual(ids(out), ['a', 'b'])
  assert.notEqual(out, list)
})

test('filterOrders: estado y tipo', () => {
  const list = [order('a', { status: 'taken' }), order('b', { status: 'completed' }), order('c', { type: 'repair' })]
  assert.deepEqual(ids(filterOrders(list, { ...none, statuses: ['taken', 'completed'] }, null)), ['a', 'b'])
  assert.deepEqual(ids(filterOrders(list, { ...none, types: ['repair'] }, null)), ['c'])
  assert.deepEqual(ids(filterOrders(list, { ...none, statuses: [...DEFAULT_ORDER_STATUSES] }, null)), ['a', 'c'])
})

test('filterOrders: prioridad (sin prioridad cuenta como normal)', () => {
  const list = [order('a', { details: { priority: 'urgent' } }), order('b'), order('c', { details: { priority: 'low' } })]
  assert.deepEqual(ids(filterOrders(list, { ...none, priority: 'urgent' }, null)), ['a'])
  assert.deepEqual(ids(filterOrders(list, { ...none, priority: 'normal' }, null)), ['b'])
  assert.deepEqual(ids(filterOrders(list, { ...none, priority: 'low' }, null)), ['c'])
})

test('filterOrders: asignacion mias y sin asignar', () => {
  const list = [order('a', { agent_id: 'u1' }), order('b', { agent_id: 'u2' }), order('c')]
  assert.deepEqual(ids(filterOrders(list, { ...none, assignment: 'mine' }, 'u1')), ['a'])
  assert.deepEqual(ids(filterOrders(list, { ...none, assignment: 'mine' }, null)), [])
  assert.deepEqual(ids(filterOrders(list, { ...none, assignment: 'unassigned' }, 'u1')), ['c'])
})

test('sortOrders: actividad y creacion, ambos sentidos, desempate por id', () => {
  const list = [
    order('b', { updated_at: '2026-11-02T00:00:00Z', created_at: '2026-10-01T00:00:00Z' }),
    order('a', { updated_at: '2026-11-02T00:00:00Z', created_at: '2026-10-03T00:00:00Z' }),
    order('c', { updated_at: '2026-11-03T00:00:00Z', created_at: '2026-10-02T00:00:00Z' }),
  ]
  assert.deepEqual(ids(sortOrders(list, 'activity', 'desc')), ['c', 'a', 'b'])
  assert.deepEqual(ids(sortOrders(list, 'activity', 'asc')), ['a', 'b', 'c'])
  assert.deepEqual(ids(sortOrders(list, 'created', 'desc')), ['a', 'c', 'b'])
})

test('sortOrders: importe con los sin importe siempre al final', () => {
  const list = [
    order('a', { details: { amount: 10 } }),
    order('b'),
    order('c', { details: { amount: 99.5 } }),
    order('d', { details: { amount: 'x' } }),
  ]
  assert.deepEqual(ids(sortOrders(list, 'amount', 'desc')), ['c', 'a', 'b', 'd'])
  assert.deepEqual(ids(sortOrders(list, 'amount', 'asc')), ['a', 'c', 'b', 'd'])
})

test('sortOrders: prioridad y fechas invalidas al final', () => {
  const list = [
    order('a', { details: { priority: 'low' } }),
    order('b', { details: { priority: 'urgent' } }),
    order('c'),
    order('d', { details: { priority: 'high' } }),
  ]
  assert.deepEqual(ids(sortOrders(list, 'priority', 'desc')), ['b', 'd', 'c', 'a'])
  assert.deepEqual(ids(sortOrders(list, 'priority', 'asc')), ['a', 'c', 'd', 'b'])
  const dates = [order('a', { updated_at: 'nope' }), order('b')]
  assert.deepEqual(ids(sortOrders(dates, 'activity', 'desc')), ['b', 'a'])
  assert.deepEqual(ids(sortOrders(dates, 'activity', 'asc')), ['b', 'a'])
})

test('sortOrders y filterOrders no mutan', () => {
  const list = [order('b', { updated_at: '2026-11-02T00:00:00Z' }), order('a')]
  const snapshot = ids(list)
  sortOrders(list, 'activity', 'desc')
  filterOrders(list, { ...none, statuses: ['taken'] }, null)
  assert.deepEqual(ids(list), snapshot)
})

test('busqueda: titulo, referencia, tipo, cliente, agente e id corto, sin acentos', () => {
  const list = [
    order('a1b2c3d4', { title: 'Reparación de pantalla', details: { reference: 'ORD-1042' } }),
    order('e5f6a7b8', { client_name: 'José', type: 'delivery' }),
    order('c9d0e1f2', { agent_name: 'Marta' }),
  ]
  const index = buildOrderSearchIndex(list)
  const found = (q: string) => ids(searchOrders(list, index, q))
  assert.deepEqual(found('reparacion'), ['a1b2c3d4'])
  assert.deepEqual(found('ord-1042'), ['a1b2c3d4'])
  assert.deepEqual(found('jose'), ['e5f6a7b8'])
  assert.deepEqual(found('delivery'), ['e5f6a7b8'])
  assert.deepEqual(found('marta'), ['c9d0e1f2'])
  assert.deepEqual(found('C9D0E1'), ['c9d0e1f2'])
  assert.equal(searchOrders(list, index, '').length, 3)
})

test('countByStatus incluye todos los estados', () => {
  const list = [order('a', { status: 'taken' }), order('b', { status: 'taken' }), order('c', { status: 'cancelled' })]
  assert.deepEqual(countByStatus(list), { pending: 0, active: 0, taken: 2, completed: 0, cancelled: 1 })
  assert.deepEqual(countByStatus([]), { pending: 0, active: 0, taken: 0, completed: 0, cancelled: 0 })
})

test('typesOf: unicos y alfabeticos', () => {
  const list = [order('a', { type: 'repair' }), order('b', { type: 'Custom' }), order('c', { type: 'repair' }), order('d', { type: 'delivery' })]
  assert.deepEqual(typesOf(list), ['Custom', 'delivery', 'repair'])
  assert.deepEqual(typesOf([]), [])
})

test('appliedOrderFilterCount: cuenta grupos que restringen', () => {
  assert.equal(appliedOrderFilterCount(none), 0)
  assert.equal(appliedOrderFilterCount({ ...none, statuses: [...DEFAULT_ORDER_STATUSES] }), 1)
  assert.equal(appliedOrderFilterCount({ ...none, statuses: ['pending', 'active', 'taken', 'completed', 'cancelled'] }), 0)
  assert.equal(appliedOrderFilterCount({ statuses: ['taken'], types: ['repair'], priority: 'high', assignment: 'mine' }), 4)
  assert.equal(appliedOrderFilterCount({ statuses: ['taken'], types: ['repair'], priority: 'high', assignment: 'mine' }, false), 3)
})
