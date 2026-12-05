// Clave publica del proyecto en Ajustes: mascara, lectura defensiva de la rotacion, fallos sin lanzar y claves i18n.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  UPDATE_EVERYWHERE,
  maskApiKey,
  parseRotateResponse,
  rotateFailureMessage,
  rotateWarningKey,
  runRotate,
} from '../src/lib/projectKey.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const KEY = 'sproj_ab12cdef34567890abcdef1234567890wxyz'

test('maskApiKey deja el inicio y el final', () => {
  assert.equal(maskApiKey(KEY), 'sproj_ab12...wxyz')
  assert.equal(maskApiKey(''), '')
})

test('maskApiKey de una clave corta no la revela entera', () => {
  assert.equal(maskApiKey('abcdef'), '...cdef')
  assert.equal(maskApiKey('0123456789abcd'), '...abcd')
})

test('parseRotateResponse acepta api_key y el codigo estable', () => {
  assert.deepEqual(parseRotateResponse({ api_key: KEY, warning: 'UPDATE_EVERYWHERE' }), {
    ok: true, apiKey: KEY, warningCode: UPDATE_EVERYWHERE,
  })
})

test('parseRotateResponse ignora un warning de texto libre y usa el codigo estable', () => {
  const r = parseRotateResponse({ api_key: KEY, warning: 'Actualiza apiKey en todos los sitios.' })
  assert.equal(r.ok && r.warningCode, UPDATE_EVERYWHERE)
  const none = parseRotateResponse({ api_key: KEY })
  assert.equal(none.ok && none.warningCode, UPDATE_EVERYWHERE)
})

test('parseRotateResponse sin api_key valida es un fallo', () => {
  for (const bad of [null, undefined, 'x', {}, { api_key: '' }, { api_key: 5 }]) {
    assert.equal(parseRotateResponse(bad).ok, false)
  }
})

test('runRotate devuelve el exito', async () => {
  const r = await runRotate(async () => ({ api_key: KEY, warning: UPDATE_EVERYWHERE }))
  assert.equal(r.ok, true)
})

test('runRotate convierte ApiError y errores de red en resultados sin lanzar', async () => {
  const api = await runRotate(async () => { throw Object.assign(new Error('RATE_LIMITED'), { code: 'RATE_LIMITED', status: 429, retryAfter: 125 }) })
  assert.deepEqual(api, { ok: false, code: 'RATE_LIMITED', status: 429, retryAfterSeconds: 125 })
  const net = await runRotate(async () => { throw new Error('boom') })
  assert.deepEqual(net, { ok: false, code: 'NETWORK_ERROR', status: 0 })
})

test('rotateFailureMessage distingue el 429 con y sin minutos', () => {
  assert.deepEqual(rotateFailureMessage({ ok: false, code: 'RATE_LIMITED', status: 429, retryAfterSeconds: 125 }),
    { key: 'settings.key.rateLimitedIn', minutes: 3 })
  assert.deepEqual(rotateFailureMessage({ ok: false, code: 'RATE_LIMITED', status: 429 }),
    { key: 'settings.key.rateLimited', minutes: null })
  assert.deepEqual(rotateFailureMessage({ ok: false, code: 'INTERNAL_ERROR', status: 500 }),
    { key: 'settings.key.rotateError', minutes: null })
})

test('las claves i18n del aviso y del fallo existen en es y en', () => {
  const pick = (obj: unknown, path: string): unknown =>
    path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)
  const keys = [
    rotateWarningKey(UPDATE_EVERYWHERE), rotateWarningKey('OTRO_CODIGO'),
    'settings.key.rateLimited', 'settings.key.rateLimitedIn', 'settings.key.rotateError',
  ]
  for (const key of keys) {
    assert.equal(typeof pick(en, key), 'string', `en ${key}`)
    assert.equal(typeof pick(es, key), 'string', `es ${key}`)
  }
  assert.equal(rotateWarningKey('OTRO_CODIGO'), rotateWarningKey(UPDATE_EVERYWHERE))
})
