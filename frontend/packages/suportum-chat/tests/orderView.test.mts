// Pruebas de la logica pura de la vista de Ordenes (lib/orderView). Filtrar, buscar, ordenar y paginar es del servidor:
// sus pruebas viven en orderQuery.test.mts.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appliedOrderFilterCount,
  DEFAULT_ORDER_STATUSES,
  hasNonStatusFilters,
  listEmptyKind,
  noMatchAction,
  type OrderFilterState,
} from '../src/lib/orderView.ts'

const none: OrderFilterState = { statuses: [], types: [], priority: 'all', assignment: 'all' }
const noExtra = { types: [], priority: 'all', assignment: 'all', source: 'all', search: '' } as const

test('appliedOrderFilterCount: cuenta grupos que restringen', () => {
  assert.equal(appliedOrderFilterCount(none), 0)
  assert.equal(appliedOrderFilterCount({ ...none, statuses: [...DEFAULT_ORDER_STATUSES] }), 1)
  assert.equal(appliedOrderFilterCount({ ...none, statuses: ['pending', 'active', 'taken', 'completed', 'settled', 'cancelled'] }), 0)
  assert.equal(appliedOrderFilterCount({ statuses: ['taken'], types: ['repair'], priority: 'high', assignment: 'mine' }), 4)
  assert.equal(appliedOrderFilterCount({ statuses: ['taken'], types: ['repair'], priority: 'high', assignment: 'mine' }, false), 3)
})

test('hasNonStatusFilters: tipo, prioridad, busqueda y, solo para el staff, asignacion y origen', () => {
  assert.equal(hasNonStatusFilters(noExtra, true), false)
  assert.equal(hasNonStatusFilters({ ...noExtra, types: ['repair'] }, false), true)
  assert.equal(hasNonStatusFilters({ ...noExtra, priority: 'high' }, false), true)
  assert.equal(hasNonStatusFilters({ ...noExtra, search: '  ' }, false), false)
  assert.equal(hasNonStatusFilters({ ...noExtra, search: 'ana' }, false), true)
  assert.equal(hasNonStatusFilters({ ...noExtra, assignment: 'mine' }, true), true)
  assert.equal(hasNonStatusFilters({ ...noExtra, assignment: 'mine', source: 'api' }, false), false)
  assert.equal(hasNonStatusFilters({ ...noExtra, source: 'api' }, true), true)
})

test('listEmptyKind: hay ordenes, el proyecto no tiene ninguna, o ninguna pasa los filtros', () => {
  assert.equal(listEmptyKind(5, 5, false), 'none')
  assert.equal(listEmptyKind(0, 0, false), 'empty')
  // Solo restringe el estado y hay ordenes en otros estados: ninguna coincide.
  assert.equal(listEmptyKind(0, 7, false), 'noMatch')
  // Con otros filtros no se puede afirmar que el proyecto no tenga ordenes.
  assert.equal(listEmptyKind(0, 0, true), 'noMatch')
})

test('noMatchAction: limpiar si hay filtros distintos del de estado, si no ver todas', () => {
  assert.equal(noMatchAction(true), 'clear')
  assert.equal(noMatchAction(false), 'showAll')
})
