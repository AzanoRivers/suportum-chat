// Preferencia personal de sonido: solo un off explicito la apaga, y las claves i18n de Ajustes por rol existen en es y en.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSoundPref, serializeSoundPref } from '../src/lib/soundPref.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

test('parseSoundPref es activo salvo un off explicito', () => {
  assert.equal(parseSoundPref('off'), false)
  for (const v of ['on', null, undefined, '', 'x', 'OFF']) assert.equal(parseSoundPref(v), true)
})

test('serializeSoundPref y parseSoundPref son inversas', () => {
  assert.equal(parseSoundPref(serializeSoundPref(true)), true)
  assert.equal(parseSoundPref(serializeSoundPref(false)), false)
})

test('las claves i18n de los ajustes del proyecto y personales existen en es y en', () => {
  const pick = (obj: unknown, path: string): unknown =>
    path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)
  const keys = [
    'settings.language', 'settings.sections.identity.title', 'settings.sections.identity.description',
    'settings.sections.appearance.title', 'settings.sections.appearance.description',
    'settings.personal.account.title', 'settings.personal.sound.title', 'settings.personal.sound.label',
    'settings.personal.sound.hint', 'settings.personal.appearance.title', 'settings.personal.appearance.description',
  ]
  for (const key of keys) {
    assert.equal(typeof pick(en, key), 'string', `en ${key}`)
    assert.equal(typeof pick(es, key), 'string', `es ${key}`)
  }
})
