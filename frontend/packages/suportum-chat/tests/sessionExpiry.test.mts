// Pruebas de la maquina de estados del aviso de sesion vencida (lib/sessionExpiry.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  NOTICE_OUT_MS,
  isNoticeBlocking,
  nextNoticePhase,
  phaseDurationMs,
  phaseTimeoutEvent,
  shouldClearSession,
} from '../src/lib/sessionExpiry.ts'
import { GLITCH_OUT_MS } from '../src/lib/exitPhase.ts'

test('flujo completo: idle, overlay, leaving (por Ok), idle', () => {
  let phase = nextNoticePhase('idle', 'expire')
  assert.equal(phase, 'overlay')
  phase = nextNoticePhase(phase, 'ok')
  assert.equal(phase, 'leaving')
  phase = nextNoticePhase(phase, 'leave_done')
  assert.equal(phase, 'idle')
})

test('el aviso no sale solo: overlay solo avanza con Ok', () => {
  assert.equal(nextNoticePhase('overlay', 'leave_done'), 'overlay')
  assert.equal(nextNoticePhase('overlay', 'expire'), 'overlay')
})

test('otro expire con el aviso abierto o saliendo no lo duplica ni lo reinicia', () => {
  assert.equal(nextNoticePhase('overlay', 'expire'), 'overlay')
  assert.equal(nextNoticePhase('leaving', 'expire'), 'leaving')
})

test('eventos fuera de orden se ignoran', () => {
  assert.equal(nextNoticePhase('idle', 'ok'), 'idle')
  assert.equal(nextNoticePhase('idle', 'leave_done'), 'idle')
  assert.equal(nextNoticePhase('leaving', 'ok'), 'leaving')
})

test('solo leaving lleva temporizador; overlay espera el Ok', () => {
  assert.equal(phaseDurationMs('overlay'), null)
  assert.ok((phaseDurationMs('leaving') ?? 0) > NOTICE_OUT_MS)
  assert.equal(phaseDurationMs('idle'), null)
  assert.equal(phaseTimeoutEvent('overlay'), null)
  assert.equal(phaseTimeoutEvent('leaving'), 'leave_done')
  assert.equal(phaseTimeoutEvent('idle'), null)
})

test('la salida del aviso usa la misma duracion glitch del proyecto', () => {
  assert.equal(NOTICE_OUT_MS, GLITCH_OUT_MS)
})

test('la sesion se cierra al pulsar Ok, o de inmediato si el widget esta oculto', () => {
  assert.equal(shouldClearSession('overlay', true, true), false)
  assert.equal(shouldClearSession('overlay', false, true), true)
  assert.equal(shouldClearSession('leaving', true, true), true)
  assert.equal(shouldClearSession('leaving', false, true), true)
  assert.equal(shouldClearSession('idle', false, true), false)
})

test('sin token no hay nada que cerrar', () => {
  assert.equal(shouldClearSession('leaving', true, false), false)
  assert.equal(shouldClearSession('overlay', false, false), false)
})

test('el contenido de debajo es inerte solo mientras el aviso espera el Ok', () => {
  assert.equal(isNoticeBlocking('overlay'), true)
  assert.equal(isNoticeBlocking('leaving'), false)
  assert.equal(isNoticeBlocking('idle'), false)
})
