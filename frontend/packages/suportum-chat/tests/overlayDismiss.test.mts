// Cierre por clic en el velo y foco atrapado de los modales (f34). Funciones puras.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isBackdropClick, trapTarget } from '../src/lib/overlayDismiss.ts'

test('isBackdropClick: solo cierra si bajo y subio en el velo', () => {
  const backdrop = {}
  const card = {}
  assert.equal(isBackdropClick(true, backdrop, backdrop), true)
  assert.equal(isBackdropClick(false, backdrop, backdrop), false)
  assert.equal(isBackdropClick(true, card, backdrop), false)
})

test('trapTarget: da la vuelta en los extremos y deja pasar el resto', () => {
  assert.equal(trapTarget(0, -1, false), null)
  assert.equal(trapTarget(3, 2, false), 0)
  assert.equal(trapTarget(3, 0, false), null)
  assert.equal(trapTarget(3, -1, false), 0)
  assert.equal(trapTarget(3, 0, true), 2)
  assert.equal(trapTarget(3, -1, true), 2)
  assert.equal(trapTarget(3, 1, true), null)
})
