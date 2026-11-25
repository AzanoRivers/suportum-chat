// Pruebas del store del Buzon (store/inboxStore.ts): upsert, quitar, reset, persistencia de los no leidos y el punto del
// icono derivado, mas el mapeo de codigos de error a i18n (lib/directErrors.ts).
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { inboxGate, selectInboxDot, useInboxStore } from '../src/store/inboxStore.ts'
import { hasUnread, removeChat, totalUnread, upsertChat, type DirectChat } from '../src/lib/inboxState.ts'
import {
  DIRECT_ERROR_CODES, DIRECT_SOCKET_ERROR_CODES, directErrorKey, isDirectSocketError,
} from '../src/lib/directErrors.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

function chat(id: string, patch: Partial<DirectChat> = {}): DirectChat {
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
    other: { id: `u-${id}`, username: id, role: 'client', is_active: true, banned: false },
    ...patch,
  }
}

const store = () => useInboxStore.getState()
const dot = () => selectInboxDot(store())
beforeEach(() => store().reset())

test('estado inicial: vacio, sin cargar y sin punto', () => {
  assert.deepEqual(store().chats, [])
  assert.deepEqual([store().isLoading, store().hasLoaded, store().failed], [false, false, false])
  assert.equal(dot(), false)
})

test('carga: la primera muestra cargando; setChats la completa', () => {
  store().startLoad()
  assert.equal(store().isLoading, true)
  store().setChats([chat('a'), chat('b')])
  assert.deepEqual([store().isLoading, store().hasLoaded, store().failed], [false, true, false])
  assert.equal(store().chats.length, 2)
})

test('refresco silencioso: con datos cargados no vuelve a mostrar cargando', () => {
  store().setChats([chat('a')])
  store().startLoad()
  assert.equal(store().isLoading, false)
})

test('un fallo conserva los datos y marca failed; el siguiente exito lo limpia', () => {
  store().setChats([chat('a')])
  store().setFailed()
  assert.equal(store().failed, true)
  assert.equal(store().hasLoaded, true)
  assert.equal(store().chats.length, 1)
  store().setChats([chat('a'), chat('b')])
  assert.equal(store().failed, false)
})

test('direct:updated (upsert): agrega un chat nuevo, reemplaza el existente y no duplica', () => {
  store().setChats([chat('a', { unread_count: 1 })])
  store().upsertChat(chat('b'))
  assert.deepEqual(store().chats.map((c) => c.id).sort(), ['a', 'b'])
  store().upsertChat(chat('a', { unread_count: 4, last_message_preview: 'hola' }))
  assert.equal(store().chats.length, 2)
  const a = store().chats.find((c) => c.id === 'a')
  assert.equal(a?.unread_count, 4)
  assert.equal(a?.last_message_preview, 'hola')
})

test('direct:removed: quita el chat; uno que no esta no cambia nada', () => {
  store().setChats([chat('a'), chat('b')])
  store().removeChat('a')
  assert.deepEqual(store().chats.map((c) => c.id), ['b'])
  const before = store().chats
  store().removeChat('zzz')
  assert.equal(store().chats, before)
})

test('reset: descarta todo y vuelve al estado inicial', () => {
  store().setChats([chat('a', { unread_count: 2 })])
  store().setFailed()
  store().reset()
  assert.deepEqual(store().chats, [])
  assert.deepEqual([store().isLoading, store().hasLoaded, store().failed], [false, false, false])
  assert.equal(dot(), false)
})

test('reset invalida lo que estaba en vuelo: su respuesta se descarta', async () => {
  let release: (v: boolean) => void = () => {}
  const first = inboxGate.run(async (isCurrent) => {
    await new Promise<boolean>((resolve) => { release = resolve })
    return isCurrent()
  })
  store().reset()
  release(true)
  assert.equal(await first, false)
})

// --- no leidos persistentes y punto del icono ---

test('el punto del icono se enciende con cualquier chat con no leidos y se apaga cuando todos estan en 0', () => {
  store().setChats([chat('a'), chat('b')])
  assert.equal(dot(), false)
  store().upsertChat(chat('b', { unread_count: 2 }))
  assert.equal(dot(), true)
  store().upsertChat(chat('a', { unread_count: 1 }))
  assert.equal(dot(), true)
  store().upsertChat(chat('b', { unread_count: 0 }))
  assert.equal(dot(), true)
  store().upsertChat(chat('a', { unread_count: 0 }))
  assert.equal(dot(), false)
})

test('hidratacion: los no leidos salen de la lista del servidor, no de la memoria', () => {
  store().setChats([chat('a', { unread_count: 5 })])
  assert.equal(dot(), true)
  // Una recarga completa (otra pestana, reconexion) que trae 0 apaga el punto.
  store().setChats([chat('a', { unread_count: 0 })])
  assert.equal(dot(), false)
})

test('borrar el chat con no leidos apaga su aporte al punto', () => {
  store().setChats([chat('a', { unread_count: 3 }), chat('b')])
  store().removeChat('a')
  assert.equal(dot(), false)
})

test('helpers puros: hasUnread, totalUnread, upsertChat y removeChat', () => {
  const list = [chat('a', { unread_count: 2 }), chat('b', { unread_count: 3 })]
  assert.equal(hasUnread(list), true)
  assert.equal(hasUnread([]), false)
  assert.equal(totalUnread(list), 5)
  assert.equal(upsertChat(list, chat('a', { unread_count: 0 })).length, 2)
  assert.equal(upsertChat(list, chat('z')).length, 3)
  assert.equal(removeChat(list, 'nope'), list)
  assert.equal(removeChat(list, 'a').length, 1)
})

// --- errores ---

test('todo codigo del Buzon tiene texto en ingles y en espanol', () => {
  const errorsEn = en.errors as Record<string, string>
  const errorsEs = es.errors as Record<string, string>
  for (const code of DIRECT_ERROR_CODES) {
    assert.ok(typeof errorsEn[code] === 'string' && errorsEn[code] !== '', `en.errors.${code}`)
    assert.ok(typeof errorsEs[code] === 'string' && errorsEs[code] !== '', `es.errors.${code}`)
  }
})

test('directErrorKey: codigo conocido a su clave, desconocido al error generico', () => {
  assert.equal(directErrorKey('DIRECT_CLOSED'), 'errors.DIRECT_CLOSED')
  assert.equal(directErrorKey('TARGET_INACTIVE'), 'errors.TARGET_INACTIVE')
  for (const code of ['CANNOT_CHAT_SELF', 'NOT_A_DIRECT_CHAT', 'TARGET_NOT_PARTICIPANT', 'DIRECT_NOT_CLOSED']) {
    assert.equal(directErrorKey(code), `errors.${code}`)
  }
  assert.equal(directErrorKey('ALGO_NUEVO'), 'errors.INTERNAL_ERROR')
  assert.equal(directErrorKey(undefined), 'errors.INTERNAL_ERROR')
  assert.equal(directErrorKey(42), 'errors.INTERNAL_ERROR')
})

test('errores de envio por socket: los del brief se muestran, el resto no', () => {
  assert.deepEqual(
    [...DIRECT_SOCKET_ERROR_CODES].sort(),
    ['DIRECT_CLOSED', 'DIRECT_HIDDEN', 'FORBIDDEN_ROOM', 'TARGET_INACTIVE', 'USER_BANNED', 'USER_INACTIVE'],
  )
  for (const code of DIRECT_SOCKET_ERROR_CODES) assert.equal(isDirectSocketError(code), true, code)
  assert.equal(isDirectSocketError('RATE_LIMITED'), false)
  assert.equal(isDirectSocketError(undefined), false)
})

test('los textos nuevos no usan el guion largo', () => {
  const inbox = JSON.stringify([en.inbox, es.inbox, en.errors, es.errors])
  assert.equal(inbox.includes(String.fromCharCode(0x2014)), false)
})
