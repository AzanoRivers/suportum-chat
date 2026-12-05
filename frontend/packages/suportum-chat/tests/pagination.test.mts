// Pruebas de la paginacion en cliente (lib/pagination.ts) y de su estado en los stores de vista.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  clampPage,
  DEFAULT_PAGE_SIZE,
  normalizePageSize,
  PAGE_SIZES,
  pageCount,
  pageRange,
  pageWindow,
  readStoredPageSize,
  sliceAt,
} from '../src/lib/pagination.ts'
import { useTicketViewStore } from '../src/store/ticketViewStore.ts'
import { useUserViewStore } from '../src/store/userViewStore.ts'

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

test('tamanos validos y defecto', () => {
  assert.deepEqual([...PAGE_SIZES], [20, 40, 60])
  assert.equal(DEFAULT_PAGE_SIZE, 20)
})

test('un tamano fuera de 20, 40 y 60 cae a 20', () => {
  for (const bad of [0, 10, 25, 100, -20, NaN, '40', null, undefined]) assert.equal(normalizePageSize(bad), 20)
  assert.equal(normalizePageSize(40), 40)
  assert.equal(normalizePageSize(60), 60)
  assert.equal(pageCount(100, 25), 5)
})

test('pageCount: vacia, uno, 20, 21, 60, 61', () => {
  assert.equal(pageCount(0, 20), 1)
  assert.equal(pageCount(1, 20), 1)
  assert.equal(pageCount(20, 20), 1)
  assert.equal(pageCount(21, 20), 2)
  assert.equal(pageCount(60, 60), 1)
  assert.equal(pageCount(61, 60), 2)
  assert.equal(pageCount(-5, 20), 1)
  assert.equal(pageCount(NaN, 20), 1)
})

test('clampPage acota al rango y tras achicarse la lista', () => {
  assert.equal(clampPage(0, 100, 20), 1)
  assert.equal(clampPage(-3, 100, 20), 1)
  assert.equal(clampPage(3, 100, 20), 3)
  assert.equal(clampPage(9, 100, 20), 5)
  assert.equal(clampPage(5, 81, 20), 5)
  assert.equal(clampPage(5, 80, 20), 4)
  assert.equal(clampPage(5, 0, 20), 1)
  assert.equal(clampPage(NaN, 100, 20), 1)
  assert.equal(clampPage(2.9, 100, 20), 2)
})

test('sliceAt: lista vacia, un item, exactamente 20, 21 y ultima parcial', () => {
  assert.deepEqual(sliceAt([], 1, 20), [])
  assert.deepEqual(sliceAt([1], 1, 20), [1])
  assert.equal(sliceAt(range(20), 1, 20).length, 20)
  assert.equal(sliceAt(range(20), 2, 20).length, 20)
  assert.deepEqual(sliceAt(range(21), 2, 20), [21])
  assert.deepEqual(sliceAt(range(45), 3, 20), range(45).slice(40))
  assert.deepEqual(sliceAt(range(45), 1, 40), range(40))
  assert.deepEqual(sliceAt(range(45), 2, 40), [41, 42, 43, 44, 45])
})

test('sliceAt acota la pagina y valida el tamano; no muta', () => {
  const items = range(45)
  assert.deepEqual(sliceAt(items, 99, 20), [41, 42, 43, 44, 45])
  assert.deepEqual(sliceAt(items, 0, 20), range(20))
  assert.equal(sliceAt(items, 1, 7).length, 20)
  assert.equal(items.length, 45)
})

test('pageRange: mostrando a-b de n', () => {
  assert.deepEqual(pageRange(1, 0, 20), { from: 0, to: 0, total: 0 })
  assert.deepEqual(pageRange(1, 1, 20), { from: 1, to: 1, total: 1 })
  assert.deepEqual(pageRange(1, 20, 20), { from: 1, to: 20, total: 20 })
  assert.deepEqual(pageRange(2, 21, 20), { from: 21, to: 21, total: 21 })
  assert.deepEqual(pageRange(3, 45, 20), { from: 41, to: 45, total: 45 })
  assert.deepEqual(pageRange(9, 45, 20), { from: 41, to: 45, total: 45 })
  assert.deepEqual(pageRange(2, 100, 40), { from: 41, to: 80, total: 100 })
})

test('pageWindow: pocas paginas se muestran todas', () => {
  assert.deepEqual(pageWindow(1, 1), [1])
  assert.deepEqual(pageWindow(2, 2), [1, 2])
  assert.deepEqual(pageWindow(3, 5), [1, 2, 3, 4, 5])
})

test('pageWindow: elipsis al inicio, medio y final', () => {
  assert.deepEqual(pageWindow(1, 20), [1, 2, 3, 'ellipsis', 20])
  assert.deepEqual(pageWindow(3, 6), [1, 2, 3, 'ellipsis', 6])
  assert.deepEqual(pageWindow(4, 20), [1, 'ellipsis', 4, 'ellipsis', 20])
  assert.deepEqual(pageWindow(10, 20), [1, 'ellipsis', 10, 'ellipsis', 20])
  assert.deepEqual(pageWindow(4, 6), [1, 'ellipsis', 4, 5, 6])
  assert.deepEqual(pageWindow(20, 20), [1, 'ellipsis', 18, 19, 20])
})

test('pageWindow: nunca mas de 5, ordenada, con primera, ultima y actual', () => {
  for (let count = 1; count <= 60; count++) {
    for (let page = 1; page <= count; page++) {
      const w = pageWindow(page, count)
      assert.ok(w.length <= 5, `${page}/${count}`)
      const nums = w.filter((x): x is number => x !== 'ellipsis')
      assert.ok(nums.includes(1) && nums.includes(count) && nums.includes(page), `${page}/${count}`)
      assert.deepEqual(nums, [...nums].sort((a, b) => a - b))
      assert.equal(new Set(nums).size, nums.length)
    }
  }
})

test('sin localStorage la preferencia de tamano cae al defecto', () => {
  assert.equal(readStoredPageSize(), 20)
})

// Stores de vista
const tickets = () => useTicketViewStore.getState()
const users = () => useUserViewStore.getState()
beforeEach(() => {
  tickets().reset()
  users().reset()
})

test('stores: pagina 1 y tamano 20 por defecto', () => {
  assert.equal(tickets().page, 1)
  assert.equal(tickets().pageSize, 20)
  assert.equal(users().page, 1)
  assert.equal(users().pageSize, 20)
})

test('stores: setPage guarda y descarta valores invalidos', () => {
  tickets().setPage(4)
  assert.equal(tickets().page, 4)
  tickets().setPage(0)
  assert.equal(tickets().page, 1)
  users().setPage(NaN)
  assert.equal(users().page, 1)
})

test('stores: setPageSize vuelve a la pagina 1 y valida', () => {
  tickets().setPage(3)
  tickets().setPageSize(40)
  assert.equal(tickets().pageSize, 40)
  assert.equal(tickets().page, 1)
  users().setPage(2)
  users().setPageSize(60)
  assert.equal(users().pageSize, 60)
  assert.equal(users().page, 1)
  users().setPageSize(33)
  assert.equal(users().pageSize, 20)
})

test('tickets: cambiar filtros u orden vuelve a la pagina 1', () => {
  const changes: Array<() => void> = [
    () => tickets().toggleStatus('closed'),
    () => tickets().setStatuses(['open']),
    () => tickets().setStatuses([]),
    () => tickets().setSortField('created'),
    () => tickets().setSortDirection('asc'),
    () => tickets().resetFilters(),
  ]
  for (const change of changes) {
    tickets().setPage(3)
    change()
    assert.equal(tickets().page, 1)
  }
})

test('tickets: abrir paneles no cambia la pagina', () => {
  tickets().setPage(3)
  tickets().toggleFilters()
  tickets().toggleActions()
  tickets().toggleDetail()
  assert.equal(tickets().page, 3)
})

test('usuarios: cambiar filtros vuelve a la pagina 1', () => {
  const changes: Array<() => void> = [
    () => users().setRoleFilter('agent'),
    () => users().setStatusFilter('active'),
    () => users().toggleOnlyBanned(),
    () => users().resetFilters(),
  ]
  for (const change of changes) {
    users().setPage(3)
    change()
    assert.equal(users().page, 1)
  }
  users().setPage(3)
  users().toggleFilters()
  assert.equal(users().page, 3)
})

test('stores: reset reinicia la pagina', () => {
  tickets().setPage(5)
  users().setPage(5)
  tickets().reset()
  users().reset()
  assert.equal(tickets().page, 1)
  assert.equal(users().page, 1)
})
