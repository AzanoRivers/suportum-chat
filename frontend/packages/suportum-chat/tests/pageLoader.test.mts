// Pruebas de la carga de paginas dirigida por el servidor (lib/pageLoader) y del retraso de acciones repetidas (lib/debounce):
// la ultima consulta gana, una respuesta vieja se descarta, la misma consulta reutiliza la peticion en vuelo, un fallo
// conserva lo que ya se mostraba y el debounce corre una sola vez.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPageLoader } from '../src/lib/pageLoader.ts'
import { createDebouncer, type TimerApi } from '../src/lib/debounce.ts'

interface Deferred {
  query: string
  resolve: (value: string | null) => void
  reject: () => void
}

// Un "servidor" que responde cuando el test lo decide, y un estado como el del store (conserva lo mostrado hasta que llega algo).
function setup() {
  const calls: Deferred[] = []
  const events: string[] = []
  const state = { shown: null as string | null, shownQuery: null as string | null, failed: false, loading: 0 }
  const loader = createPageLoader<string>({
    fetchPage: (query) =>
      new Promise<string | null>((resolve, reject) => {
        calls.push({ query, resolve, reject: () => reject(new Error('red')) })
      }),
    onStart: (query) => {
      state.loading += 1
      events.push(`start:${query}`)
    },
    onApplied: (data, query) => {
      state.shown = data
      state.shownQuery = query
      state.failed = false
      events.push(`applied:${query}`)
    },
    onFailed: (query) => {
      state.failed = true
      events.push(`failed:${query}`)
    },
  })
  return { loader, calls, events, state }
}

test('una carga normal aplica la respuesta', async () => {
  const { loader, calls, state } = setup()
  const done = loader.load('p1')
  calls[0].resolve('pagina 1')
  assert.equal(await done, true)
  assert.equal(state.shown, 'pagina 1')
  assert.equal(state.shownQuery, 'p1')
})

test('la ultima consulta gana: la respuesta vieja se descarta aunque llegue despues', async () => {
  const { loader, calls, events, state } = setup()
  const first = loader.load('p1')
  const second = loader.load('p2')
  assert.equal(calls.length, 2)
  // Llega primero la nueva y luego la vieja: la vieja no pisa a la nueva.
  calls[1].resolve('pagina 2')
  assert.equal(await second, true)
  calls[0].resolve('pagina 1')
  assert.equal(await first, false)
  assert.equal(state.shown, 'pagina 2')
  assert.equal(state.shownQuery, 'p2')
  assert.ok(!events.includes('applied:p1'))
})

test('la respuesta vieja que llega ANTES que la nueva tampoco se aplica', async () => {
  const { loader, calls, state } = setup()
  const first = loader.load('p1')
  const second = loader.load('p2')
  calls[0].resolve('pagina 1')
  assert.equal(await first, false)
  assert.equal(state.shown, null)
  calls[1].resolve('pagina 2')
  assert.equal(await second, true)
  assert.equal(state.shown, 'pagina 2')
})

test('la misma consulta reutiliza la peticion en vuelo', async () => {
  const { loader, calls } = setup()
  const a = loader.load('p1')
  const b = loader.load('p1')
  assert.equal(calls.length, 1)
  calls[0].resolve('x')
  assert.deepEqual(await Promise.all([a, b]), [true, true])
})

test('force descarta la peticion en vuelo aunque sea la misma consulta', async () => {
  const { loader, calls, state } = setup()
  const a = loader.load('p1')
  const b = loader.load('p1', true)
  assert.equal(calls.length, 2)
  calls[1].resolve('fresca')
  assert.equal(await b, true)
  calls[0].resolve('vieja')
  assert.equal(await a, false)
  assert.equal(state.shown, 'fresca')
})

test('un fallo conserva la pagina anterior y marca el error; el siguiente exito lo limpia', async () => {
  const { loader, calls, state } = setup()
  const ok = loader.load('p1')
  calls[0].resolve('pagina 1')
  await ok
  const bad = loader.load('p2')
  calls[1].reject()
  assert.equal(await bad, false)
  assert.equal(state.failed, true)
  assert.equal(state.shown, 'pagina 1')
  assert.equal(state.shownQuery, 'p1')
  const again = loader.load('p2')
  calls[2].resolve('pagina 2')
  assert.equal(await again, true)
  assert.equal(state.failed, false)
})

test('una respuesta que no sirve (null) cuenta como fallo y no toca lo mostrado', async () => {
  const { loader, calls, state } = setup()
  const ok = loader.load('p1')
  calls[0].resolve('pagina 1')
  await ok
  const bad = loader.load('p2')
  calls[1].resolve(null)
  assert.equal(await bad, false)
  assert.equal(state.failed, true)
  assert.equal(state.shown, 'pagina 1')
})

test('un fallo viejo tras una consulta nueva no marca error', async () => {
  const { loader, calls, state } = setup()
  const first = loader.load('p1')
  const second = loader.load('p2')
  calls[0].reject()
  assert.equal(await first, false)
  assert.equal(state.failed, false)
  calls[1].resolve('pagina 2')
  await second
  assert.equal(state.shown, 'pagina 2')
})

test('invalidate (cambio de sesion) descarta lo que estaba en vuelo y permite cargar de nuevo', async () => {
  const { loader, calls, state } = setup()
  const old = loader.load('p1')
  loader.invalidate()
  calls[0].resolve('de otra sesion')
  assert.equal(await old, false)
  assert.equal(state.shown, null)
  const next = loader.load('p1')
  assert.equal(calls.length, 2)
  calls[1].resolve('nueva')
  assert.equal(await next, true)
  assert.equal(state.shown, 'nueva')
})

// Temporizadores falsos: el test los dispara a mano.
function fakeTimers() {
  const pending = new Map<number, () => void>()
  let next = 1
  const api: TimerApi = {
    set: (fn) => {
      const id = next++
      pending.set(id, fn)
      return id
    },
    clear: (handle) => { pending.delete(handle as number) },
  }
  const fire = () => {
    const fns = [...pending.values()]
    pending.clear()
    fns.forEach((fn) => fn())
  }
  return { api, fire, count: () => pending.size }
}

test('debounce: varias peticiones seguidas corren la accion una sola vez', () => {
  const timers = fakeTimers()
  let runs = 0
  const d = createDebouncer(() => { runs += 1 }, 600, timers.api)
  d.call()
  d.call()
  d.call()
  assert.equal(timers.count(), 1)
  assert.equal(d.pending(), true)
  assert.equal(runs, 0)
  timers.fire()
  assert.equal(runs, 1)
  assert.equal(d.pending(), false)
})

test('debounce: cada peticion reinicia la espera y una nueva tras correr vuelve a esperar', () => {
  const timers = fakeTimers()
  let runs = 0
  const d = createDebouncer(() => { runs += 1 }, 600, timers.api)
  d.call()
  d.call()
  timers.fire()
  d.call()
  timers.fire()
  assert.equal(runs, 2)
})

test('debounce: cancel descarta la accion pendiente y es seguro sin nada pendiente', () => {
  const timers = fakeTimers()
  let runs = 0
  const d = createDebouncer(() => { runs += 1 }, 600, timers.api)
  d.cancel()
  d.call()
  d.cancel()
  assert.equal(d.pending(), false)
  timers.fire()
  assert.equal(runs, 0)
})

test('debounce: pide el retraso indicado al temporizador', () => {
  const asked: number[] = []
  const d = createDebouncer(() => {}, 300, { set: (_fn, ms) => { asked.push(ms); return 1 }, clear: () => {} })
  d.call()
  assert.deepEqual(asked, [300])
})
