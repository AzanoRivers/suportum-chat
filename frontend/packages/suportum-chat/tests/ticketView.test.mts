// Pruebas de la logica pura de la lista de Tickets (lib/ticketView.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appliedFilterCount, DEFAULT_ACTIVE_STATUSES, filterTickets, sortTickets } from '../src/lib/ticketView.ts'
import { ALL_TICKET_STATUSES } from '../src/lib/ticketStatuses.ts'
import type { Ticket } from '../src/store/ticketStore.ts'

type T = Pick<Ticket, 'id' | 'status' | 'created_at' | 'last_message_at'>
const mk = (id: string, status: Ticket['status'], created: string, last: string): T => ({
  id, status, created_at: created, last_message_at: last,
})

const A = mk('a', 'open', '2026-01-01T10:00:00Z', '2026-01-05T10:00:00Z')
const B = mk('b', 'pending', '2026-01-03T10:00:00Z', '2026-01-04T10:00:00Z')
const C = mk('c', 'closed', '2026-01-02T10:00:00Z', '2026-01-06T10:00:00Z')
const ids = (list: T[]) => list.map((x) => x.id).join('')

test('filtro vacio devuelve todos (copia)', () => {
  const input = [A, B, C]
  const out = filterTickets(input, [])
  assert.equal(ids(out), 'abc')
  assert.notEqual(out, input)
})

test('filtro por varios estados', () => {
  assert.equal(ids(filterTickets([A, B, C], ['open', 'closed'])), 'ac')
  assert.equal(ids(filterTickets([A, B, C], ['refund'])), '')
})

test('orden por actividad en ambos sentidos', () => {
  assert.equal(ids(sortTickets([A, B, C], 'activity', 'desc')), 'cab')
  assert.equal(ids(sortTickets([A, B, C], 'activity', 'asc')), 'bac')
})

test('orden por creacion en ambos sentidos', () => {
  assert.equal(ids(sortTickets([A, B, C], 'created', 'desc')), 'bca')
  assert.equal(ids(sortTickets([A, B, C], 'created', 'asc')), 'acb')
})

test('fechas iguales desempatan por id, en cualquier sentido', () => {
  const x = mk('x', 'open', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
  const y = mk('y', 'open', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
  assert.equal(ids(sortTickets([y, x], 'activity', 'desc')), 'xy')
  assert.equal(ids(sortTickets([y, x], 'activity', 'asc')), 'xy')
  assert.equal(ids(sortTickets([x, y], 'created', 'desc')), 'xy')
})

test('fechas invalidas van al final en ambos sentidos', () => {
  const bad = mk('z', 'open', 'nope', 'nope')
  assert.equal(ids(sortTickets([bad, A, B], 'activity', 'desc')), 'abz')
  assert.equal(ids(sortTickets([bad, A, B], 'activity', 'asc')), 'baz')
  assert.equal(ids(sortTickets([bad, A, B], 'created', 'desc')), 'baz')
})

test('no muta el arreglo recibido', () => {
  const input = [A, B, C]
  sortTickets(input, 'created', 'asc')
  filterTickets(input, ['open'])
  assert.equal(ids(input), 'abc')
})

test('appliedFilterCount: lista vacia y todos no restringen', () => {
  assert.equal(appliedFilterCount([], ALL_TICKET_STATUSES), 0)
  assert.equal(appliedFilterCount([...ALL_TICKET_STATUSES], ALL_TICKET_STATUSES), 0)
})

test('appliedFilterCount: uno, varios y el defecto', () => {
  assert.equal(appliedFilterCount(['open'], ALL_TICKET_STATUSES), 1)
  assert.equal(appliedFilterCount(['open', 'closed', 'error'], ALL_TICKET_STATUSES), 3)
  assert.equal(DEFAULT_ACTIVE_STATUSES.length, 5)
  assert.equal(ALL_TICKET_STATUSES.length, 8)
  assert.equal(appliedFilterCount(DEFAULT_ACTIVE_STATUSES, ALL_TICKET_STATUSES), 5)
})

test('appliedFilterCount: orden y duplicados no importan', () => {
  assert.equal(appliedFilterCount(['closed', 'open'], ALL_TICKET_STATUSES), 2)
  assert.equal(appliedFilterCount(['open', 'open', 'closed', 'open'], ALL_TICKET_STATUSES), 2)
  assert.equal(appliedFilterCount([...ALL_TICKET_STATUSES, ...ALL_TICKET_STATUSES].reverse(), ALL_TICKET_STATUSES), 0)
})
