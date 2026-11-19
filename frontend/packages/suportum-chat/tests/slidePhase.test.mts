// Pruebas de la maquina de fases del deslizado de detalle (lib/slidePhase.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextSlidePhase, isSlideMounted, SLIDE_MS, SLIDE_UNMOUNT_MS, type SlidePhase, type SlideEvent } from '../src/lib/slidePhase.ts'

test('tiempos: desmonta 30 ms despues de la animacion', () => {
  assert.equal(SLIDE_MS, 270)
  assert.equal(SLIDE_UNMOUNT_MS, 300)
})

test('ciclo normal: closed, opening, open, closing, closed', () => {
  let p: SlidePhase = 'closed'
  p = nextSlidePhase(p, 'show'); assert.equal(p, 'opening')
  p = nextSlidePhase(p, 'frame'); assert.equal(p, 'open')
  p = nextSlidePhase(p, 'hide'); assert.equal(p, 'closing')
  p = nextSlidePhase(p, 'timeout'); assert.equal(p, 'closed')
})

test('reabrir mientras sale vuelve a open sin desmontar', () => {
  assert.equal(nextSlidePhase('closing', 'show'), 'open')
  assert.equal(isSlideMounted('closing'), true)
})

test('cerrar antes del primer frame desmonta de inmediato', () => {
  assert.equal(nextSlidePhase('opening', 'hide'), 'closed')
})

test('eventos fuera de fase no cambian nada', () => {
  assert.equal(nextSlidePhase('closed', 'hide'), 'closed')
  assert.equal(nextSlidePhase('closed', 'frame'), 'closed')
  assert.equal(nextSlidePhase('closed', 'timeout'), 'closed')
  assert.equal(nextSlidePhase('open', 'frame'), 'open')
  assert.equal(nextSlidePhase('open', 'timeout'), 'open')
  assert.equal(nextSlidePhase('open', 'show'), 'open')
  assert.equal(nextSlidePhase('opening', 'show'), 'opening')
  assert.equal(nextSlidePhase('opening', 'timeout'), 'opening')
  assert.equal(nextSlidePhase('closing', 'hide'), 'closing')
  assert.equal(nextSlidePhase('closing', 'frame'), 'closing')
})

test('solo closed esta desmontado', () => {
  const phases: SlidePhase[] = ['closed', 'opening', 'open', 'closing']
  assert.deepEqual(phases.map(isSlideMounted), [false, true, true, true])
})

test('todas las combinaciones devuelven una fase valida', () => {
  const phases: SlidePhase[] = ['closed', 'opening', 'open', 'closing']
  const events: SlideEvent[] = ['show', 'hide', 'frame', 'timeout']
  for (const p of phases) for (const e of events) assert.ok(phases.includes(nextSlidePhase(p, e)))
})
