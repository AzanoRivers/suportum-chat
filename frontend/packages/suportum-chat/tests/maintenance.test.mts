// Modo mantenimiento (f28): lectura del estado, deteccion del 503, rechazo del socket, confirmacion por nombre, cierre de
// sesion local y revision periodica con temporizadores simulados.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MAINTENANCE_MESSAGE_MAX,
  MAINTENANCE_IDLE,
  buildMaintenanceBody,
  cleanMaintenanceInput,
  extractEventMessage,
  extractMaintenanceMessage,
  isMaintenanceErrorPayload,
  isMaintenanceResponse,
  isMaintenanceSocketError,
  parseMaintenanceStatus,
  maintenanceReduce,
  needsMessageFetch,
  projectNameMatches,
  showMaintenanceDialog,
  showMaintenanceStrip,
  type MaintenanceState,
} from '../src/lib/maintenance.ts'
import { interpretSessionResponse } from '../src/lib/sessionWatch.ts'
import {
  applyMaintenanceStatus,
  dismissMaintenance,
  enterMaintenance,
  leaveMaintenance,
  loginBlockedByMaintenance,
  noticeMaintenance,
  useMaintenanceStore,
} from '../src/store/maintenanceStore.ts'
import { useAuthStore } from '../src/store/authStore.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

test('parseMaintenanceStatus: lee {maintenance, message} y descarta lo raro', () => {
  assert.deepEqual(parseMaintenanceStatus({ maintenance: true, message: ' Volvemos pronto ' }), { maintenance: true, message: 'Volvemos pronto' })
  assert.deepEqual(parseMaintenanceStatus({ maintenance: true, message: null }), { maintenance: true, message: null })
  assert.deepEqual(parseMaintenanceStatus({ maintenance: true, message: '   ' }), { maintenance: true, message: null })
  // Sin mantenimiento no hay mensaje
  assert.deepEqual(parseMaintenanceStatus({ maintenance: false, message: 'viejo' }), { maintenance: false, message: null })
  assert.deepEqual(parseMaintenanceStatus({ maintenance: true, message: 'x'.repeat(500) })?.message?.length, MAINTENANCE_MESSAGE_MAX)
  for (const bad of [null, undefined, 'x', 3, [], {}, { maintenance: 'yes' }, { message: 'a' }]) assert.equal(parseMaintenanceStatus(bad), null)
})

test('isMaintenanceResponse: solo el 503 con codigo MAINTENANCE', () => {
  const body = { error: { code: 'MAINTENANCE' } }
  assert.equal(isMaintenanceResponse(503, body), true)
  assert.equal(isMaintenanceResponse(503, { error: { code: 'SERVICE_UNAVAILABLE' } }), false)
  assert.equal(isMaintenanceResponse(500, body), false)
  assert.equal(isMaintenanceResponse(401, body), false)
  assert.equal(isMaintenanceResponse(503, null), false)
  assert.equal(isMaintenanceResponse(503, 'MAINTENANCE'), false)
})

test('extractMaintenanceMessage: raiz, error o detail', () => {
  assert.equal(extractMaintenanceMessage({ error: { code: 'MAINTENANCE' }, message: 'A' }), 'A')
  assert.equal(extractMaintenanceMessage({ error: { code: 'MAINTENANCE', message: 'B' } }), 'B')
  assert.equal(extractMaintenanceMessage({ detail: { message: 'C' } }), 'C')
  assert.equal(extractMaintenanceMessage({ error: { code: 'MAINTENANCE' } }), null)
  assert.equal(extractMaintenanceMessage(null), null)
  assert.equal(extractMaintenanceMessage({ message: 5 }), null)
  assert.equal(extractEventMessage({ message: ' hola ' }), 'hola')
  assert.equal(extractEventMessage(undefined), null)
})

test('isMaintenanceSocketError: texto, JSON o data.code', () => {
  assert.equal(isMaintenanceSocketError(new Error('MAINTENANCE')), true)
  assert.equal(isMaintenanceSocketError(new Error('{"code":"MAINTENANCE"}')), true)
  assert.equal(isMaintenanceSocketError(Object.assign(new Error('x'), { data: { code: 'MAINTENANCE' } })), true)
  assert.equal(isMaintenanceSocketError(new Error('{"code":"AUTH_TOKEN_EXPIRED"}')), false)
  assert.equal(isMaintenanceSocketError(new Error('xhr poll error')), false)
  assert.equal(isMaintenanceSocketError(null), false)
  assert.equal(isMaintenanceSocketError('MAINTENANCE'), false)
})

test('isMaintenanceErrorPayload: el evento error del socket con code MAINTENANCE', () => {
  assert.equal(isMaintenanceErrorPayload({ code: 'MAINTENANCE' }), true)
  assert.equal(isMaintenanceErrorPayload({ code: 'AUTH_TOKEN_EXPIRED' }), false)
  assert.equal(isMaintenanceErrorPayload(null), false)
  assert.equal(isMaintenanceErrorPayload('MAINTENANCE'), false)
})

test('confirmacion por nombre del proyecto', () => {
  assert.equal(projectNameMatches('Acme Corp', 'Acme Corp'), true)
  assert.equal(projectNameMatches('  Acme Corp  ', 'Acme Corp'), true)
  assert.equal(projectNameMatches('acme corp', 'Acme Corp'), false)
  assert.equal(projectNameMatches('Acme', 'Acme Corp'), false)
  assert.equal(projectNameMatches('', ''), false)
  assert.equal(projectNameMatches('x', null), false)
  assert.equal(projectNameMatches('', undefined), false)
})

test('buildMaintenanceBody: el mensaje solo viaja al activar y si hay texto', () => {
  assert.deepEqual(buildMaintenanceBody(true, '  Volvemos a las 18  '), { enabled: true, message: 'Volvemos a las 18' })
  assert.deepEqual(buildMaintenanceBody(true, '   '), { enabled: true })
  assert.deepEqual(buildMaintenanceBody(false, 'ignorado'), { enabled: false })
  assert.equal(cleanMaintenanceInput('x'.repeat(300)).length, MAINTENANCE_MESSAGE_MAX)
})

test('/auth/session con 503 MAINTENANCE da un veredicto propio', () => {
  assert.deepEqual(
    interpretSessionResponse(503, { error: { code: 'MAINTENANCE' }, message: 'Pronto' }),
    { kind: 'maintenance', message: 'Pronto' },
  )
  assert.deepEqual(interpretSessionResponse(503, { error: { code: 'SERVICE_UNAVAILABLE' } }), { kind: 'unknown' })
  assert.deepEqual(interpretSessionResponse(401, { error: { code: 'AUTH_SESSION_EXPIRED' } }), { kind: 'expired', code: 'AUTH_SESSION_EXPIRED' })
})

const reset = () => {
  useMaintenanceStore.setState({ ...MAINTENANCE_IDLE })
  useAuthStore.getState().clearSession()
}

test('quien ve la ventana y quien la franja', () => {
  assert.equal(showMaintenanceDialog({ open: true, role: null }), true)
  assert.equal(showMaintenanceDialog({ open: true, role: 'client' }), true)
  assert.equal(showMaintenanceDialog({ open: true, role: 'agent' }), true)
  assert.equal(showMaintenanceDialog({ open: true, role: 'admin' }), false)
  assert.equal(showMaintenanceDialog({ open: false, role: null }), false)
  assert.equal(showMaintenanceStrip({ enabled: true, role: 'admin' }), true)
  assert.equal(showMaintenanceStrip({ enabled: true, role: null }), false)
  assert.equal(showMaintenanceStrip({ enabled: true, role: 'client' }), false)
  assert.equal(showMaintenanceStrip({ enabled: false, role: 'admin' }), false)
})

test('maquina de la ventana: se abre por estado inicial, por 503 de login y por expulsion; Ok la cierra', () => {
  for (const type of ['initial', 'login_503', 'expelled'] as const) {
    const opened = maintenanceReduce(MAINTENANCE_IDLE, { type })
    assert.deepEqual(opened, { enabled: true, message: null, open: true }, type)
    const closed = maintenanceReduce(opened, { type: 'ok' })
    assert.deepEqual(closed, { enabled: true, message: null, open: false }, type)
    // Tras Ok, un nuevo 503 de login la vuelve a abrir
    assert.equal(maintenanceReduce(closed, { type: 'login_503' }).open, true, type)
  }
  assert.equal(maintenanceReduce(MAINTENANCE_IDLE, { type: 'ok' }), MAINTENANCE_IDLE)
})

test('maquina de la ventana: el mensaje del admin se conserva y se actualiza', () => {
  const s1 = maintenanceReduce(MAINTENANCE_IDLE, { type: 'expelled', message: 'Volvemos a las 18' })
  assert.equal(s1.message, 'Volvemos a las 18')
  // Un evento sin texto no lo borra
  assert.equal(maintenanceReduce(s1, { type: 'login_503', message: null }).message, 'Volvemos a las 18')
  assert.equal(maintenanceReduce(s1, { type: 'login_503', message: 'Otro' }).message, 'Otro')
  // El estado consultado trae el texto sin abrir la ventana
  const asked = maintenanceReduce(MAINTENANCE_IDLE, { type: 'status', status: { maintenance: true, message: 'Hola' } })
  assert.deepEqual(asked, { enabled: true, message: 'Hola', open: false })
  const still: MaintenanceState = maintenanceReduce(s1, { type: 'status', status: { maintenance: true, message: 'Hola' } })
  assert.equal(still.open, true)
  assert.equal(still.message, 'Hola')
})

test('maquina de la ventana: al terminar el mantenimiento todo se limpia', () => {
  const open = maintenanceReduce(MAINTENANCE_IDLE, { type: 'initial', message: 'x' })
  assert.deepEqual(maintenanceReduce(open, { type: 'ended' }), MAINTENANCE_IDLE)
  assert.deepEqual(maintenanceReduce(open, { type: 'status', status: { maintenance: false, message: null } }), MAINTENANCE_IDLE)
  assert.equal(maintenanceReduce(MAINTENANCE_IDLE, { type: 'ended' }), MAINTENANCE_IDLE)
})

test('needsMessageFetch: ventana abierta, sin texto y sin sesion', () => {
  assert.equal(needsMessageFetch({ open: true, message: null }, false), true)
  assert.equal(needsMessageFetch({ open: true, message: 'x' }, false), false)
  assert.equal(needsMessageFetch({ open: false, message: null }, false), false)
  assert.equal(needsMessageFetch({ open: true, message: null }, true), false)
})

test('store: estado inicial del servidor abre la ventana sin tocar la sesion; Ok la cierra', () => {
  reset()
  useAuthStore.getState().setSession('tok', 'client', 'u1', 'p1')
  noticeMaintenance()
  assert.equal(useMaintenanceStore.getState().open, true)
  assert.equal(useAuthStore.getState().token, 'tok', 'el aviso inicial no cierra sesion')
  dismissMaintenance()
  assert.equal(useMaintenanceStore.getState().open, false)
  assert.equal(useMaintenanceStore.getState().enabled, true)
  reset()
})

test('store: login 503 de un no admin abre la ventana otra vez (sin sesion)', () => {
  reset()
  noticeMaintenance()
  dismissMaintenance()
  loginBlockedByMaintenance('Pronto')
  assert.equal(useMaintenanceStore.getState().open, true)
  assert.equal(useMaintenanceStore.getState().message, 'Pronto')
  assert.equal(useAuthStore.getState().token, null)
  reset()
})

test('store: la expulsion limpia la sesion de client y agent y abre la ventana; el admin no se expulsa', () => {
  reset()
  useAuthStore.getState().setSession('tok', 'client', 'u1', 'p1')
  enterMaintenance('Volvemos pronto')
  assert.equal(useAuthStore.getState().token, null)
  assert.equal(useAuthStore.getState().role, null)
  assert.deepEqual(
    { enabled: useMaintenanceStore.getState().enabled, open: useMaintenanceStore.getState().open, message: useMaintenanceStore.getState().message },
    { enabled: true, open: true, message: 'Volvemos pronto' },
  )

  reset()
  useAuthStore.getState().setSession('tok2', 'agent', 'u2', 'p1')
  enterMaintenance(null)
  assert.equal(useAuthStore.getState().token, null)
  assert.equal(useMaintenanceStore.getState().open, true)

  reset()
  useAuthStore.getState().setSession('tok3', 'admin', 'u3', 'p1')
  enterMaintenance(null)
  assert.equal(useAuthStore.getState().token, 'tok3', 'el admin conserva su sesion')
  assert.equal(useMaintenanceStore.getState().open, false, 'ni ve la ventana')
  assert.equal(useMaintenanceStore.getState().enabled, true, 'pero sabe que hay mantenimiento (franja)')

  leaveMaintenance()
  assert.deepEqual({ ...useMaintenanceStore.getState() }.enabled, false)
  applyMaintenanceStatus({ maintenance: true, message: 'm' })
  assert.equal(useMaintenanceStore.getState().message, 'm')
  reset()
})

test('i18n: textos de mantenimiento y de la Danger zone en es y en', () => {
  for (const loc of [en, es]) {
    const l = loc as unknown as {
      maintenance: Record<string, string>
      settings: { screens: Record<string, string>; danger: { maintenance: Record<string, unknown> } }
      errors: Record<string, string>
    }
    for (const key of ['title', 'body', 'messageLabel', 'ok', 'stripActive']) {
      assert.equal(typeof l.maintenance[key], 'string', `maintenance.${key}`)
    }
    for (const key of ['title', 'description', 'label', 'on', 'off', 'messageLabel', 'messageHint', 'warning', 'typeName', 'cancel', 'confirm', 'activated', 'deactivated', 'offDialog']) {
      assert.ok(l.settings.danger.maintenance[key], `danger.maintenance.${key}`)
    }
    assert.equal(l.settings.screens.danger, 'Danger zone')
    assert.equal(typeof l.errors.MAINTENANCE, 'string')
    assert.ok(l.settings.danger.maintenance.typeName && String(l.settings.danger.maintenance.typeName).includes('{name}'))
  }
})
