// Pruebas del store de la vista de Ordenes (filtros, orden, pagina, busqueda y panel).
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { useOrderViewStore } from '../src/store/orderViewStore.ts'
import { useNotificationStore } from '../src/store/notificationStore.ts'

const store = () => useOrderViewStore.getState()
beforeEach(() => {
  store().reset()
  useNotificationStore.getState().reset()
})

test('defectos: no finales, sin tipo, prioridad y asignacion todas, actividad, mas recientes, panel cerrado', () => {
  assert.deepEqual(store().statuses, ['pending', 'active', 'taken'])
  assert.deepEqual(store().types, [])
  assert.equal(store().priority, 'all')
  assert.equal(store().assignment, 'all')
  assert.equal(store().sortField, 'activity')
  assert.equal(store().sortDirection, 'desc')
  assert.equal(store().filtersOpen, false)
  assert.equal(store().page, 1)
  assert.equal(store().search, '')
})

test('estado: alternar agrega y quita', () => {
  store().toggleStatus('completed')
  assert.ok(store().statuses.includes('completed'))
  store().toggleStatus('completed')
  assert.ok(!store().statuses.includes('completed'))
  store().toggleStatus('taken')
  assert.deepEqual(store().statuses, ['pending', 'active'])
})

test('tipo: alternar agrega y quita', () => {
  store().toggleType('repair')
  store().toggleType('delivery')
  assert.deepEqual(store().types, ['repair', 'delivery'])
  store().toggleType('repair')
  assert.deepEqual(store().types, ['delivery'])
})

test('prioridad, asignacion y orden', () => {
  store().setPriority('urgent')
  store().setAssignment('mine')
  store().setSortField('amount')
  store().setSortDirection('asc')
  assert.deepEqual(
    [store().priority, store().assignment, store().sortField, store().sortDirection],
    ['urgent', 'mine', 'amount', 'asc'],
  )
})

test('cambiar un filtro vuelve a la pagina 1 y sube viewChange solo si cambia algo', () => {
  store().setPage(3)
  const before = store().viewChange
  store().setPriority('all')
  assert.equal(store().viewChange, before)
  store().setPriority('high')
  assert.equal(store().page, 1)
  assert.equal(store().viewChange, before + 1)
  store().changePage(2)
  assert.equal(store().page, 2)
  assert.equal(store().viewChange, before + 2)
  store().changePage(2)
  assert.equal(store().viewChange, before + 2)
})

test('setPage normaliza y no dispara transicion', () => {
  const before = store().viewChange
  store().setPage(0)
  assert.equal(store().page, 1)
  store().setPage(4.7)
  assert.equal(store().page, 4)
  assert.equal(store().viewChange, before)
})

test('tamano de pagina invalido cae al defecto y vuelve a la pagina 1', () => {
  store().setPage(2)
  store().setPageSize(40)
  assert.equal(store().pageSize, 40)
  assert.equal(store().page, 1)
  store().setPageSize(7)
  assert.equal(store().pageSize, 20)
})

test('busqueda: recorta, vuelve a la pagina 1 y solo anima si el valor normalizado cambia', () => {
  store().setPage(3)
  const before = store().viewChange
  store().setSearch('  Hola ')
  assert.equal(store().page, 1)
  assert.equal(store().viewChange, before + 1)
  store().setSearch('hola')
  assert.equal(store().viewChange, before + 1)
  store().setSearch('x'.repeat(200))
  assert.equal(store().search.length, 80)
})

test('resetFilters conserva el panel y reset lo cierra', () => {
  store().toggleStatus('taken')
  store().toggleType('repair')
  store().setPriority('low')
  store().setSortField('created')
  store().setSearch('algo')
  store().toggleFilters()
  store().resetFilters()
  assert.deepEqual(store().statuses, ['pending', 'active', 'taken'])
  assert.deepEqual(store().types, [])
  assert.equal(store().priority, 'all')
  assert.equal(store().sortField, 'activity')
  assert.equal(store().search, '')
  assert.equal(store().filtersOpen, true)
  store().reset()
  assert.equal(store().filtersOpen, false)
})

test('limpiar al ver: pulsar el aviso vacia el aviso y la insignia del icono', () => {
  useNotificationStore.getState().addNewOrder('o1')
  store().changePage(2)
  store().noteNewOrders(1)
  store().showNewOrders()
  assert.equal(store().newNotice, 0)
  assert.deepEqual(useNotificationStore.getState().newOrders, {})
})

test('limpiar al ver: volver a la pagina 1 vacia la insignia, otra pagina no', () => {
  useNotificationStore.getState().addNewOrder('o1')
  store().changePage(3)
  assert.equal(Object.keys(useNotificationStore.getState().newOrders).length, 1)
  store().changePage(1)
  assert.deepEqual(useNotificationStore.getState().newOrders, {})
})

test('cambiar filtros o busqueda limpia el aviso de ordenes nuevas', () => {
  const actions: Array<() => void> = [
    () => store().toggleStatus('completed'),
    () => store().toggleType('repair'),
    () => store().setPriority('low'),
    () => store().setAssignment('mine'),
    () => store().setSource('api'),
    () => store().setSearch('abc'),
    () => store().resetFilters(),
  ]
  for (const act of actions) {
    store().noteNewOrders(2)
    act()
    assert.equal(store().newNotice, 0)
  }
})
