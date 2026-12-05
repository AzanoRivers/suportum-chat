// Interruptor de validacion de dominio: valor por defecto, confirmacion al apagar y cambio optimista con vuelta atras.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { needsDisableConfirm, readEnforceDomain, runOptimisticToggle } from '../src/lib/domainGuard.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

test('readEnforceDomain es activo salvo un false explicito', () => {
  assert.equal(readEnforceDomain({ enforce_domain: false }), false)
  assert.equal(readEnforceDomain({ enforce_domain: true }), true)
  for (const v of [null, undefined, {}, 'x', { enforce_domain: 0 }, { enforce_domain: null }]) {
    assert.equal(readEnforceDomain(v), true)
  }
})

test('solo apagar pide confirmacion', () => {
  assert.equal(needsDisableConfirm(false), true)
  assert.equal(needsDisableConfirm(true), false)
})

test('runOptimisticToggle aplica al instante y se queda si el servidor acepta', async () => {
  const seen: boolean[] = []
  const r = await runOptimisticToggle(true, false, (v) => seen.push(v), async () => ({ ok: true }))
  assert.deepEqual(r, { ok: true })
  assert.deepEqual(seen, [false])
})

test('runOptimisticToggle vuelve atras si falla o si send lanza', async () => {
  const seen: boolean[] = []
  const bad = await runOptimisticToggle(true, false, (v) => seen.push(v), async () => ({ ok: false, code: 'NETWORK_ERROR' }))
  assert.deepEqual(bad, { ok: false, code: 'NETWORK_ERROR' })
  assert.deepEqual(seen, [false, true])
  const seen2: boolean[] = []
  const thrown = await runOptimisticToggle(false, true, (v) => seen2.push(v), async () => { throw new Error('x') })
  assert.equal(thrown.ok, false)
  assert.deepEqual(seen2, [true, false])
})

test('runOptimisticToggle sin cambio no envia nada', async () => {
  let sent = 0
  const r = await runOptimisticToggle(true, true, () => {}, async () => { sent += 1; return { ok: true } })
  assert.equal(r.ok, true)
  assert.equal(sent, 0)
})

test('las claves i18n del interruptor existen en es y en', () => {
  for (const loc of [en, es]) {
    const d = (loc as unknown as { settings: { domain: Record<string, unknown> } }).settings.domain
    for (const k of ['title', 'helpOn', 'helpOff', 'error']) assert.equal(typeof d[k], 'string')
    assert.equal(typeof (d.dialog as Record<string, unknown>).body, 'string')
  }
})
