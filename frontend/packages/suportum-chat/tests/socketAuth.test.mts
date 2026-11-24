// Pruebas de la logica pura de renovacion del token del socket (lib/socketAuth.ts). No hay calculo de expiracion en el
// cliente: se prueba solo que obedece al servidor.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createSocketAuthHandler,
  isServerDisconnect,
  isSocketAuthExpired,
  parseRefreshAck,
  rejectedEvent,
  type SendOutcome,
} from '../src/lib/socketAuth.ts'

function setup(opts: { token?: string | null; outcome?: SendOutcome; renewDelayMs?: number } = {}) {
  const calls = { renew: 0, send: [] as string[], logout: 0, retry: [] as string[] }
  const handle = createSocketAuthHandler({
    renewToken: async () => {
      calls.renew++
      if (opts.renewDelayMs) await new Promise((r) => setTimeout(r, opts.renewDelayMs))
      return opts.token === undefined ? 'new-token' : opts.token
    },
    sendRefresh: async (token) => { calls.send.push(token); return opts.outcome ?? 'ok' },
    logout: () => { calls.logout++ },
    retry: (event) => { calls.retry.push(event) },
  })
  return { calls, handle }
}

test('detecta el codigo de token vencido y el evento rechazado', () => {
  assert.equal(isSocketAuthExpired({ code: 'AUTH_TOKEN_EXPIRED', event: 'ban:state' }), true)
  assert.equal(isSocketAuthExpired({ code: 'AUTH_SESSION_REVOKED', event: 'message:send' }), true)
  assert.equal(isSocketAuthExpired({ code: 'USER_BANNED' }), false)
  assert.equal(isSocketAuthExpired(null), false)
  assert.equal(isSocketAuthExpired('AUTH_TOKEN_EXPIRED'), false)
  assert.equal(rejectedEvent({ event: 'message:send' }), 'message:send')
  assert.equal(rejectedEvent({}), null)
  assert.equal(rejectedEvent(undefined), null)
})

test('interpreta el ack y la desconexion del servidor', () => {
  assert.equal(parseRefreshAck({ ok: true }), 'ok')
  assert.equal(parseRefreshAck({ ok: false, code: 'FORBIDDEN' }), 'rejected')
  assert.equal(parseRefreshAck(undefined), 'no_ack')
  assert.equal(parseRefreshAck({}), 'no_ack')
  assert.equal(isServerDisconnect('io server disconnect'), true)
  assert.equal(isServerDisconnect('transport close'), false)
})

test('renovacion correcta: envia el token nuevo y reintenta un evento simple', async () => {
  const { calls, handle } = setup()
  await handle('ban:state')
  assert.deepEqual(calls.send, ['new-token'])
  assert.deepEqual(calls.retry, ['ban:state'])
  assert.equal(calls.logout, 0)
})

test('un evento con datos (message:send) no se reintenta', async () => {
  const { calls, handle } = setup()
  await handle('message:send')
  assert.deepEqual(calls.send, ['new-token'])
  assert.deepEqual(calls.retry, [])
  assert.equal(calls.logout, 0)
})

test('si la renovacion REST falla se cierra sesion y no se envia nada', async () => {
  const { calls, handle } = setup({ token: null })
  await handle('ban:state')
  assert.equal(calls.logout, 1)
  assert.deepEqual(calls.send, [])
  assert.deepEqual(calls.retry, [])
})

test('si el servidor rechaza el token se cierra sesion', async () => {
  const { calls, handle } = setup({ outcome: 'rejected' })
  await handle('ban:state')
  assert.equal(calls.logout, 1)
  assert.deepEqual(calls.retry, [])
})

test('sin ack no se cierra sesion ni se reintenta (decide el servidor)', async () => {
  const { calls, handle } = setup({ outcome: 'no_ack' })
  await handle('ban:state')
  assert.equal(calls.logout, 0)
  assert.deepEqual(calls.retry, [])
})

test('rechazos simultaneos comparten una sola renovacion', async () => {
  const { calls, handle } = setup({ renewDelayMs: 20 })
  await Promise.all([handle('ban:state'), handle('ban:state'), handle('message:send')])
  assert.equal(calls.renew, 1)
  assert.equal(calls.send.length, 1)
  assert.deepEqual(calls.retry, ['ban:state'])
})

test('tras terminar, un nuevo rechazo vuelve a renovar', async () => {
  const { calls, handle } = setup()
  await handle(null)
  await handle(null)
  assert.equal(calls.renew, 2)
})

test('si una dependencia falla no lanza: cierra sesion', async () => {
  const calls = { logout: 0 }
  const handle = createSocketAuthHandler({
    renewToken: () => Promise.reject(new Error('x')),
    sendRefresh: async () => 'ok',
    logout: () => { calls.logout++ },
    retry: () => {},
  })
  await handle('ban:state')
  assert.equal(calls.logout, 1)
})
