// Pruebas de la decision y duracion de las chispas al cambiar idioma (lib/langSparks.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  LANG_SPARKS_COUNT,
  LANG_SPARKS_MARGIN_MS,
  LANG_SPARKS_MS,
  langSparksCleanupMs,
  shouldFireLangSparks,
} from '../src/lib/langSparks.ts'

test('dispara solo cuando el idioma cambia', () => {
  assert.equal(shouldFireLangSparks('es', 'en'), true)
  assert.equal(shouldFireLangSparks('en', 'es'), true)
})

test('no dispara al pulsar el idioma ya activo ni con valor vacio', () => {
  assert.equal(shouldFireLangSparks('es', 'es'), false)
  assert.equal(shouldFireLangSparks('en', ''), false)
})

test('la duracion es breve y la limpieza cubre la animacion', () => {
  assert.equal(LANG_SPARKS_MS, 450)
  assert.equal(langSparksCleanupMs(), LANG_SPARKS_MS + LANG_SPARKS_MARGIN_MS)
  assert.ok(langSparksCleanupMs() > LANG_SPARKS_MS)
})

test('hay entre 4 y 6 chispas', () => {
  assert.ok(LANG_SPARKS_COUNT >= 4 && LANG_SPARKS_COUNT <= 6)
})
