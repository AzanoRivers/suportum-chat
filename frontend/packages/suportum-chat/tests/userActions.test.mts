// Pruebas de los permisos de acciones sobre usuarios (lib/userActions.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getUserActions, resolveCardTap, withOpenItem, type UserActionContext } from '../src/lib/userActions.ts'

const base: UserActionContext = {
  viewerRole: 'admin',
  targetRole: 'client',
  targetActive: true,
  targetBanned: false,
  isSelf: false,
}
const actions = (patch: Partial<UserActionContext>) => getUserActions({ ...base, ...patch })

test('admin sobre cliente activo y no bloqueado: editar, bloquear y desactivar', () => {
  assert.deepEqual(actions({}), ['edit', 'ban', 'deactivate'])
})

test('admin sobre agente se comporta igual que sobre cliente', () => {
  assert.deepEqual(actions({ targetRole: 'agent' }), ['edit', 'ban', 'deactivate'])
})

test('agent y client no tienen acciones', () => {
  for (const viewerRole of ['agent', 'client']) {
    assert.deepEqual(actions({ viewerRole }), [])
  }
})

test('rol de quien mira nulo, indefinido o desconocido: sin acciones', () => {
  for (const viewerRole of [null, undefined, '', 'Admin', 'root']) {
    assert.deepEqual(actions({ viewerRole }), [])
  }
})

test('uno mismo: nunca hay acciones, ni siquiera siendo admin', () => {
  assert.deepEqual(actions({ isSelf: true }), [])
  assert.deepEqual(actions({ isSelf: true, targetRole: 'admin' }), [])
})

test('objetivo admin: sin bloquear', () => {
  assert.deepEqual(actions({ targetRole: 'admin' }), ['edit', 'deactivate'])
})

test('objetivo inactivo: sin desactivar', () => {
  assert.deepEqual(actions({ targetActive: false }), ['edit', 'ban'])
})

test('objetivo bloqueado: desbloquear en lugar de bloquear', () => {
  assert.deepEqual(actions({ targetBanned: true }), ['edit', 'unban', 'deactivate'])
})

test('bloqueado e inactivo: editar y desbloquear', () => {
  assert.deepEqual(actions({ targetBanned: true, targetActive: false }), ['edit', 'unban'])
})

test('admin inactivo: solo editar', () => {
  assert.deepEqual(actions({ targetRole: 'admin', targetActive: false }), ['edit'])
})

test('toque en la tarjeta: con raton o sin acciones abre; en tactil con acciones selecciona primero', () => {
  assert.equal(resolveCardTap({ hasActions: true, selected: false, canHover: true }), 'open')
  assert.equal(resolveCardTap({ hasActions: false, selected: false, canHover: false }), 'open')
  assert.equal(resolveCardTap({ hasActions: true, selected: false, canHover: false }), 'select')
  assert.equal(resolveCardTap({ hasActions: true, selected: true, canHover: false }), 'open')
})

test('menu de la tarjeta: "open" va primero y solo hay menu si hay acciones', () => {
  assert.deepEqual(withOpenItem(['edit', 'ban', 'deactivate']), ['open', 'edit', 'ban', 'deactivate'])
  assert.deepEqual(withOpenItem(['delete']), ['open', 'delete'])
  assert.deepEqual(withOpenItem([]), [])
})

test('"open" no altera la matriz de acciones permitidas', () => {
  assert.deepEqual(actions({}), ['edit', 'ban', 'deactivate'])
  assert.ok(!(actions({}) as string[]).includes('open'))
})
