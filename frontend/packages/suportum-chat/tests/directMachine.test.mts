// Pruebas de la maquina de directos (lib/machines/directMachine.ts) contra el contrato JSON del backend, y de la
// politica de acceso por rol a las apps del escritorio (appsForRole / canSeeApp).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import contract from '../src/lib/machines/directMachine.contract.json' with { type: 'json' }
import {
  ADMIN_ONLY_APPS, DIRECT_MARKERS, GUARD_NAMES, PREVIEW_MAX_LENGTH, appsForRole, canClose, canDelete, canOpen, canRead,
  canReopen, canSeeApp, canSend, directMachine, orderAppsForRole, stateOf,
} from '../src/lib/machines/directMachine.ts'
import { ADMIN_APP_IDS, AGENT_APP_IDS, CLIENT_APP_IDS, VIEW_APP_IDS } from '../src/lib/launcherApps.ts'

const code = (d: { ok: boolean; code?: string }) => (d.ok ? null : d.code)

// --- el contrato ---

test('contrato: forma esperada', () => {
  assert.equal(contract.name, 'direct')
  assert.equal(contract.initial, 'new')
  assert.deepEqual(contract.states.map((s) => s.name), ['new', 'open', 'closed'])
  assert.deepEqual(contract.events, ['open', 'send', 'close', 'reopen', 'delete', 'read'])
  assert.deepEqual(contract.meta.statuses, ['open', 'closed'])
  assert.deepEqual(contract.meta.staff_roles, ['admin', 'agent'])
  assert.equal(PREVIEW_MAX_LENGTH, 80)
  assert.deepEqual(DIRECT_MARKERS, { closed: 'direct_closed', reopened: 'direct_reopened' })
})

test('la maquina construida coincide con el contrato (toDict igual al JSON)', () => {
  assert.deepEqual(directMachine.toDict(), contract)
  assert.deepEqual(directMachine.validate(), [])
})

test('toda guarda del contrato esta implementada aqui y ninguna sobra', () => {
  assert.deepEqual([...directMachine.unresolvedGuards], [])
  const used = new Set(contract.transitions.flatMap((t) => t.guards))
  for (const name of used) assert.ok(GUARD_NAMES.includes(name), `guarda sin implementar: ${name}`)
  for (const name of GUARD_NAMES) assert.ok(used.has(name), `guarda que ya no existe: ${name}`)
})

test('stateOf: sin chat es new', () => {
  assert.equal(stateOf(null), 'new')
  assert.equal(stateOf(undefined), 'new')
  assert.equal(stateOf('open'), 'open')
  assert.equal(stateOf('closed'), 'closed')
  assert.equal(stateOf('otra'), 'new')
})

// --- abrir ---

test('open: solo el staff; client nunca inicia', () => {
  assert.equal(canOpen({ role: 'admin' }).ok, true)
  assert.equal(canOpen({ role: 'agent' }).ok, true)
  assert.equal(code(canOpen({ role: 'client' })), 'FORBIDDEN')
  assert.equal(code(canOpen({ role: null })), 'FORBIDDEN')
  assert.equal(code(canOpen({ role: undefined })), 'FORBIDDEN')
})

test('open: orden de guardas, el primer fallo gana', () => {
  assert.equal(code(canOpen({ role: 'client', isSelf: true })), 'FORBIDDEN')
  assert.equal(code(canOpen({ role: 'admin', targetExists: false, isSelf: true })), 'USER_NOT_FOUND')
  assert.equal(code(canOpen({ role: 'admin', sameProject: false })), 'USER_NOT_FOUND')
  assert.equal(code(canOpen({ role: 'admin', isSelf: true, targetActive: false })), 'CANNOT_CHAT_SELF')
  assert.equal(code(canOpen({ role: 'admin', targetActive: false, targetBanned: true })), 'TARGET_INACTIVE')
  assert.equal(code(canOpen({ role: 'admin', targetBanned: true })), 'TARGET_BANNED')
})

test('open: es idempotente con un chat existente (abierto o cerrado)', () => {
  assert.deepEqual(canOpen({ role: 'admin', existingStatus: 'open' }), { ok: true, target: 'open' })
  assert.equal(canOpen({ role: 'admin', existingStatus: 'closed' }).ok, true)
  assert.equal(code(canOpen({ role: 'agent', existingStatus: 'open', targetActive: false })), 'TARGET_INACTIVE')
})

// --- enviar ---

test('send: abierto deja escribir; cerrado no', () => {
  assert.equal(canSend({ chatStatus: 'open' }).ok, true)
  assert.equal(code(canSend({ chatStatus: 'closed' })), 'DIRECT_CLOSED')
  assert.equal(code(canSend({ chatStatus: null })), 'NOT_FOUND')
})

test('send: orden de guardas en abierto', () => {
  assert.equal(code(canSend({ chatStatus: 'open', isMember: false, hidden: true })), 'NOT_A_MEMBER')
  assert.equal(code(canSend({ chatStatus: 'open', senderActive: false, senderBanned: true })), 'USER_INACTIVE')
  assert.equal(code(canSend({ chatStatus: 'open', senderBanned: true, hidden: true })), 'USER_BANNED')
  assert.equal(code(canSend({ chatStatus: 'open', hidden: true, otherActive: false })), 'DIRECT_HIDDEN')
  assert.equal(code(canSend({ chatStatus: 'open', otherActive: false })), 'TARGET_INACTIVE')
})

test('send: en cerrado, las guardas del remitente pesan mas que el cierre y el cierre mas que el otro desactivado', () => {
  assert.equal(code(canSend({ chatStatus: 'closed', senderBanned: true })), 'USER_BANNED')
  assert.equal(code(canSend({ chatStatus: 'closed', hidden: true })), 'DIRECT_HIDDEN')
  assert.equal(code(canSend({ chatStatus: 'closed', otherActive: false })), 'DIRECT_CLOSED')
})

// --- cerrar, reabrir, borrar, leer ---

test('close: solo el staff participante, y solo un chat abierto', () => {
  assert.deepEqual(canClose({ role: 'admin', chatStatus: 'open' }), { ok: true, target: 'closed' })
  assert.deepEqual(canClose({ role: 'agent', chatStatus: 'open' }), { ok: true, target: 'closed' })
  assert.equal(code(canClose({ role: 'client', chatStatus: 'open' })), 'FORBIDDEN')
  assert.equal(code(canClose({ role: 'admin', chatStatus: 'open', isMember: false })), 'NOT_A_MEMBER')
  assert.equal(code(canClose({ role: 'admin', chatStatus: 'closed' })), 'DIRECT_CLOSED')
  assert.equal(code(canClose({ role: 'admin', chatStatus: null })), 'NOT_FOUND')
})

test('reopen: solo el staff participante, y solo un chat cerrado', () => {
  assert.deepEqual(canReopen({ role: 'admin', chatStatus: 'closed' }), { ok: true, target: 'open' })
  assert.deepEqual(canReopen({ role: 'agent', chatStatus: 'closed' }), { ok: true, target: 'open' })
  assert.equal(code(canReopen({ role: 'client', chatStatus: 'closed' })), 'FORBIDDEN')
  assert.equal(code(canReopen({ role: 'admin', chatStatus: 'open' })), 'DIRECT_NOT_CLOSED')
  assert.equal(code(canReopen({ role: 'admin', chatStatus: 'closed', isMember: false })), 'NOT_A_MEMBER')
})

test('delete: cualquier participante, en cualquier estado', () => {
  assert.equal(canDelete({ chatStatus: 'open' }).ok, true)
  assert.equal(canDelete({ chatStatus: 'closed' }).ok, true)
  assert.equal(code(canDelete({ chatStatus: 'open', isMember: false })), 'NOT_A_MEMBER')
  assert.equal(code(canDelete({ chatStatus: null })), 'NOT_FOUND')
})

test('read: participante que no lo tiene oculto', () => {
  assert.equal(canRead({ chatStatus: 'open' }).ok, true)
  assert.equal(canRead({ chatStatus: 'closed' }).ok, true)
  assert.equal(code(canRead({ chatStatus: 'open', hidden: true })), 'DIRECT_HIDDEN')
  assert.equal(code(canRead({ chatStatus: 'open', isMember: false, hidden: true })), 'NOT_A_MEMBER')
})

// --- politica de acceso a las apps ---

test('cada rol ve exactamente las apps del contrato, en su orden', () => {
  assert.deepEqual([...appsForRole('client')], ['chat', 'support', 'orders', 'inbox', 'notes', 'wallet', 'profile'])
  assert.deepEqual([...appsForRole('agent')], ['chat', 'support', 'tickets', 'orders', 'inbox', 'notes', 'wallet', 'profile'])
  assert.deepEqual([...appsForRole('admin')], ['chat', 'support', 'tickets', 'orders', 'users', 'inbox', 'notes', 'wallet', 'settings'])
  for (const role of ['client', 'agent', 'admin'] as const) {
    assert.deepEqual([...appsForRole(role)], contract.meta.apps[role], role)
  }
})

test('Buzon lo ven los tres roles, despues de Usuarios en el de admin', () => {
  for (const role of ['client', 'agent', 'admin']) assert.equal(canSeeApp(role, 'inbox'), true, role)
  const admin = [...appsForRole('admin')]
  assert.equal(admin.indexOf('inbox'), admin.indexOf('users') + 1)
})

test('Wallet la ven los tres roles, justo despues de Notas, y no es solo de personal', () => {
  for (const role of ['client', 'agent', 'admin']) {
    assert.equal(canSeeApp(role, 'wallet'), true, role)
    const apps = [...appsForRole(role)]
    assert.equal(apps.indexOf('wallet'), apps.indexOf('notes') + 1, role)
  }
  assert.equal(canSeeApp(null, 'wallet'), false)
  assert.equal(canSeeApp('root', 'wallet'), false)
})

test('Notas la ven los tres roles, justo despues del Buzon, y no es solo de personal', () => {
  for (const role of ['client', 'agent', 'admin']) {
    assert.equal(canSeeApp(role, 'notes'), true, role)
    const apps = [...appsForRole(role)]
    assert.equal(apps.indexOf('notes'), apps.indexOf('inbox') + 1, role)
  }
  assert.equal(canSeeApp(null, 'notes'), false)
  assert.equal(canSeeApp('root', 'notes'), false)
})

test('client y agent nunca ven users; solo admin', () => {
  assert.deepEqual([...ADMIN_ONLY_APPS], ['users'])
  assert.equal(canSeeApp('client', 'users'), false)
  assert.equal(canSeeApp('agent', 'users'), false)
  assert.equal(canSeeApp('admin', 'users'), true)
  assert.ok(!appsForRole('client').includes('users'))
  assert.ok(!appsForRole('agent').includes('users'))
})

test('rol desconocido, nulo o con nombre de propiedad de objeto: ninguna app', () => {
  for (const role of [null, undefined, '', 'root', 'Admin', 'constructor', '__proto__', 'toString']) {
    assert.deepEqual([...appsForRole(role)], [], String(role))
    assert.equal(canSeeApp(role, 'chat'), false, String(role))
  }
})

test('las apps que declara cada vista coinciden con el contrato', () => {
  assert.deepEqual([...CLIENT_APP_IDS], [...appsForRole('client')])
  assert.deepEqual([...AGENT_APP_IDS], [...appsForRole('agent')])
  assert.deepEqual([...ADMIN_APP_IDS], [...appsForRole('admin')])
  assert.deepEqual(Object.keys(VIEW_APP_IDS).sort(), ['admin', 'agent', 'client'])
})

test('orderAppsForRole: ordena como el contrato y descarta lo que el rol no ve', () => {
  const all = [...ADMIN_APP_IDS, 'profile'].reverse().map((id) => ({ id }))
  assert.deepEqual(orderAppsForRole('admin', all).map((a) => a.id), [...appsForRole('admin')])
  assert.deepEqual(orderAppsForRole('agent', all).map((a) => a.id), [...appsForRole('agent')])
  assert.deepEqual(orderAppsForRole('client', all).map((a) => a.id), [...appsForRole('client')])
  assert.deepEqual(orderAppsForRole(null, all), [])
  // Una app de mas (users en la vista del agente) no se cuela.
  assert.ok(!orderAppsForRole('agent', all).some((a) => a.id === 'users'))
  assert.ok(!orderAppsForRole('client', all).some((a) => a.id === 'users'))
})
