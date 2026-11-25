// lib/scopeEvents.ts: el widget escucha en el shadow root (eventos propios) y en document solo si pide los de la pagina.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addScopedListener, type ListenTargetLike } from '../src/lib/scopeEvents.ts'

function target() {
  const map = new Map<string, Array<(e: Event) => void>>()
  const t = {
    map,
    addEventListener(type: string, fn: (e: Event) => void) { map.set(type, [...(map.get(type) ?? []), fn]) },
    removeEventListener(type: string, fn: (e: Event) => void) { map.set(type, (map.get(type) ?? []).filter((f) => f !== fn)) },
    count(type: string) { return (map.get(type) ?? []).length },
    fire(type: string, e: object) { for (const f of map.get(type) ?? []) f(e as Event) },
  }
  return t as typeof t & ListenTargetLike
}

test('con shadow root y sin page: solo escucha en el shadow root (Escape solo con foco en el widget)', () => {
  const shadow = target()
  const doc = target()
  const calls: object[] = []
  const off = addScopedListener(shadow, 'keydown', (e: object) => calls.push(e), { doc })
  assert.equal(shadow.count('keydown'), 1)
  assert.equal(doc.count('keydown'), 0)
  shadow.fire('keydown', { k: 1 })
  assert.equal(calls.length, 1)
  off()
  assert.equal(shadow.count('keydown'), 0)
})

test('con shadow root y page: escucha en los dos (clic fuera dentro del widget y en la pagina)', () => {
  const shadow = target()
  const doc = target()
  const calls: object[] = []
  const off = addScopedListener(shadow, 'pointerdown', (e: object) => calls.push(e), { page: true, doc })
  assert.equal(shadow.count('pointerdown'), 1)
  assert.equal(doc.count('pointerdown'), 1)
  off()
  assert.equal(shadow.count('pointerdown'), 0)
  assert.equal(doc.count('pointerdown'), 0)
})

test('sin shadow root (respaldo o fuera de SuportumChat) escucha solo en document, como antes', () => {
  const doc = target()
  const off = addScopedListener(null, 'keydown', () => {}, { doc })
  assert.equal(doc.count('keydown'), 1)
  off()
  assert.equal(doc.count('keydown'), 0)
})

test('el mismo evento que llegue a los dos sitios se atiende una sola vez', () => {
  const shadow = target()
  const doc = target()
  let n = 0
  addScopedListener(shadow, 'pointerdown', () => { n++ }, { page: true, doc })
  const e = { same: true }
  shadow.fire('pointerdown', e)
  doc.fire('pointerdown', e)
  assert.equal(n, 1)
  doc.fire('pointerdown', { other: true })
  assert.equal(n, 2)
})

test('un destino que falla no rompe el registro ni el retiro', () => {
  const bad = { addEventListener() { throw new Error('boom') }, removeEventListener() { throw new Error('boom') } } as ListenTargetLike
  const doc = target()
  const off = addScopedListener(bad, 'keydown', () => {}, { page: true, doc })
  assert.equal(doc.count('keydown'), 1)
  off()
  assert.equal(doc.count('keydown'), 0)
})
