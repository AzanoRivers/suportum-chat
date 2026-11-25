// Pruebas de la busqueda de las listas: helper comun (lib/searchText.ts), Tickets, Usuarios, stores y visibilidad del paginador.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  buildSearchText,
  clampSearch,
  filterBySearchIndex,
  MAX_SEARCH_LENGTH,
  normalizeSearch,
  searchWords,
} from '../src/lib/searchText.ts'
import { buildTicketSearchIndex, searchTickets } from '../src/lib/ticketView.ts'
import { buildUserSearchIndex, searchUsers } from '../src/lib/userView.ts'
import { shouldShowPagination } from '../src/lib/pagination.ts'
import { useTicketViewStore } from '../src/store/ticketViewStore.ts'
import { useUserViewStore } from '../src/store/userViewStore.ts'

// searchText

test('normalizeSearch: minusculas, sin acentos, recorta y colapsa espacios', () => {
  assert.equal(normalizeSearch('  JOSÉ   Peña \t Ñandú  '), 'jose pena nandu')
  assert.equal(normalizeSearch('ÁÉÍÓÚ üñ'), 'aeiou un')
})

test('normalizeSearch: vacio y valores no texto dan cadena vacia', () => {
  for (const v of ['', '   ', null, undefined, 5, {}]) assert.equal(normalizeSearch(v), '')
})

test('searchWords: palabras normalizadas; vacio = sin filtro', () => {
  assert.deepEqual(searchWords('  Ana   LÓPEZ '), ['ana', 'lopez'])
  assert.deepEqual(searchWords('   '), [])
  assert.deepEqual(searchWords(undefined), [])
})

test('clampSearch: recorta al largo maximo', () => {
  assert.equal(MAX_SEARCH_LENGTH, 80)
  assert.equal(clampSearch('a'.repeat(200)).length, 80)
  assert.equal(clampSearch('hola'), 'hola')
  assert.equal(clampSearch(null), '')
})

test('searchWords: una busqueda larguisima se recorta antes de partirse', () => {
  const long = `${'a'.repeat(79)} zzz`
  assert.deepEqual(searchWords(long), ['a'.repeat(79)])
})

test('buildSearchText: normaliza, une e ignora vacios y nulos', () => {
  assert.equal(buildSearchText(['Árbol', null, '', undefined, 'Casa']), 'arbol casa')
})

test('filterBySearchIndex: AND entre palabras, cualquier orden', () => {
  const items = ['x', 'y', 'z']
  const index = ['ana lopez soporte', 'ana perez', 'luis lopez']
  assert.deepEqual(filterBySearchIndex(items, index, 'ana'), ['x', 'y'])
  assert.deepEqual(filterBySearchIndex(items, index, 'lopez ana'), ['x'])
  assert.deepEqual(filterBySearchIndex(items, index, 'ana luis'), [])
})

test('filterBySearchIndex: vacio devuelve la misma lista, sin copiarla', () => {
  const items = ['x', 'y']
  assert.equal(filterBySearchIndex(items, ['a', 'b'], ''), items)
  assert.equal(filterBySearchIndex(items, ['a', 'b'], '   '), items)
})

test('filterBySearchIndex: ignora acentos y mayusculas del lado del usuario', () => {
  assert.deepEqual(filterBySearchIndex(['x'], [buildSearchText(['José Peña'])], 'JOSE pena'), ['x'])
})

// Tickets

const ticket = (id: string, title: string, client: string, agent: string | null) => ({
  id, title, client_name: client, agent_name: agent,
})
const tickets = [
  ticket('a1b2c3d4-0000-0000-0000-000000000000', 'Cobro duplicado', 'María Gómez', 'Pedro'),
  ticket('ffff0000-0000-0000-0000-000000000000', 'No carga la página', 'Luis', null),
  ticket('99990000-0000-0000-0000-000000000000', 'Factura', 'Ana', 'maria'),
]
const tIndex = buildTicketSearchIndex(tickets)
const tIds = (list: readonly { id: string }[]) => list.map((t) => t.id.slice(0, 2))

test('tickets: busca en titulo, cliente, agente e id corto', () => {
  assert.deepEqual(tIds(searchTickets(tickets, tIndex, 'cobro')), ['a1'])
  assert.deepEqual(tIds(searchTickets(tickets, tIndex, 'gomez')), ['a1'])
  assert.deepEqual(tIds(searchTickets(tickets, tIndex, 'pedro')), ['a1'])
  assert.deepEqual(tIds(searchTickets(tickets, tIndex, 'A1B2C3D4')), ['a1'])
  assert.deepEqual(tIds(searchTickets(tickets, tIndex, 'pagina')), ['ff'])
})

test('tickets: cliente y agente coinciden con acentos distintos; varias palabras', () => {
  assert.deepEqual(tIds(searchTickets(tickets, tIndex, 'maria')), ['a1', '99'])
  assert.deepEqual(tIds(searchTickets(tickets, tIndex, 'María factura')), ['99'])
  assert.deepEqual(tIds(searchTickets(tickets, tIndex, 'cobro luis')), [])
})

test('tickets: agente sin asignar no rompe; vacio = todos', () => {
  assert.equal(searchTickets(tickets, tIndex, '').length, 3)
  assert.equal(searchTickets(tickets, tIndex, 'null').length, 0)
})

// Usuarios

const users = [
  { id: 'u1', username: 'ana', email: 'ana@correo.com' },
  { id: 'u2', username: 'Luis Peña', email: 'luis@empresa.com' },
  { id: 'u3', username: 'pedro', email: 'ANA.pedro@empresa.com' },
]
const uIndex = buildUserSearchIndex(users)
const uIds = (list: readonly { id: string }[]) => list.map((u) => u.id)

test('usuarios: busca en usuario y correo', () => {
  assert.deepEqual(uIds(searchUsers(users, uIndex, 'ana')), ['u1', 'u3'])
  assert.deepEqual(uIds(searchUsers(users, uIndex, 'empresa')), ['u2', 'u3'])
  assert.deepEqual(uIds(searchUsers(users, uIndex, 'pena')), ['u2'])
})

test('usuarios: varias palabras (AND), vacio = todos', () => {
  assert.deepEqual(uIds(searchUsers(users, uIndex, 'ana empresa')), ['u3'])
  assert.equal(searchUsers(users, uIndex, '  ').length, 3)
})

// Stores

for (const [name, getStore] of [
  ['tickets', () => useTicketViewStore.getState()],
  ['usuarios', () => useUserViewStore.getState()],
] as const) {
  beforeEach(() => {
    useTicketViewStore.getState().reset()
    useUserViewStore.getState().reset()
  })

  test(`${name}: setSearch guarda, vuelve a la pagina 1 y sube viewChange`, () => {
    getStore().setPage(3)
    const before = getStore().viewChange
    getStore().setSearch('ana')
    assert.equal(getStore().search, 'ana')
    assert.equal(getStore().page, 1)
    assert.equal(getStore().viewChange, before + 1)
  })

  test(`${name}: setSearch con el mismo valor normalizado no cambia pagina ni viewChange`, () => {
    getStore().setSearch('ana')
    getStore().setPage(2)
    const before = getStore().viewChange
    getStore().setSearch('  ANA ')
    assert.equal(getStore().page, 2)
    assert.equal(getStore().viewChange, before)
    getStore().setSearch('')
    assert.equal(getStore().viewChange, before + 1)
    getStore().setSearch('   ')
    assert.equal(getStore().viewChange, before + 1)
  })

  test(`${name}: setSearch recorta al largo maximo`, () => {
    getStore().setSearch('a'.repeat(300))
    assert.equal(getStore().search.length, MAX_SEARCH_LENGTH)
  })

  test(`${name}: resetFilters y reset limpian la busqueda`, () => {
    getStore().setSearch('ana')
    getStore().resetFilters()
    assert.equal(getStore().search, '')
    getStore().setSearch('ana')
    getStore().reset()
    assert.equal(getStore().search, '')
  })
}

test('la busqueda no cuenta en el badge de filtros aplicados', async () => {
  const { appliedFilterCount } = await import('../src/lib/ticketView.ts')
  const { appliedUserFilterCount, DEFAULT_USER_FILTERS } = await import('../src/lib/userView.ts')
  useTicketViewStore.getState().setSearch('ana')
  assert.equal(appliedFilterCount(useTicketViewStore.getState().activeStatuses, useTicketViewStore.getState().activeStatuses), 0)
  assert.equal(appliedUserFilterCount(DEFAULT_USER_FILTERS), 0)
})

// Paginador

test('paginador: visible solo con mas de una pagina', () => {
  assert.equal(shouldShowPagination(0, 20), false)
  assert.equal(shouldShowPagination(11, 20), false)
  assert.equal(shouldShowPagination(20, 20), false)
  assert.equal(shouldShowPagination(21, 20), true)
  assert.equal(shouldShowPagination(40, 40), false)
  assert.equal(shouldShowPagination(41, 40), true)
  assert.equal(shouldShowPagination(60, 60), false)
  assert.equal(shouldShowPagination(61, 60), true)
  assert.equal(shouldShowPagination(NaN, 20), false)
})

test('paginador: un tamano invalido cuenta como 20', () => {
  assert.equal(shouldShowPagination(25, 7), true)
  assert.equal(shouldShowPagination(15, 7), false)
})
