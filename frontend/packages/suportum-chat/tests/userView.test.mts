// Pruebas de la logica pura de la lista de Usuarios (lib/userView.ts), el store de vista y el lado del menu.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  appliedUserFilterCount,
  countBanned,
  DEFAULT_USER_FILTERS,
  filterUsers,
  userVisualState,
  type UserFilters,
} from '../src/lib/userView.ts'
import { pickMenuSide } from '../src/lib/menuPlacement.ts'
import { useUserViewStore } from '../src/store/userViewStore.ts'

type U = { id: string; role: 'client' | 'agent' | 'admin'; is_active: boolean; banned?: boolean }

const users: U[] = [
  { id: 'a', role: 'admin', is_active: true },
  { id: 'b', role: 'agent', is_active: true },
  { id: 'c', role: 'agent', is_active: false },
  { id: 'd', role: 'client', is_active: true, banned: true },
  { id: 'e', role: 'client', is_active: false, banned: true },
  { id: 'f', role: 'client', is_active: true, banned: false },
]
const ids = (list: U[]) => list.map((u) => u.id)
const withFilters = (patch: Partial<UserFilters>): UserFilters => ({ ...DEFAULT_USER_FILTERS, ...patch })

test('sin filtros devuelve todos y no muta el arreglo', () => {
  const result = filterUsers(users, DEFAULT_USER_FILTERS)
  assert.deepEqual(ids(result), ['a', 'b', 'c', 'd', 'e', 'f'])
  assert.notEqual(result, users)
})

test('filtra por rol', () => {
  assert.deepEqual(ids(filterUsers(users, withFilters({ role: 'agent' }))), ['b', 'c'])
  assert.deepEqual(ids(filterUsers(users, withFilters({ role: 'admin' }))), ['a'])
})

test('filtra por estado activo e inactivo', () => {
  assert.deepEqual(ids(filterUsers(users, withFilters({ status: 'active' }))), ['a', 'b', 'd', 'f'])
  assert.deepEqual(ids(filterUsers(users, withFilters({ status: 'inactive' }))), ['c', 'e'])
})

test('solo bloqueados: banned undefined o false no cuenta', () => {
  assert.deepEqual(ids(filterUsers(users, withFilters({ onlyBanned: true }))), ['d', 'e'])
})

test('los filtros se combinan con Y', () => {
  assert.deepEqual(ids(filterUsers(users, withFilters({ role: 'client', status: 'inactive', onlyBanned: true }))), ['e'])
  assert.deepEqual(ids(filterUsers(users, withFilters({ role: 'admin', onlyBanned: true }))), [])
})

test('countBanned cuenta solo banned === true', () => {
  assert.equal(countBanned(users), 2)
  assert.equal(countBanned([]), 0)
})

test('appliedUserFilterCount: defecto 0 y suma cada filtro activo', () => {
  assert.equal(appliedUserFilterCount(DEFAULT_USER_FILTERS), 0)
  assert.equal(appliedUserFilterCount(withFilters({ role: 'agent' })), 1)
  assert.equal(appliedUserFilterCount(withFilters({ role: 'agent', status: 'active' })), 2)
  assert.equal(appliedUserFilterCount(withFilters({ role: 'agent', status: 'inactive', onlyBanned: true })), 3)
})

test('estado visual: bloqueado manda sobre activo e inactivo', () => {
  assert.equal(userVisualState({ is_active: true, banned: true }), 'banned')
  assert.equal(userVisualState({ is_active: false, banned: true }), 'banned')
  assert.equal(userVisualState({ is_active: true }), 'active')
  assert.equal(userVisualState({ is_active: false, banned: false }), 'inactive')
})

const store = () => useUserViewStore.getState()
beforeEach(() => store().reset())

test('store: defectos y filtros', () => {
  assert.deepEqual([store().roleFilter, store().statusFilter, store().onlyBanned, store().filtersOpen], ['all', 'all', false, false])
  store().setRoleFilter('agent')
  store().setStatusFilter('inactive')
  store().toggleOnlyBanned()
  assert.deepEqual([store().roleFilter, store().statusFilter, store().onlyBanned], ['agent', 'inactive', true])
  store().toggleOnlyBanned()
  assert.equal(store().onlyBanned, false)
})

test('store: resetFilters conserva el panel y reset lo cierra', () => {
  store().setRoleFilter('admin')
  store().toggleFilters()
  store().resetFilters()
  assert.equal(store().roleFilter, 'all')
  assert.equal(store().filtersOpen, true)
  store().setStatusFilter('active')
  store().reset()
  assert.deepEqual([store().statusFilter, store().filtersOpen], ['all', false])
})

test('menu: abre hacia abajo si cabe, arriba si no, y hacia el lado con mas sitio si no cabe en ninguno', () => {
  const base = { boundsTop: 0, boundsBottom: 400, menuHeight: 128 }
  assert.equal(pickMenuSide({ ...base, buttonTop: 40, buttonBottom: 72 }), 'down')
  assert.equal(pickMenuSide({ ...base, buttonTop: 330, buttonBottom: 362 }), 'up')
  assert.equal(pickMenuSide({ ...base, buttonTop: 200, buttonBottom: 232 }), 'down')
  assert.equal(pickMenuSide({ boundsTop: 0, boundsBottom: 150, menuHeight: 128, buttonTop: 80, buttonBottom: 112 }), 'up')
})
