import test from 'node:test'
import assert from 'node:assert/strict'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

test('signOutConfirm: textos en es y en, completos y sin em dash', () => {
  for (const loc of [en, es]) {
    const c = (loc as unknown as { auth: { signOutConfirm: Record<string, string> } }).auth.signOutConfirm
    for (const key of ['title', 'body', 'cancel', 'confirm', 'busy', 'error']) {
      assert.equal(typeof c[key], 'string', key)
      assert.ok(c[key].length > 0, key)
      assert.equal(c[key].includes('\u2014'), false, key)
    }
  }
  assert.equal(es.auth.signOutConfirm.body, 'Se cerrará tu sesión en este dispositivo.')
})
