// Pruebas de la logica pura del Buzon: filtros, busqueda, vista previa (lib/inboxView.ts), orden y no leidos
// (lib/inboxState.ts), acciones por rol (lib/inboxActions.ts) y el store de la vista.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  DEFAULT_INBOX_FILTERS, appliedInboxFilterCount, buildInboxSearchIndex, countUnreadChats, filterChats, isOwnLastMessage,
  otherNotice, previewKind, searchChats, type InboxFilters,
} from '../src/lib/inboxView.ts'
import { getInboxActions } from '../src/lib/inboxActions.ts'
import { sortByActivity, unreadLabel, unreadOf, type DirectChat } from '../src/lib/inboxState.ts'
import { useInboxViewStore } from '../src/store/inboxViewStore.ts'

function chat(id: string, patch: Partial<DirectChat> & { username?: string } = {}): DirectChat {
  const { username = id, ...rest } = patch
  return {
    id,
    room_id: `direct:a:${id}`,
    status: 'open',
    opened_by: 'a',
    created_at: '2026-11-01T10:00:00Z',
    closed_by: null,
    closed_at: null,
    last_message_at: null,
    last_message_sender_id: null,
    last_message_preview: null,
    last_message_type: null,
    unread_count: 0,
    other: { id: `u-${id}`, username, role: 'client', is_active: true, banned: false },
    ...rest,
  }
}

const ids = (list: readonly { id: string }[]) => list.map((c) => c.id)
const withFilters = (patch: Partial<InboxFilters>): InboxFilters => ({ ...DEFAULT_INBOX_FILTERS, ...patch })

const chats: DirectChat[] = [
  chat('a', { status: 'open', unread_count: 3 }),
  chat('b', { status: 'closed' }),
  chat('c', { status: 'closed', unread_count: 1 }),
  chat('d', { status: 'open' }),
]

// --- filtros ---

test('sin filtros devuelve todos y no muta el arreglo', () => {
  const result = filterChats(chats, DEFAULT_INBOX_FILTERS)
  assert.deepEqual(ids(result), ['a', 'b', 'c', 'd'])
  assert.notEqual(result, chats)
})

test('filtra por estado', () => {
  assert.deepEqual(ids(filterChats(chats, withFilters({ status: 'open' }))), ['a', 'd'])
  assert.deepEqual(ids(filterChats(chats, withFilters({ status: 'closed' }))), ['b', 'c'])
})

test('solo con no leidos', () => {
  assert.deepEqual(ids(filterChats(chats, withFilters({ onlyUnread: true }))), ['a', 'c'])
})

test('los filtros se combinan con Y', () => {
  assert.deepEqual(ids(filterChats(chats, withFilters({ status: 'closed', onlyUnread: true }))), ['c'])
  assert.deepEqual(ids(filterChats(chats, withFilters({ status: 'open', onlyUnread: true }))), ['a'])
})

test('countUnreadChats cuenta chats con no leidos, no mensajes', () => {
  assert.equal(countUnreadChats(chats), 2)
  assert.equal(countUnreadChats([]), 0)
})

test('appliedInboxFilterCount: defecto 0 y suma cada filtro activo', () => {
  assert.equal(appliedInboxFilterCount(DEFAULT_INBOX_FILTERS), 0)
  assert.equal(appliedInboxFilterCount(withFilters({ status: 'open' })), 1)
  assert.equal(appliedInboxFilterCount(withFilters({ onlyUnread: true })), 1)
  assert.equal(appliedInboxFilterCount(withFilters({ status: 'closed', onlyUnread: true })), 2)
})

// --- busqueda ---

test('busca por el usuario del otro y por la vista previa, sin acentos ni mayusculas', () => {
  const list = [
    chat('1', { username: 'Ana', last_message_preview: 'Necesito ayuda con mi pedido' }),
    chat('2', { username: 'Bruno', last_message_preview: null, last_message_type: 'image' }),
    chat('3', { username: 'Cecilia', last_message_preview: 'Gracias por todo' }),
  ]
  const index = buildInboxSearchIndex(list)
  assert.deepEqual(ids(searchChats(list, index, 'ana')), ['1'])
  assert.deepEqual(ids(searchChats(list, index, 'PEDIDO')), ['1'])
  assert.deepEqual(ids(searchChats(list, index, 'gracias')), ['3'])
  assert.deepEqual(ids(searchChats(list, index, 'bruno')), ['2'])
  assert.deepEqual(ids(searchChats(list, index, 'ayuda pedido')), ['1'])
  assert.deepEqual(ids(searchChats(list, index, 'ayuda gracias')), [])
  assert.equal(searchChats(list, index, '   ').length, 3)
  assert.equal(searchChats(list, index, '').length, 3)
})

// --- orden y no leidos ---

test('sortByActivity: la actividad mas reciente primero, sin mensajes por su creacion, y desempata por id', () => {
  const list = [
    chat('old', { last_message_at: '2026-11-01T10:00:00Z' }),
    chat('new', { last_message_at: '2026-11-20T10:00:00Z' }),
    chat('fresh', { created_at: '2026-11-22T10:00:00Z' }),
    chat('tie-b', { last_message_at: '2026-11-10T10:00:00Z' }),
    chat('tie-a', { last_message_at: '2026-11-10T10:00:00Z' }),
    chat('bad', { last_message_at: 'no es fecha' }),
  ]
  assert.deepEqual(ids(sortByActivity(list)), ['fresh', 'new', 'tie-a', 'tie-b', 'old', 'bad'])
})

test('unreadOf y unreadLabel: tope en 99+ y valores raros caen a 0', () => {
  assert.equal(unreadOf(chat('x', { unread_count: 5 })), 5)
  assert.equal(unreadOf(chat('x', { unread_count: -2 })), 0)
  assert.equal(unreadOf(chat('x', { unread_count: Number.NaN })), 0)
  assert.equal(unreadLabel(1), '1')
  assert.equal(unreadLabel(99), '99')
  assert.equal(unreadLabel(100), '99+')
  assert.equal(unreadLabel(5000), '99+')
  assert.equal(unreadLabel(0), '0')
})

// --- lo que muestra la tarjeta ---

test('previewKind: texto, imagen (sola o con texto sin vista previa) o nada', () => {
  assert.equal(previewKind(chat('x', { last_message_preview: 'hola', last_message_type: 'text' })), 'text')
  assert.equal(previewKind(chat('x', { last_message_preview: 'foto', last_message_type: 'text+image' })), 'text')
  assert.equal(previewKind(chat('x', { last_message_preview: null, last_message_type: 'image' })), 'image')
  assert.equal(previewKind(chat('x', { last_message_preview: null, last_message_type: null })), 'none')
})

test('isOwnLastMessage: solo el propio usuario, nunca los simulados', () => {
  assert.equal(isOwnLastMessage({ last_message_sender_id: 'me' }, 'me'), true)
  assert.equal(isOwnLastMessage({ last_message_sender_id: 'other' }, 'me'), false)
  assert.equal(isOwnLastMessage({ last_message_sender_id: 'sim:user' }, 'me'), false)
  assert.equal(isOwnLastMessage({ last_message_sender_id: 'sim:admin' }, 'me'), false)
  assert.equal(isOwnLastMessage({ last_message_sender_id: null }, null), false)
  assert.equal(isOwnLastMessage({ last_message_sender_id: null }, 'me'), false)
})

test('otherNotice: desactivado manda sobre bloqueado', () => {
  assert.equal(otherNotice({ is_active: true, banned: false }), null)
  assert.equal(otherNotice({ is_active: true, banned: true }), 'banned')
  assert.equal(otherNotice({ is_active: false, banned: false }), 'inactive')
  assert.equal(otherNotice({ is_active: false, banned: true }), 'inactive')
})

// --- acciones por rol y estado ---

test('getInboxActions: matriz rol x estado', () => {
  assert.deepEqual(getInboxActions({ viewerRole: 'admin', status: 'open' }), ['close', 'delete'])
  assert.deepEqual(getInboxActions({ viewerRole: 'admin', status: 'closed' }), ['reopen', 'delete'])
  assert.deepEqual(getInboxActions({ viewerRole: 'agent', status: 'open' }), ['close', 'delete'])
  assert.deepEqual(getInboxActions({ viewerRole: 'agent', status: 'closed' }), ['reopen', 'delete'])
  assert.deepEqual(getInboxActions({ viewerRole: 'client', status: 'open' }), ['delete'])
  assert.deepEqual(getInboxActions({ viewerRole: 'client', status: 'closed' }), ['delete'])
})

test('getInboxActions: rol nulo o desconocido solo puede borrar', () => {
  for (const viewerRole of [null, undefined, '', 'root']) {
    assert.deepEqual(getInboxActions({ viewerRole, status: 'open' }), ['delete'], String(viewerRole))
    assert.deepEqual(getInboxActions({ viewerRole, status: 'closed' }), ['delete'], String(viewerRole))
  }
})

// --- store de la vista ---

const view = () => useInboxViewStore.getState()
beforeEach(() => view().reset())

test('vista: defectos', () => {
  assert.equal(view().statusFilter, 'all')
  assert.equal(view().onlyUnread, false)
  assert.equal(view().filtersOpen, false)
  assert.equal(view().search, '')
  assert.equal(view().page, 1)
})

test('vista: cambiar filtros vuelve a la pagina 1 y dispara la transicion solo si cambia algo', () => {
  const base = view().viewChange
  view().setPage(3)
  view().setStatusFilter('closed')
  assert.equal(view().page, 1)
  assert.equal(view().viewChange, base + 1)
  view().setStatusFilter('closed')
  assert.equal(view().viewChange, base + 1)
  view().toggleOnlyUnread()
  assert.equal(view().onlyUnread, true)
  assert.equal(view().viewChange, base + 2)
})

test('vista: la busqueda cuenta solo si el valor normalizado cambia', () => {
  const base = view().viewChange
  view().setSearch('Ana')
  assert.equal(view().viewChange, base + 1)
  view().setSearch('  ana ')
  assert.equal(view().viewChange, base + 1)
  view().setSearch('bruno')
  assert.equal(view().viewChange, base + 2)
})

test('vista: resetFilters limpia filtros y busqueda sin tocar el panel; reset lo cierra', () => {
  view().toggleFilters()
  view().setStatusFilter('open')
  view().toggleOnlyUnread()
  view().setSearch('x')
  view().resetFilters()
  assert.deepEqual([view().statusFilter, view().onlyUnread, view().search, view().filtersOpen], ['all', false, '', true])
  view().reset()
  assert.equal(view().filtersOpen, false)
})

test('volver del chat abierto a la lista conserva pagina, filtros, busqueda y panel (la vista vive en el store, no en la lista)', () => {
  view().setStatusFilter('closed')
  view().toggleOnlyUnread()
  view().setSearch('ana')
  view().toggleFilters()
  view().changePage(3)
  // abrir un chat desmonta la lista y volver la monta de nuevo: el store no se toca
  const snapshot = { ...view() }
  assert.equal(view().statusFilter, 'closed')
  assert.equal(view().onlyUnread, true)
  assert.equal(view().search, 'ana')
  assert.equal(view().filtersOpen, true)
  assert.equal(view().page, 3)
  assert.equal(view().pageSize, snapshot.pageSize)
  // solo el cierre de sesion lo reinicia
  view().reset()
  assert.equal(view().statusFilter, 'all')
  assert.equal(view().search, '')
  assert.equal(view().page, 1)
})
