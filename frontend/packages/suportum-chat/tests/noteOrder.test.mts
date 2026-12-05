// Reorden de notas: mover un indice, destino segun el puntero, desplazamientos, autoscroll, aplicar orden y la cola de envio
// (un solo envio en vuelo, se encola solo el ultimo estado, vuelta atras ante fallo).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyOrder,
  createOrderQueue,
  edgeScrollDelta,
  finalIndexes,
  indexAtPoint,
  isInside,
  moveIndex,
  slotOffsets,
  type OrderSendResult,
  type Rect,
} from '../src/lib/noteOrder.ts'

test('moveIndex mueve hacia delante, hacia atras y acota los extremos', () => {
  assert.deepEqual(moveIndex(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd'])
  assert.deepEqual(moveIndex(['a', 'b', 'c', 'd'], 3, 1), ['a', 'd', 'b', 'c'])
  assert.deepEqual(moveIndex(['a', 'b', 'c'], 1, 99), ['a', 'c', 'b'])
  assert.deepEqual(moveIndex(['a', 'b', 'c'], 1, -5), ['b', 'a', 'c'])
})

test('moveIndex no cambia nada con el mismo indice, fuera de rango o lista vacia, y no muta la entrada', () => {
  const input = ['a', 'b', 'c']
  assert.deepEqual(moveIndex(input, 1, 1), ['a', 'b', 'c'])
  assert.deepEqual(moveIndex(input, 7, 0), ['a', 'b', 'c'])
  assert.deepEqual(moveIndex(input, -1, 0), ['a', 'b', 'c'])
  assert.deepEqual(moveIndex([], 0, 1), [])
  moveIndex(input, 0, 2)
  assert.deepEqual(input, ['a', 'b', 'c'])
})

// Cuadricula de 2 columnas, 4 tarjetas de 100x50 con huecos de 10.
const grid: Rect[] = [
  { left: 0, top: 0, right: 100, bottom: 50 },
  { left: 110, top: 0, right: 210, bottom: 50 },
  { left: 0, top: 60, right: 100, bottom: 110 },
  { left: 110, top: 60, right: 210, bottom: 110 },
]

test('indexAtPoint devuelve la tarjeta bajo el puntero', () => {
  assert.equal(indexAtPoint(grid, 50, 25), 0)
  assert.equal(indexAtPoint(grid, 150, 25), 1)
  assert.equal(indexAtPoint(grid, 50, 90), 2)
  assert.equal(indexAtPoint(grid, 150, 90), 3)
})

test('indexAtPoint en un hueco o fuera usa la tarjeta de centro mas cercano', () => {
  assert.equal(indexAtPoint(grid, 105, 25), 0)
  assert.equal(indexAtPoint(grid, 106, 25), 1)
  assert.equal(indexAtPoint(grid, 500, 500), 3)
  assert.equal(indexAtPoint(grid, -50, -50), 0)
  assert.equal(indexAtPoint([], 1, 1), -1)
})

test('finalIndexes da la nueva posicion de cada elemento', () => {
  assert.deepEqual(finalIndexes(4, 0, 2), [2, 0, 1, 3])
  assert.deepEqual(finalIndexes(4, 3, 1), [0, 2, 3, 1])
  assert.deepEqual(finalIndexes(3, 1, 1), [0, 1, 2])
})

test('slotOffsets: las demas tarjetas ceden hueco y la arrastrada no se desplaza', () => {
  const offsets = slotOffsets(grid, 0, 1)
  assert.deepEqual(offsets[0], { dx: 0, dy: 0 })
  // la tarjeta 1 pasa al hueco 0
  assert.deepEqual(offsets[1], { dx: -110, dy: 0 })
  assert.deepEqual(offsets[2], { dx: 0, dy: 0 })
  assert.deepEqual(offsets[3], { dx: 0, dy: 0 })
  // arrastrar la 0 sobre la 2: la 1 y la 2 retroceden un hueco (la 2 sube de fila)
  const far = slotOffsets(grid, 0, 2)
  assert.deepEqual(far[1], { dx: -110, dy: 0 })
  assert.deepEqual(far[2], { dx: 110, dy: -60 })
})

test('slotOffsets sin cambio de destino no desplaza a nadie', () => {
  for (const o of slotOffsets(grid, 2, 2)) assert.deepEqual(o, { dx: 0, dy: 0 })
})

test('edgeScrollDelta: cero en el centro, negativo arriba, positivo abajo y crece al acercarse al borde', () => {
  assert.equal(edgeScrollDelta(200, 0, 400), 0)
  assert.ok(edgeScrollDelta(10, 0, 400) < 0)
  assert.ok(edgeScrollDelta(390, 0, 400) > 0)
  assert.ok(Math.abs(edgeScrollDelta(2, 0, 400)) > Math.abs(edgeScrollDelta(40, 0, 400)))
  assert.equal(edgeScrollDelta(-100, 0, 400), -18)
  assert.equal(edgeScrollDelta(900, 0, 400), 18)
})

test('edgeScrollDelta no se mueve si el contenedor es demasiado bajo', () => {
  assert.equal(edgeScrollDelta(10, 0, 80), 0)
})

test('isInside: soltar fuera del contenedor se detecta', () => {
  const box = { left: 0, top: 0, right: 100, bottom: 100 }
  assert.equal(isInside(box, 50, 50), true)
  assert.equal(isInside(box, 101, 50), false)
  assert.equal(isInside(box, 50, -1), false)
})

test('applyOrder ordena por ids, ignora repetidos y desconocidos y deja al final lo que falta', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  assert.deepEqual(applyOrder(items, ['c', 'a', 'b']).map((i) => i.id), ['c', 'a', 'b'])
  assert.deepEqual(applyOrder(items, ['c', 'c', 'zzz']).map((i) => i.id), ['c', 'a', 'b'])
  assert.deepEqual(applyOrder(items, []).map((i) => i.id), ['a', 'b', 'c'])
})

function deferred() {
  let resolve!: (r: OrderSendResult) => void
  const promise = new Promise<OrderSendResult>((res) => { resolve = res })
  return { promise, resolve }
}

test('createOrderQueue: un solo envio en vuelo y se encola solo el ultimo estado', async () => {
  const sent: string[][] = []
  const gates: ReturnType<typeof deferred>[] = []
  const failures: string[] = []
  const busy: boolean[] = []
  const q = createOrderQueue(
    (ids) => { sent.push(ids); const g = deferred(); gates.push(g); return g.promise },
    (code) => failures.push(code),
    (b) => busy.push(b),
  )
  const first = q.push(['a', 'b', 'c'])
  assert.equal(q.isBusy(), true)
  void q.push(['b', 'a', 'c'])
  void q.push(['c', 'b', 'a'])
  assert.deepEqual(sent, [['a', 'b', 'c']])
  gates[0].resolve({ ok: true })
  await Promise.resolve()
  await Promise.resolve()
  // al terminar el primero viaja solo el ultimo estado, el intermedio se descarta
  assert.deepEqual(sent, [['a', 'b', 'c'], ['c', 'b', 'a']])
  gates[1].resolve({ ok: true })
  await first
  assert.equal(q.isBusy(), false)
  assert.deepEqual(failures, [])
  assert.deepEqual(busy, [true, false])
})

test('createOrderQueue: un fallo descarta lo encolado, avisa una sola vez y libera la cola', async () => {
  const sent: string[][] = []
  const gates: ReturnType<typeof deferred>[] = []
  const failures: string[] = []
  const q = createOrderQueue(
    (ids) => { sent.push(ids); const g = deferred(); gates.push(g); return g.promise },
    (code) => failures.push(code),
  )
  const first = q.push(['a', 'b'])
  void q.push(['b', 'a'])
  gates[0].resolve({ ok: false, code: 'NETWORK_ERROR' })
  await first
  assert.deepEqual(failures, ['NETWORK_ERROR'])
  assert.deepEqual(sent, [['a', 'b']])
  assert.equal(q.isBusy(), false)
  // la cola vuelve a aceptar envios
  const again = q.push(['b', 'a'])
  gates[1].resolve({ ok: true })
  await again
  assert.deepEqual(sent, [['a', 'b'], ['b', 'a']])
})

test('createOrderQueue: un send que lanza se trata como fallo', async () => {
  const failures: string[] = []
  const q = createOrderQueue(
    async () => { throw new Error('boom') },
    (code) => failures.push(code),
  )
  await q.push(['a'])
  assert.deepEqual(failures, ['INTERNAL_ERROR'])
  assert.equal(q.isBusy(), false)
})
