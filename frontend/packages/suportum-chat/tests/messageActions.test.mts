// Pruebas de los permisos de acciones sobre mensajes (lib/messageActions.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canDeleteMessage, getMessageActions } from '../src/lib/messageActions.ts'

test('admin tiene la accion delete', () => {
  assert.deepEqual(getMessageActions('admin'), ['delete'])
  assert.equal(canDeleteMessage('admin'), true)
})

test('client y agent no tienen acciones', () => {
  for (const role of ['client', 'agent']) {
    assert.deepEqual(getMessageActions(role), [])
    assert.equal(canDeleteMessage(role), false)
  }
})

test('rol nulo, indefinido o desconocido no tiene acciones', () => {
  for (const role of [null, undefined, '', 'Admin', 'root']) {
    assert.deepEqual(getMessageActions(role), [])
    assert.equal(canDeleteMessage(role), false)
  }
})
