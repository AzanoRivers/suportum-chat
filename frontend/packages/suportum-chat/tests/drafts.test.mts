// Borradores del compositor por sala: logica pura (lib/drafts.ts), el store en memoria y la maquina.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { getDraft, withDraft, withoutDraft } from '../src/lib/drafts.ts'
import { useDraftStore } from '../src/store/draftStore.ts'
import {
  composerReduce, createComposerState, getAvailableCommands,
  type ComposerState,
} from '../src/lib/machines/composerMachine.ts'

const store = () => useDraftStore.getState()
beforeEach(() => store().reset())

test('withDraft guarda por sala y un texto vacio descarta el borrador', () => {
  let d = withDraft({}, 'general', 'hola')
  d = withDraft(d, 'ticket:t1', 'otra cosa\nmultilinea')
  assert.equal(getDraft(d, 'general'), 'hola')
  assert.equal(getDraft(d, 'ticket:t1'), 'otra cosa\nmultilinea')
  assert.equal(getDraft(d, 'direct:a:b'), '')
  d = withDraft(d, 'general', '')
  assert.equal(getDraft(d, 'general'), '')
  assert.deepEqual(Object.keys(d), ['ticket:t1'])
})

test('withDraft y withoutDraft no cambian la referencia si no hay nada que cambiar', () => {
  const d = withDraft({}, 'general', 'hola')
  assert.equal(withDraft(d, 'general', 'hola'), d)
  assert.equal(withoutDraft(d, 'nada'), d)
  assert.equal(withDraft(d, 'nada', '  '), d)
})

test('getDraft no confunde claves del prototipo con salas', () => {
  assert.equal(getDraft({}, 'constructor'), '')
  assert.equal(getDraft({}, '__proto__'), '')
})

test('el store conserva borradores por sala, descarta al enviar y se vacia al cerrar sesion', () => {
  store().setDraft('general', 'a')
  store().setDraft('ticket:t1', 'b')
  assert.equal(getDraft(store().drafts, 'general'), 'a')
  store().clearDraft('general')
  assert.equal(getDraft(store().drafts, 'general'), '')
  assert.equal(getDraft(store().drafts, 'ticket:t1'), 'b')
  store().reset()
  assert.deepEqual(store().drafts, {})
})

const GENERAL = 'general'
const TICKET = 'ticket:t1'
const admin = (room: string, draft = ''): ComposerState =>
  createComposerState(getAvailableCommands('admin', room), null, room, draft)

test('la maquina arranca desde el borrador y calcula su modo', () => {
  assert.equal(admin(GENERAL, 'hola').value, 'hola')
  assert.equal(admin(GENERAL, 'hola').mode, 'idle')
  assert.equal(admin(GENERAL, '/ba').mode, 'command_name')
  assert.equal(admin(GENERAL, '/ban ana 7 x').mode, 'ready')
})

test('cambiar de sala restaura el borrador de la sala nueva y recalcula el modo desde el', () => {
  const inGeneral = composerReduce(admin(GENERAL), { type: 'text_changed', value: '/ba' })
  assert.equal(inGeneral.mode, 'command_name')
  // la sala de tickets tiene un borrador que no es comando: el modo sale de ese texto, no del anterior
  const toTicket = composerReduce(inGeneral, {
    type: 'context_changed', commands: getAvailableCommands('admin', TICKET), roomId: TICKET, value: 'texto normal',
  })
  assert.equal(toTicket.value, 'texto normal')
  assert.equal(toTicket.mode, 'idle')
  assert.equal(toTicket.roomId, TICKET)
  // y de vuelta: el borrador de General era un comando a medias
  const back = composerReduce(toTicket, {
    type: 'context_changed', commands: getAvailableCommands('admin', GENERAL), roomId: GENERAL, value: '/ba',
  })
  assert.equal(back.mode, 'command_name')
})

test('cambiar de sala sin borrador deja el campo vacio', () => {
  const typed = composerReduce(admin(GENERAL), { type: 'text_changed', value: 'algo' })
  const next = composerReduce(typed, {
    type: 'context_changed', commands: getAvailableCommands('admin', TICKET), roomId: TICKET,
  })
  assert.equal(next.value, '')
  assert.equal(next.mode, 'idle')
})

test('cambiar de rol en la misma sala conserva el borrador y revalida el modo', () => {
  const typed = composerReduce(admin(GENERAL), { type: 'text_changed', value: '/ban ana 7 x' })
  assert.equal(typed.mode, 'ready')
  const asClient = composerReduce(typed, {
    type: 'context_changed', commands: getAvailableCommands('client', GENERAL), roomId: GENERAL, value: '/ban ana 7 x',
  })
  assert.equal(asClient.value, '/ban ana 7 x')
  assert.equal(asClient.mode, 'idle')
})
