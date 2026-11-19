import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beginLoad, loadFailed, loadSucceeded, type ListLoadState } from '../src/lib/listLoad.ts'

const fresh: ListLoadState = { isLoading: false, hasLoaded: false, failed: false }

test('la primera carga pone isLoading', () => {
  assert.deepEqual(beginLoad(fresh), { isLoading: true })
})

test('con datos cargados empezar una carga no cambia nada', () => {
  assert.deepEqual(beginLoad({ ...fresh, hasLoaded: true }), {})
  assert.deepEqual(beginLoad({ isLoading: false, hasLoaded: true, failed: true }), {})
})

test('el exito marca cargado y limpia failed', () => {
  assert.deepEqual(loadSucceeded(), { isLoading: false, hasLoaded: true, failed: false })
})

test('el fallo conserva hasLoaded (no lo toca) y marca failed', () => {
  const next = { ...{ isLoading: false, hasLoaded: true, failed: false }, ...loadFailed() }
  assert.deepEqual(next, { isLoading: false, hasLoaded: true, failed: true })
  assert.equal('hasLoaded' in loadFailed(), false)
})

test('un fallo sin datos previos queda sin hasLoaded para que el gate reintente', () => {
  const next = { ...fresh, ...beginLoad(fresh), ...loadFailed() }
  assert.deepEqual(next, { isLoading: false, hasLoaded: false, failed: true })
})
