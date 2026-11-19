import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOwnerTracker, ownerKey } from '../src/lib/sessionOwner.ts'

test('la primera reclamacion no cuenta como cambio', () => {
  const t = createOwnerTracker()
  assert.equal(t.claim(ownerKey('u1', 'p1', 'http://x')), false)
})

test('misma clave no cambia, otro usuario, proyecto o apiUrl si', () => {
  const t = createOwnerTracker()
  t.claim(ownerKey('u1', 'p1', 'http://x'))
  assert.equal(t.claim(ownerKey('u1', 'p1', 'http://x')), false)
  assert.equal(t.claim(ownerKey('u2', 'p1', 'http://x')), true)
  assert.equal(t.claim(ownerKey('u2', 'p2', 'http://x')), true)
  assert.equal(t.claim(ownerKey('u2', 'p2', 'http://y')), true)
})

test('clear olvida al dueno', () => {
  const t = createOwnerTracker()
  t.claim('a')
  t.clear()
  assert.equal(t.claim('b'), false)
})

import { ownerSwitched } from '../src/lib/sessionOwner.ts'

test('ownerSwitched: solo cambio real de usuario o proyecto con dueno previo completo', () => {
  assert.equal(ownerSwitched(null, ownerKey('u1', 'p1', 'x')), false)
  assert.equal(ownerSwitched(ownerKey('u1', 'p1', 'x'), ownerKey('u1', 'p1', 'x')), false)
  assert.equal(ownerSwitched(ownerKey('u1', 'p1', 'x'), ownerKey('u2', 'p1', 'x')), true)
  assert.equal(ownerSwitched(ownerKey('u1', 'p1', 'x'), ownerKey('u1', 'p2', 'x')), true)
  assert.equal(ownerSwitched(ownerKey('u1', 'p1', 'x'), ownerKey('u1', 'p1', 'y')), false)
  assert.equal(ownerSwitched(ownerKey('', '', 'x'), ownerKey('u1', 'p1', 'x')), false)
  assert.equal(ownerSwitched(ownerKey(null, null, 'x'), ownerKey('u1', 'p1', 'x')), false)
})
