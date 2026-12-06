// Ajustes como microapps: que pantallas ve cada rol, su orden y la guardia contra pantallas ajenas. Tambien la lectura de la
// respuesta de /projects/me (causa de que la clave del widget no se viera) y la reconexion del socket al cambiar la clave.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ADMIN_SCREENS,
  PERSONAL_SCREENS,
  resolveScreen,
  screensForRole,
} from '../src/lib/settingsScreens.ts'
import { parseProjectResponse } from '../src/lib/projectResponse.ts'
import { resolveApiKey, shouldRecreateSocket } from '../src/lib/socketKey.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

test('el admin ve solo las pantallas del proyecto, en orden', () => {
  assert.deepEqual([...screensForRole('admin')], ['key', 'appearance', 'identity', 'currency', 'roles', 'integrations', 'account', 'danger'])
})

test('client y agent ven solo lo personal, en orden', () => {
  assert.deepEqual([...screensForRole('client')], ['personalAppearance', 'chat', 'profile'])
  assert.deepEqual([...screensForRole('agent')], ['personalAppearance', 'chat', 'profile'])
})

test('ningun rol ve pantallas del otro', () => {
  for (const id of ADMIN_SCREENS) assert.equal(PERSONAL_SCREENS.includes(id), false, id)
  for (const role of ['client', 'agent']) {
    for (const id of ADMIN_SCREENS) assert.equal(resolveScreen(role, id), null, `${role} ${id}`)
  }
  for (const id of PERSONAL_SCREENS) assert.equal(resolveScreen('admin', id), null, `admin ${id}`)
})

test('sin sesion o con rol desconocido no hay pantallas', () => {
  for (const role of [null, undefined, '', 'owner']) {
    assert.deepEqual([...screensForRole(role)], [])
    assert.equal(resolveScreen(role, 'key'), null)
  }
})

test('resolveScreen abre una pantalla propia y null vuelve a la cuadricula', () => {
  assert.equal(resolveScreen('admin', 'key'), 'key')
  assert.equal(resolveScreen('client', 'chat'), 'chat')
  assert.equal(resolveScreen('admin', null), null)
})

test('cada pantalla tiene su etiqueta en es y en', () => {
  for (const loc of [en, es]) {
    const screens = (loc as unknown as { settings: { screens: Record<string, unknown> } }).settings.screens
    for (const id of [...ADMIN_SCREENS, ...PERSONAL_SCREENS]) assert.equal(typeof screens[id], 'string', id)
  }
})

test('parseProjectResponse lee el proyecto plano que devuelve el backend (la clave se ve)', () => {
  const p = parseProjectResponse({ id: 'p1', name: 'Acme', api_key: 'sproj_abc', enforce_domain: false, settings: { theme: 'light-clean' } })
  assert.equal(p?.api_key, 'sproj_abc')
  assert.equal(p?.enforce_domain, false)
  assert.equal(p?.settings.theme, 'light-clean')
})

test('parseProjectResponse tambien acepta la forma envuelta en project', () => {
  const p = parseProjectResponse({ project: { id: 'p1', name: 'Acme', api_key: 'sproj_abc', settings: {} } })
  assert.equal(p?.api_key, 'sproj_abc')
  assert.equal(p?.enforce_domain, undefined)
})

test('parseProjectResponse rechaza respuestas sin id o sin clave y tolera settings raros', () => {
  for (const bad of [null, undefined, 'x', [], {}, { id: 'p1' }, { api_key: 'k' }, { id: '', api_key: 'k' }]) {
    assert.equal(parseProjectResponse(bad), null)
  }
  assert.deepEqual(parseProjectResponse({ id: 'p1', api_key: 'k', settings: 'raro' })?.settings, {})
})

test('shouldRecreateSocket solo si ya hay socket abierto con otra clave', () => {
  assert.equal(shouldRecreateSocket(null, 'new'), false)
  assert.equal(shouldRecreateSocket('old', 'old'), false)
  assert.equal(shouldRecreateSocket('old', 'new'), true)
})

test('resolveApiKey: la clave vigente tras regenerar manda sobre la de las props', () => {
  assert.equal(resolveApiKey('old', null), 'old')
  assert.equal(resolveApiKey('old', ''), 'old')
  assert.equal(resolveApiKey('old', 'new'), 'new')
})
