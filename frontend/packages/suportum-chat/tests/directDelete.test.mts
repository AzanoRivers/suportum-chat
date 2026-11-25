// Pruebas del dialogo de advertencia al borrar un chat directo (lib/directDelete.ts) y de sus textos i18n.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DELETE_IDLE, canDismissDelete, deleteBodyKey, deleteReduce, fillName, isDeleteBusy, type DeleteState,
} from '../src/lib/directDelete.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'
import { DIRECT_ERROR_CODES, directErrorKey } from '../src/lib/directErrors.ts'

const lookup = (dict: unknown, key: string): unknown =>
  key.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), dict)

test('texto por rol: client pierde la posibilidad de escribir; staff solo quita el chat de su buzon', () => {
  assert.equal(deleteBodyKey('client'), 'inbox.delete.bodyClient')
  assert.equal(deleteBodyKey('admin'), 'inbox.delete.bodyStaff')
  assert.equal(deleteBodyKey('agent'), 'inbox.delete.bodyStaff')
  // un rol desconocido cae al texto del client (el mas cauteloso: avisa de la perdida de envio)
  assert.equal(deleteBodyKey(null), 'inbox.delete.bodyClient')
  assert.equal(deleteBodyKey('otro'), 'inbox.delete.bodyClient')
})

test('los textos existen en es y en, nombran a la persona y no usan em dash', () => {
  for (const dict of [es, en]) {
    for (const key of ['inbox.delete.title', 'inbox.delete.bodyClient', 'inbox.delete.bodyStaff', 'inbox.delete.cancel',
      'inbox.delete.confirm', 'inbox.delete.deleting', 'inbox.delete.error', 'inbox.delete.someone']) {
      const text = lookup(dict, key)
      assert.equal(typeof text, 'string', key)
      assert.ok((text as string).length > 0, key)
      assert.ok(!(text as string).includes(String.fromCharCode(0x2014)), key)
    }
    assert.ok((lookup(dict, 'inbox.delete.bodyClient') as string).includes('{name}'))
    assert.ok((lookup(dict, 'inbox.delete.bodyStaff') as string).includes('{name}'))
  }
  assert.match(lookup(es, 'inbox.delete.bodyClient') as string, /ya no podr.s enviar mensajes a \{name\} hasta que te escriba de nuevo/)
  assert.match(lookup(es, 'inbox.delete.bodyStaff') as string, /Volver. a aparecer si \{name\} te escribe/)
})

test('fillName: rellena el nombre y nunca deja un hueco', () => {
  assert.equal(fillName('Hola {name}.', 'Ana', 'alguien'), 'Hola Ana.')
  assert.equal(fillName('{name} y {name}', 'Ana', 'alguien'), 'Ana y Ana')
  assert.equal(fillName('Hola {name}.', '   ', 'alguien'), 'Hola alguien.')
  assert.equal(fillName('Hola {name}.', '', 'alguien'), 'Hola alguien.')
})

test('estados: idle -> loading -> done, o loading -> error -> loading', () => {
  let s: DeleteState = DELETE_IDLE
  assert.equal(canDismissDelete(s), true)
  assert.equal(isDeleteBusy(s), false)

  s = deleteReduce(s, { type: 'confirm' })
  assert.equal(s.phase, 'loading')
  assert.equal(canDismissDelete(s), false)
  assert.equal(isDeleteBusy(s), true)

  s = deleteReduce(s, { type: 'failed', code: 'NETWORK_ERROR' })
  assert.deepEqual(s, { phase: 'error', code: 'NETWORK_ERROR' })
  assert.equal(canDismissDelete(s), true)
  assert.equal(isDeleteBusy(s), false)

  s = deleteReduce(s, { type: 'confirm' })
  assert.deepEqual(s, { phase: 'loading', code: null })
  s = deleteReduce(s, { type: 'succeeded' })
  assert.equal(s.phase, 'done')
  assert.equal(canDismissDelete(s), false)
  assert.equal(isDeleteBusy(s), true)
})

test('sin doble envio: confirmar mientras borra (o ya borrado) no cambia nada', () => {
  const loading = deleteReduce(DELETE_IDLE, { type: 'confirm' })
  assert.equal(deleteReduce(loading, { type: 'confirm' }), loading)
  const done = deleteReduce(loading, { type: 'succeeded' })
  assert.equal(deleteReduce(done, { type: 'confirm' }), done)
})

test('fallo o exito sin una peticion en curso se ignoran', () => {
  assert.equal(deleteReduce(DELETE_IDLE, { type: 'failed', code: 'X' }), DELETE_IDLE)
  assert.equal(deleteReduce(DELETE_IDLE, { type: 'succeeded' }), DELETE_IDLE)
})

test('codigos de resultado de comandos de directos: texto en es y en', () => {
  const codes = ['NOT_A_DIRECT_CHAT', 'DIRECT_CLOSED', 'DIRECT_NOT_CLOSED', 'TARGET_NOT_PARTICIPANT', 'CANNOT_BAN_ADMIN', 'INVALID_ARGS']
  for (const code of codes) {
    assert.ok(DIRECT_ERROR_CODES.includes(code), code)
    assert.equal(directErrorKey(code), `errors.${code}`)
    for (const dict of [es, en]) assert.equal(typeof lookup(dict, `errors.${code}`), 'string', code)
  }
  for (const key of ['chat.commandCloseDesc', 'chat.commandReopenDesc', 'chat.participantTitle', 'chat.participantDesc', 'inbox.commandNoArgs']) {
    for (const dict of [es, en]) assert.equal(typeof lookup(dict, key), 'string', key)
  }
})

test('bloque inbox.start: mismas claves en es y en', () => {
  const keys = (obj: unknown): string[] => Object.keys((lookup(obj, 'inbox.start') as Record<string, unknown>) ?? {}).sort()
  assert.ok(keys(es).length >= 10)
  assert.deepEqual(keys(es), keys(en))
})
