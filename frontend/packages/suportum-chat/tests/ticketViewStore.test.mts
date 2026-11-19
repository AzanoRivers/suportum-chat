// Pruebas del store de la vista de Tickets (filtros, orden y panel).
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { useTicketViewStore } from '../src/store/ticketViewStore.ts'

const store = () => useTicketViewStore.getState()
beforeEach(() => store().reset())

test('defectos: no finales, actividad, mas recientes, panel cerrado', () => {
  assert.deepEqual(store().activeStatuses, ['pending', 'open', 'processing', 'priority', 'error'])
  assert.equal(store().sortField, 'activity')
  assert.equal(store().sortDirection, 'desc')
  assert.equal(store().filtersOpen, false)
})

test('alternar estado agrega y quita', () => {
  store().toggleStatus('closed')
  assert.ok(store().activeStatuses.includes('closed'))
  store().toggleStatus('closed')
  assert.ok(!store().activeStatuses.includes('closed'))
})

test('limpiar deja la lista vacia (todos)', () => {
  store().clearStatuses()
  assert.deepEqual(store().activeStatuses, [])
})

test('setStatuses reemplaza la seleccion', () => {
  store().setStatuses(['closed'])
  assert.deepEqual(store().activeStatuses, ['closed'])
})

test('orden y panel', () => {
  store().setSortField('created')
  store().setSortDirection('asc')
  store().toggleFilters()
  assert.deepEqual([store().sortField, store().sortDirection, store().filtersOpen], ['created', 'asc', true])
})

test('resetFilters conserva el panel y reset lo cierra', () => {
  store().clearStatuses()
  store().setSortField('created')
  store().toggleFilters()
  store().resetFilters()
  assert.equal(store().activeStatuses.length, 5)
  assert.equal(store().sortField, 'activity')
  assert.equal(store().filtersOpen, true)
  store().reset()
  assert.equal(store().filtersOpen, false)
})

test('panel de acciones: cerrado por defecto, alterna y reset lo cierra', () => {
  assert.equal(store().actionsOpen, false)
  store().toggleActions()
  assert.equal(store().actionsOpen, true)
  store().resetFilters()
  assert.equal(store().actionsOpen, true)
  store().reset()
  assert.equal(store().actionsOpen, false)
})

test('panel de informacion del detalle: cerrado por defecto, alterna, reset lo cierra y resetFilters no lo toca', () => {
  assert.equal(store().detailOpen, false)
  store().toggleDetail()
  assert.equal(store().detailOpen, true)
  store().resetFilters()
  assert.equal(store().detailOpen, true)
  store().reset()
  assert.equal(store().detailOpen, false)
})

test('setStatuses elimina duplicados', () => {
  store().setStatuses(['open', 'open', 'closed'])
  assert.deepEqual(store().activeStatuses, ['open', 'closed'])
})
