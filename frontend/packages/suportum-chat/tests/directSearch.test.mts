// Pruebas del buscador del modal "Iniciar chat directo" (lib/directSearch.ts) y de quien ve el boton (lib/inboxActions.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  IDLE_VIEW, SEARCH_DEBOUNCE_MS, SEARCH_MAX_LENGTH, SEARCH_MAX_RESULTS, createDirectSearch, firstSelectableIndex,
  isUserSelectable, nextActiveIndex, normalizeDirectQuery, prepareResults, type SearchTimers, type SearchView,
} from '../src/lib/directSearch.ts'
import { canStartChat } from '../src/lib/inboxActions.ts'
import type { DirectSearchUser, SearchUsersResult } from '../src/lib/inboxApi.ts'

const user = (id: string, username = id, banned = false, role: DirectSearchUser['role'] = 'client'): DirectSearchUser => ({
  id, username, role, banned,
})

// Reloj falso: los temporizadores solo avanzan cuando se pide.
function fakeTimers() {
  let now = 0
  let nextId = 1
  const pending = new Map<number, { at: number; fn: () => void }>()
  const timers: SearchTimers = {
    set: (fn, ms) => {
      const id = nextId++
      pending.set(id, { at: now + ms, fn })
      return id
    },
    clear: (h) => { pending.delete(h as number) },
  }
  return {
    timers,
    pendingCount: () => pending.size,
    advance: (ms: number) => {
      now += ms
      for (const [id, t] of [...pending]) {
        if (t.at <= now) { pending.delete(id); t.fn() }
      }
    },
  }
}

// Peticiones controlables: cada una se resuelve a mano y en el orden que se quiera.
function deferredFetch() {
  const calls: { query: string; resolve: (r: SearchUsersResult) => void }[] = []
  const fetch = (query: string) => new Promise<SearchUsersResult>((resolve) => { calls.push({ query, resolve }) })
  return { fetch, calls }
}

const flush = () => new Promise<void>((r) => setImmediate(r))

function setup(debounceMs = SEARCH_DEBOUNCE_MS) {
  const clock = fakeTimers()
  const net = deferredFetch()
  const views: SearchView[] = []
  const search = createDirectSearch({ fetch: net.fetch, onView: (v) => views.push(v), debounceMs, timers: clock.timers })
  return { clock, net, views, search, last: () => views[views.length - 1] }
}

// --- normalizacion y limites ---

test('normalizeDirectQuery: recorta, colapsa espacios y limita a 40', () => {
  assert.equal(normalizeDirectQuery('  ana   maria  '), 'ana maria')
  assert.equal(normalizeDirectQuery(''), '')
  assert.equal(normalizeDirectQuery('   '), '')
  assert.equal(normalizeDirectQuery('a'), 'a')
  assert.equal(normalizeDirectQuery(null), '')
  assert.equal(normalizeDirectQuery(42), '')
  assert.equal(normalizeDirectQuery('x'.repeat(60)).length, SEARCH_MAX_LENGTH)
  assert.equal(normalizeDirectQuery(`${'x'.repeat(39)} yyy`), 'x'.repeat(39))
})

test('prepareResults: como mucho 10, sin repetidos ni invalidos, en orden', () => {
  const many = Array.from({ length: 15 }, (_, i) => user(`u${i}`))
  assert.equal(prepareResults(many).length, SEARCH_MAX_RESULTS)
  assert.deepEqual(prepareResults(many).map((u) => u.id), many.slice(0, 10).map((u) => u.id))
  assert.deepEqual(prepareResults([user('a'), user('a'), user('b')]).map((u) => u.id), ['a', 'b'])
  assert.deepEqual(prepareResults([null, 3, { id: '', username: 'x' }, { id: 'ok', username: 'ok' }]).map((u) => u.id), ['ok'])
  assert.deepEqual(prepareResults('no es lista'), [])
  assert.deepEqual(prepareResults(undefined), [])
})

test('los bloqueados no se pueden elegir y la navegacion los salta', () => {
  assert.equal(isUserSelectable(user('a')), true)
  assert.equal(isUserSelectable(user('b', 'b', true)), false)
  const list = [user('a', 'a', true), user('b'), user('c', 'c', true), user('d')]
  assert.equal(firstSelectableIndex(list), 1)
  assert.equal(nextActiveIndex(list, 1, 'ArrowDown'), 3)
  assert.equal(nextActiveIndex(list, 3, 'ArrowDown'), 1)
  assert.equal(nextActiveIndex(list, 1, 'ArrowUp'), 3)
  assert.equal(nextActiveIndex(list, 3, 'ArrowUp'), 1)
  assert.equal(nextActiveIndex(list, 3, 'Home'), 1)
  assert.equal(nextActiveIndex(list, 1, 'End'), 3)
  assert.equal(nextActiveIndex(list, -1, 'ArrowDown'), 1)
  assert.equal(nextActiveIndex(list, -1, 'ArrowUp'), 3)
  const allBanned = [user('a', 'a', true), user('b', 'b', true)]
  assert.equal(firstSelectableIndex(allBanned), -1)
  assert.equal(nextActiveIndex(allBanned, -1, 'ArrowDown'), -1)
  assert.equal(nextActiveIndex([], -1, 'End'), -1)
})

// --- secuencia: debounce y descarte de respuestas viejas ---

test('debounce: varias teclas seguidas hacen una sola peticion con la ultima consulta', async () => {
  const { clock, net, search, last } = setup()
  search.input('a')
  clock.advance(100)
  search.input('an')
  clock.advance(100)
  search.input('ana')
  assert.equal(net.calls.length, 0)
  assert.equal(last().pending, true)
  clock.advance(SEARCH_DEBOUNCE_MS)
  assert.equal(net.calls.length, 1)
  assert.equal(net.calls[0].query, 'ana')
  net.calls[0].resolve({ ok: true, users: [user('1', 'ana')] })
  await flush()
  assert.equal(last().phase, 'results')
  assert.equal(last().pending, false)
  assert.deepEqual(last().users.map((u) => u.id), ['1'])
})

test('descarta la respuesta vieja aunque llegue despues de la nueva', async () => {
  const { clock, net, search, last } = setup()
  search.input('an')
  clock.advance(SEARCH_DEBOUNCE_MS)
  search.input('ana')
  clock.advance(SEARCH_DEBOUNCE_MS)
  assert.deepEqual(net.calls.map((c) => c.query), ['an', 'ana'])
  // la nueva llega primero
  net.calls[1].resolve({ ok: true, users: [user('new', 'ana')] })
  await flush()
  // la vieja llega tarde: no pisa el resultado
  net.calls[0].resolve({ ok: true, users: [user('old', 'anibal')] })
  await flush()
  assert.deepEqual(last().users.map((u) => u.id), ['new'])
  assert.equal(last().query, 'ana')
})

test('descarta la respuesta vieja que llega ANTES de que se pida la nueva y se queda pendiente', async () => {
  const { clock, net, search, last } = setup()
  search.input('an')
  clock.advance(SEARCH_DEBOUNCE_MS)
  search.input('ana')
  net.calls[0].resolve({ ok: true, users: [user('old')] })
  await flush()
  // la vieja ya no cuenta: la vista sigue pendiente de la nueva y sin resultados viejos
  assert.equal(last().pending, true)
  assert.deepEqual(last().users, [])
})

test('limpiar el campo cancela lo pendiente y lo que esta en vuelo', async () => {
  const { clock, net, search, last } = setup()
  search.input('ana')
  clock.advance(SEARCH_DEBOUNCE_MS)
  search.input('   ')
  assert.deepEqual(last(), IDLE_VIEW)
  net.calls[0].resolve({ ok: true, users: [user('1')] })
  await flush()
  assert.deepEqual(last(), IDLE_VIEW)
  search.input('b')
  search.input('')
  assert.equal(clock.pendingCount(), 0)
  clock.advance(1000)
  assert.equal(net.calls.length, 1)
})

test('sin coincidencias, error de red y reintento', async () => {
  const { clock, net, search, last } = setup()
  search.input('zzz')
  clock.advance(SEARCH_DEBOUNCE_MS)
  net.calls[0].resolve({ ok: true, users: [] })
  await flush()
  assert.equal(last().phase, 'empty')
  search.input('boom')
  clock.advance(SEARCH_DEBOUNCE_MS)
  net.calls[1].resolve({ ok: false, code: 'NETWORK_ERROR' })
  await flush()
  assert.equal(last().phase, 'error')
  assert.deepEqual(last().users, [])
  // repetir la misma consulta tras un error la vuelve a pedir
  search.input('boom')
  clock.advance(SEARCH_DEBOUNCE_MS)
  assert.equal(net.calls.length, 3)
  net.calls[2].resolve({ ok: true, users: [user('1', 'boom')] })
  await flush()
  assert.equal(last().phase, 'results')
})

test('una peticion que rechaza la promesa es un estado de error, no una excepcion', async () => {
  const clock = fakeTimers()
  const views: SearchView[] = []
  const search = createDirectSearch({
    fetch: () => Promise.reject(new Error('boom')),
    onView: (v) => views.push(v),
    timers: clock.timers,
  })
  search.input('ana')
  clock.advance(SEARCH_DEBOUNCE_MS)
  await flush()
  assert.equal(views[views.length - 1].phase, 'error')
})

test('escribir lo mismo (tras normalizar) no repite la peticion', async () => {
  const { clock, net, search, last } = setup()
  search.input('ana')
  clock.advance(SEARCH_DEBOUNCE_MS)
  net.calls[0].resolve({ ok: true, users: [user('1', 'ana')] })
  await flush()
  search.input('  ana ')
  clock.advance(1000)
  assert.equal(net.calls.length, 1)
  assert.equal(last().phase, 'results')
})

test('limita a 10 resultados aunque el servidor mande mas, y conserva los previos mientras llega lo nuevo', async () => {
  const { clock, net, search, last } = setup()
  search.input('a')
  clock.advance(SEARCH_DEBOUNCE_MS)
  net.calls[0].resolve({ ok: true, users: Array.from({ length: 14 }, (_, i) => user(`u${i}`)) })
  await flush()
  assert.equal(last().users.length, SEARCH_MAX_RESULTS)
  const before = last().users
  search.input('ab')
  assert.equal(last().pending, true)
  assert.equal(last().users, before)
})

test('dispose: nada en vuelo vuelve a tocar la interfaz', async () => {
  const { clock, net, search, views } = setup()
  search.input('ana')
  clock.advance(SEARCH_DEBOUNCE_MS)
  const count = views.length
  search.dispose()
  net.calls[0].resolve({ ok: true, users: [user('1')] })
  await flush()
  search.input('otra')
  assert.equal(views.length, count)
})

// --- quien ve el boton ---

test('canStartChat: solo admin y agent; client, rol desconocido y sin sesion nunca', () => {
  assert.equal(canStartChat('admin'), true)
  assert.equal(canStartChat('agent'), true)
  assert.equal(canStartChat('client'), false)
  assert.equal(canStartChat('superuser'), false)
  assert.equal(canStartChat(''), false)
  assert.equal(canStartChat(null), false)
  assert.equal(canStartChat(undefined), false)
})
