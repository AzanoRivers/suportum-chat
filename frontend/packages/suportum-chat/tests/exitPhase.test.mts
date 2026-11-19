// Pruebas de la maquina de fases de salida de avisos (lib/exitPhase.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextExitPhase, exitTotalMs, outDuration, GLITCH_OUT_MS, SOFT_OUT_MS, COLLAPSE_MS } from '../src/lib/exitPhase.ts'

test('ciclo normal: visible, leaving, hidden', () => {
  assert.equal(nextExitPhase('hidden', 'show'), 'visible')
  assert.equal(nextExitPhase('visible', 'hide'), 'leaving')
  assert.equal(nextExitPhase('leaving', 'timeout'), 'hidden')
})

test('un mensaje nuevo mientras sale cancela la salida', () => {
  assert.equal(nextExitPhase('leaving', 'show'), 'visible')
})

test('eventos fuera de fase no cambian nada', () => {
  assert.equal(nextExitPhase('hidden', 'hide'), 'hidden')
  assert.equal(nextExitPhase('hidden', 'timeout'), 'hidden')
  assert.equal(nextExitPhase('visible', 'timeout'), 'visible')
  assert.equal(nextExitPhase('leaving', 'hide'), 'leaving')
})

test('duraciones: con reserva no hay colapso, sin reserva se suma', () => {
  assert.equal(outDuration('glitch'), GLITCH_OUT_MS)
  assert.equal(outDuration('none'), SOFT_OUT_MS)
  assert.equal(exitTotalMs('glitch', true), GLITCH_OUT_MS + 30)
  assert.equal(exitTotalMs('none', false), SOFT_OUT_MS + COLLAPSE_MS + 30)
})
