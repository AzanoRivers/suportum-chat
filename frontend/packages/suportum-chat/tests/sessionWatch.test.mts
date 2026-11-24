// Pruebas de la logica pura de vigilancia de sesion (lib/sessionWatch.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MIN_CHECK_GAP_MS,
  interpretSessionResponse,
  shouldCheckSession,
  shouldResetLoginForm,
  widgetCheckReason,
  type WidgetVisibility,
} from '../src/lib/sessionWatch.ts'

const closed: WidgetVisibility = { isOpen: false, isMinimized: false, isExpanded: false }
const open: WidgetVisibility = { isOpen: true, isMinimized: false, isExpanded: false }

test('sin token nunca se chequea, ni siquiera con aviso del servidor', () => {
  assert.equal(shouldCheckSession({ hasToken: false, now: 10, lastCheckAt: null, reason: 'server_notice' }), false)
  assert.equal(shouldCheckSession({ hasToken: false, now: 10, lastCheckAt: null, reason: 'open' }), false)
})

test('el primer chequeo siempre corre', () => {
  assert.equal(shouldCheckSession({ hasToken: true, now: 0, lastCheckAt: null, reason: 'open' }), true)
})

test('dos chequeos normales seguidos respetan la separacion minima', () => {
  const base = { hasToken: true, lastCheckAt: 1000 }
  assert.equal(shouldCheckSession({ ...base, now: 1000 + MIN_CHECK_GAP_MS - 1, reason: 'visible' }), false)
  assert.equal(shouldCheckSession({ ...base, now: 1000 + MIN_CHECK_GAP_MS, reason: 'visible' }), true)
  assert.equal(shouldCheckSession({ ...base, now: 1001, reason: 'restore' }), false)
})

test('el aviso del servidor y la desconexion por auth ignoran la separacion', () => {
  const base = { hasToken: true, lastCheckAt: 1000, now: 1001 }
  assert.equal(shouldCheckSession({ ...base, reason: 'server_notice' }), true)
  assert.equal(shouldCheckSession({ ...base, reason: 'auth_disconnect' }), true)
})

test('abrir, restaurar y maximizar piden chequeo', () => {
  assert.equal(widgetCheckReason(closed, open), 'open')
  assert.equal(widgetCheckReason({ ...open, isMinimized: true }, open), 'restore')
  assert.equal(widgetCheckReason(open, { ...open, isExpanded: true }), 'maximize')
})

test('cerrar, minimizar o cambios sin efecto no piden chequeo', () => {
  assert.equal(widgetCheckReason(open, closed), null)
  assert.equal(widgetCheckReason(open, { ...open, isMinimized: true }), null)
  assert.equal(widgetCheckReason(open, open), null)
  assert.equal(widgetCheckReason({ ...open, isExpanded: true }, open), null)
  assert.equal(widgetCheckReason(closed, { ...open, isMinimized: true }), null)
})

test('respuesta valida, renovada, vencida y revocada', () => {
  assert.deepEqual(interpretSessionResponse(200, { valid: true, renewed: false, access_token: null }), { kind: 'valid' })
  assert.deepEqual(
    interpretSessionResponse(200, { valid: true, renewed: true, access_token: 'abc' }),
    { kind: 'renewed', token: 'abc' },
  )
  assert.deepEqual(
    interpretSessionResponse(401, { error: { code: 'AUTH_REFRESH_EXPIRED' } }),
    { kind: 'expired', code: 'AUTH_REFRESH_EXPIRED' },
  )
  assert.deepEqual(
    interpretSessionResponse(401, { error: { code: 'AUTH_SESSION_REVOKED' } }),
    { kind: 'expired', code: 'AUTH_SESSION_REVOKED' },
  )
})

test('401 sin cuerpo util cuenta como vencida con el codigo por defecto', () => {
  assert.deepEqual(interpretSessionResponse(401, null), { kind: 'expired', code: 'AUTH_TOKEN_EXPIRED' })
  assert.deepEqual(interpretSessionResponse(401, { error: {} }), { kind: 'expired', code: 'AUTH_TOKEN_EXPIRED' })
})

test('fallos transitorios o respuestas raras no cierran la sesion', () => {
  assert.deepEqual(interpretSessionResponse(500, null), { kind: 'unknown' })
  assert.deepEqual(interpretSessionResponse(0, null), { kind: 'unknown' })
  assert.deepEqual(interpretSessionResponse(403, { error: { code: 'FORBIDDEN' } }), { kind: 'unknown' })
  assert.deepEqual(interpretSessionResponse(200, null), { kind: 'unknown' })
  assert.deepEqual(interpretSessionResponse(200, { valid: true, renewed: true }), { kind: 'unknown' })
  assert.deepEqual(interpretSessionResponse(200, { valid: false }), { kind: 'unknown' })
})

test('el formulario de login se vacia al cruzar el limite de la sesion', () => {
  assert.equal(shouldResetLoginForm('t', null), true)
  assert.equal(shouldResetLoginForm(null, 't'), true)
  assert.equal(shouldResetLoginForm('a', 'b'), false)
  assert.equal(shouldResetLoginForm(null, null), false)
})
