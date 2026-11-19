import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFetchGate } from '../src/lib/requestSeq.ts'

function deferred() {
  let resolve: (v: boolean) => void = () => {}
  const promise = new Promise<boolean>((r) => { resolve = r })
  return { promise, resolve }
}

test('una peticion en vuelo se reutiliza y no se lanza otra', async () => {
  const gate = createFetchGate()
  const d = deferred()
  let calls = 0
  const task = () => { calls += 1; return d.promise }
  const a = gate.run(task)
  const b = gate.run(task)
  assert.equal(calls, 1)
  assert.equal(a, b)
  d.resolve(true)
  assert.equal(await a, true)
  await gate.run(async () => true)
  assert.equal(calls, 1)
})

test('al terminar se puede lanzar una nueva peticion', async () => {
  const gate = createFetchGate()
  let calls = 0
  await gate.run(async () => { calls += 1; return true })
  await gate.run(async () => { calls += 1; return true })
  assert.equal(calls, 2)
})

test('isCurrent es true mientras no se invalide', async () => {
  const gate = createFetchGate()
  let current = false
  await gate.run(async (isCurrent) => { current = isCurrent(); return true })
  assert.equal(current, true)
})

test('invalidate descarta la respuesta en vuelo y deja lanzar otra de inmediato', async () => {
  const gate = createFetchGate()
  const old = deferred()
  let oldCurrent: boolean | null = null
  const first = gate.run(async (isCurrent) => {
    await old.promise
    oldCurrent = isCurrent()
    return true
  })
  gate.invalidate()
  let newCurrent: boolean | null = null
  const second = gate.run(async (isCurrent) => { newCurrent = isCurrent(); return true })
  assert.notEqual(first, second)
  old.resolve(true)
  await first
  await second
  assert.equal(oldCurrent, false)
  assert.equal(newCurrent, true)
})
