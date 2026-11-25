// Pruebas puras de lib/safeStorage.ts (con un storage falso) y de lib/backNav.ts.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  LEGACY_KEYS,
  readStorage,
  readStorageMigrating,
  removeStorage,
  setPersistence,
  setStorageBackend,
  STORAGE_KEYS,
  writeStorage,
  type StorageBackend,
} from '../src/lib/safeStorage.ts'
import { readStoredPageSize, storePageSize } from '../src/lib/pagination.ts'
import { resolveBackAction } from '../src/lib/backNav.ts'

function fakeStorage(seed: Record<string, string> = {}): StorageBackend & { data: Map<string, string>; calls: number } {
  const data = new Map(Object.entries(seed))
  const api = {
    data,
    calls: 0,
    getItem(k: string) { api.calls++; return data.has(k) ? (data.get(k) as string) : null },
    setItem(k: string, v: string) { api.calls++; data.set(k, v) },
    removeItem(k: string) { api.calls++; data.delete(k) },
  }
  return api
}

function throwingStorage(): StorageBackend {
  const boom = () => { throw new Error('blocked') }
  return { getItem: boom, setItem: boom, removeItem: boom }
}

beforeEach(() => {
  setPersistence(true)
  setStorageBackend(null)
})

test('lee, escribe y borra claves propias', () => {
  const s = fakeStorage()
  setStorageBackend(s)
  assert.deepEqual(readStorage(STORAGE_KEYS.theme), { ok: true, value: null })
  assert.deepEqual(writeStorage(STORAGE_KEYS.theme, 'light-clean'), { ok: true, value: true })
  assert.deepEqual(readStorage(STORAGE_KEYS.theme), { ok: true, value: 'light-clean' })
  assert.deepEqual(removeStorage(STORAGE_KEYS.theme), { ok: true, value: true })
  assert.equal(s.data.size, 0)
})

test('todas las claves del widget llevan el prefijo suportum:', () => {
  for (const key of Object.values(STORAGE_KEYS)) assert.ok(key.startsWith('suportum:'))
})

test('rechaza claves ajenas sin tocar el storage', () => {
  const s = fakeStorage({ theme: 'x' })
  setStorageBackend(s)
  for (const bad of ['theme', 'otra:clave', 'suportum-theme', 'suportum:', '']) {
    assert.deepEqual(readStorage(bad), { ok: false, reason: 'invalid_key' })
    assert.deepEqual(writeStorage(bad, '1'), { ok: false, reason: 'invalid_key' })
    assert.deepEqual(removeStorage(bad), { ok: false, reason: 'invalid_key' })
  }
  assert.equal(s.calls, 0)
})

test('con persist apagado no lee ni escribe nada', () => {
  const s = fakeStorage({ [STORAGE_KEYS.theme]: 'light-clean' })
  setStorageBackend(s)
  setPersistence(false)
  assert.deepEqual(readStorage(STORAGE_KEYS.theme), { ok: false, reason: 'disabled' })
  assert.deepEqual(writeStorage(STORAGE_KEYS.theme, 'dark-dragon'), { ok: false, reason: 'disabled' })
  assert.deepEqual(removeStorage(STORAGE_KEYS.theme), { ok: false, reason: 'disabled' })
  assert.deepEqual(readStorageMigrating(STORAGE_KEYS.theme, LEGACY_KEYS.theme), { ok: false, reason: 'disabled' })
  assert.equal(s.calls, 0)
  assert.equal(s.data.get(STORAGE_KEYS.theme), 'light-clean')
})

test('un storage que lanza nunca propaga la excepcion', () => {
  setStorageBackend(throwingStorage())
  assert.deepEqual(readStorage(STORAGE_KEYS.theme), { ok: false, reason: 'error' })
  assert.deepEqual(writeStorage(STORAGE_KEYS.theme, 'x'), { ok: false, reason: 'error' })
  assert.deepEqual(removeStorage(STORAGE_KEYS.theme), { ok: false, reason: 'error' })
  assert.deepEqual(readStorageMigrating(STORAGE_KEYS.theme, LEGACY_KEYS.theme), { ok: false, reason: 'error' })
})

test('sin storage disponible (SSR, bloqueado) el resultado es unavailable', () => {
  // Node no define localStorage global: es el caso SSR.
  assert.deepEqual(readStorage(STORAGE_KEYS.pageSize), { ok: false, reason: 'unavailable' })
  assert.deepEqual(writeStorage(STORAGE_KEYS.pageSize, '40'), { ok: false, reason: 'unavailable' })
})

test('migra la clave antigua una sola vez y la borra', () => {
  const s = fakeStorage({ [LEGACY_KEYS.theme]: 'light-clean' })
  setStorageBackend(s)
  assert.deepEqual(readStorageMigrating(STORAGE_KEYS.theme, LEGACY_KEYS.theme), { ok: true, value: 'light-clean' })
  assert.equal(s.data.get(STORAGE_KEYS.theme), 'light-clean')
  assert.equal(s.data.has(LEGACY_KEYS.theme), false)
  assert.deepEqual(readStorageMigrating(STORAGE_KEYS.theme, LEGACY_KEYS.theme), { ok: true, value: 'light-clean' })
})

test('la clave nueva gana sobre la antigua y no se toca la antigua', () => {
  const s = fakeStorage({ [STORAGE_KEYS.locale]: 'es', [LEGACY_KEYS.locale]: 'en' })
  setStorageBackend(s)
  assert.deepEqual(readStorageMigrating(STORAGE_KEYS.locale, LEGACY_KEYS.locale), { ok: true, value: 'es' })
  assert.equal(s.data.get(LEGACY_KEYS.locale), 'en')
})

test('sin ninguna de las dos claves devuelve null', () => {
  setStorageBackend(fakeStorage())
  assert.deepEqual(readStorageMigrating(STORAGE_KEYS.locale, LEGACY_KEYS.locale), { ok: true, value: null })
})

test('el tamano de pagina usa safeStorage y cae al defecto', () => {
  const s = fakeStorage()
  setStorageBackend(s)
  assert.equal(readStoredPageSize(), 20)
  storePageSize(40)
  assert.equal(s.data.get(STORAGE_KEYS.pageSize), '40')
  assert.equal(readStoredPageSize(), 40)
  s.data.set(STORAGE_KEYS.pageSize, 'basura')
  assert.equal(readStoredPageSize(), 20)
  setPersistence(false)
  assert.equal(readStoredPageSize(), 20)
  s.calls = 0
  storePageSize(60)
  assert.equal(s.calls, 0)
})

test('atras: nivel interno, launcher o nada', () => {
  assert.equal(resolveBackAction(true, true), 'inner')
  assert.equal(resolveBackAction(true, false), 'launcher')
  assert.equal(resolveBackAction(false, false), 'none')
  assert.equal(resolveBackAction(false, true), 'none')
})

test('el parametro persist (por instancia) manda sobre la bandera global', () => {
  const s = fakeStorage()
  setStorageBackend(s)
  // Global encendida, esta instancia apagada: no toca el storage.
  setPersistence(true)
  assert.deepEqual(writeStorage(STORAGE_KEYS.theme, 'light-clean', false), { ok: false, reason: 'disabled' })
  assert.deepEqual(readStorage(STORAGE_KEYS.theme, false), { ok: false, reason: 'disabled' })
  assert.deepEqual(readStorageMigrating(STORAGE_KEYS.theme, LEGACY_KEYS.theme, false), { ok: false, reason: 'disabled' })
  assert.equal(s.calls, 0)
  // Global apagada, esta instancia encendida: si persiste.
  setPersistence(false)
  assert.deepEqual(writeStorage(STORAGE_KEYS.theme, 'light-clean', true), { ok: true, value: true })
  assert.deepEqual(readStorage(STORAGE_KEYS.theme, true), { ok: true, value: 'light-clean' })
  // Sin parametro vale la bandera global.
  assert.deepEqual(readStorage(STORAGE_KEYS.theme), { ok: false, reason: 'disabled' })
})
