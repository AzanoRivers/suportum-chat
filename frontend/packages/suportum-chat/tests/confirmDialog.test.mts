// Pruebas del dialogo de confirmacion reutilizable (lib/confirmDialog.ts) y de los textos que lo usan.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CONFIRM_IDLE, canDismissConfirm, confirmButtonClass, confirmReduce, fillName, isConfirmBusy, runConfirmAction,
  type ConfirmState,
} from '../src/lib/confirmDialog.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const lookup = (dict: unknown, key: string): string => {
  const v = key.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), dict)
  return typeof v === 'string' ? v : ''
}

test('flujo feliz: idle, loading, done', () => {
  const loading = confirmReduce(CONFIRM_IDLE, { type: 'confirm' })
  assert.deepEqual(loading, { phase: 'loading', code: null })
  assert.deepEqual(confirmReduce(loading, { type: 'succeeded' }), { phase: 'done', code: null })
})

test('fallo: pasa a error con el codigo y se puede reintentar', () => {
  const failed = confirmReduce(confirmReduce(CONFIRM_IDLE, { type: 'confirm' }), { type: 'failed', code: 'FORBIDDEN' })
  assert.deepEqual(failed, { phase: 'error', code: 'FORBIDDEN' })
  assert.equal(confirmReduce(failed, { type: 'confirm' }).phase, 'loading')
})

test('eventos que no aplican no cambian el estado (sin doble envio)', () => {
  const loading: ConfirmState = { phase: 'loading', code: null }
  assert.equal(confirmReduce(loading, { type: 'confirm' }), loading)
  assert.equal(confirmReduce(CONFIRM_IDLE, { type: 'succeeded' }), CONFIRM_IDLE)
  assert.equal(confirmReduce(CONFIRM_IDLE, { type: 'failed', code: 'X' }), CONFIRM_IDLE)
  const done: ConfirmState = { phase: 'done', code: null }
  assert.equal(confirmReduce(done, { type: 'confirm' }), done)
})

test('cancelar y bloqueo de botones por fase', () => {
  assert.equal(canDismissConfirm({ phase: 'idle', code: null }), true)
  assert.equal(canDismissConfirm({ phase: 'error', code: 'X' }), true)
  assert.equal(canDismissConfirm({ phase: 'loading', code: null }), false)
  assert.equal(canDismissConfirm({ phase: 'done', code: null }), false)
  assert.equal(isConfirmBusy({ phase: 'loading', code: null }), true)
  assert.equal(isConfirmBusy({ phase: 'done', code: null }), true)
  assert.equal(isConfirmBusy({ phase: 'idle', code: null }), false)
  assert.equal(isConfirmBusy({ phase: 'error', code: 'X' }), false)
})

test('tono: warning tiene su clase; danger y desconocido caen en danger', () => {
  assert.equal(confirmButtonClass('warning'), 'dialog__btn--warning')
  assert.equal(confirmButtonClass('danger'), 'dialog__btn--danger')
  assert.equal(confirmButtonClass(undefined), 'dialog__btn--danger')
  assert.equal(confirmButtonClass(null), 'dialog__btn--danger')
})

test('fillName rellena {name} y usa el respaldo sin nombre', () => {
  assert.equal(fillName('{name} no entra', 'Ana', 'alguien'), 'Ana no entra')
  assert.equal(fillName('{name} no entra', '   ', 'alguien'), 'alguien no entra')
  assert.equal(fillName('{name} y {name}', 'Ana', 'x'), 'Ana y Ana')
})

test('runConfirmAction: exito, fallo con code y fallo sin code, nunca lanza', async () => {
  assert.deepEqual(await runConfirmAction(() => Promise.resolve()), { ok: true })
  assert.deepEqual(await runConfirmAction(() => Promise.reject(Object.assign(new Error('x'), { code: 'FORBIDDEN' }))), { ok: false, code: 'FORBIDDEN' })
  assert.deepEqual(await runConfirmAction(() => Promise.reject(new Error('detalle interno'))), { ok: false, code: 'INTERNAL_ERROR' })
  assert.deepEqual(await runConfirmAction(() => Promise.reject('texto')), { ok: false, code: 'INTERNAL_ERROR' })
  assert.deepEqual(await runConfirmAction(() => { throw new Error('sincrono') }), { ok: false, code: 'INTERNAL_ERROR' })
})

test('textos de los dialogos de desactivar usuario y borrar mensaje existen en es y en, sin em dash', () => {
  const keys = [
    'users.deactivate.title', 'users.deactivate.body', 'users.deactivate.someone', 'users.deactivate.confirm',
    'users.deactivate.cancel', 'users.deactivate.busy', 'users.deactivate.error',
    'chat.deleteDialog.title', 'chat.deleteDialog.body', 'chat.deleteDialog.confirm', 'chat.deleteDialog.cancel',
    'chat.deleteDialog.busy', 'chat.deleteDialog.error', 'users.actions.open', 'inbox.actions.open',
  ]
  for (const dict of [es, en]) {
    for (const key of keys) {
      const text = lookup(dict, key)
      assert.ok(text.length > 0, key)
      assert.ok(!text.includes(String.fromCharCode(0x2014)), key)
    }
    assert.ok(lookup(dict, 'users.deactivate.body').includes('{name}'))
  }
  assert.equal(lookup(es, 'users.actions.open'), 'Abrir')
  assert.equal(lookup(en, 'inbox.actions.open'), 'Open')
})
