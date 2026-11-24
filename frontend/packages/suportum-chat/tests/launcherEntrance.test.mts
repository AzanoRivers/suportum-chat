// Pruebas de los tiempos de entrada del home (lib/launcherEntrance.ts) y de la senal armada (lib/authAnimation.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ENTRANCE_ARM_TTL_MS,
  ENTRANCE_BUDGET_MS,
  ENTRANCE_MAX_STEP_MS,
  ENTRANCE_START_MS,
  entranceCleanupMs,
  entranceStepMs,
  entranceTotalMs,
  glitchDir,
  iconDelayMs,
  isEntranceArmFresh,
  softTotalMs,
} from '../src/lib/launcherEntrance.ts'
import { clearLauncherEntrance, peekLauncherEntrance, requestAuthAnimation } from '../src/lib/authAnimation.ts'

test('con 7 a 9 iconos todos asentados antes del tope', () => {
  for (const n of [7, 8, 9]) {
    assert.ok(entranceTotalMs(n) <= ENTRANCE_BUDGET_MS, `n=${n} total=${entranceTotalMs(n)}`)
  }
})

test('pocos iconos usan el escalon maximo, muchos lo comprimen', () => {
  assert.equal(entranceStepMs(3), ENTRANCE_MAX_STEP_MS)
  assert.ok(entranceStepMs(20) < ENTRANCE_MAX_STEP_MS)
  assert.ok(entranceStepMs(40) <= entranceStepMs(20))
})

test('el tope se respeta con cualquier cantidad razonable', () => {
  for (let n = 1; n <= 60; n++) {
    // hasta ~60 iconos el escalon entero (>= 0) mantiene el total dentro del tope
    assert.ok(entranceTotalMs(n) <= ENTRANCE_BUDGET_MS, `n=${n}`)
  }
})

test('casos limite: 0 y 1 icono', () => {
  assert.equal(entranceStepMs(0), 0)
  assert.equal(entranceStepMs(1), 0)
  assert.equal(entranceTotalMs(0), 0)
  assert.equal(iconDelayMs(0, 1), ENTRANCE_START_MS)
})

test('el retraso crece de forma monotona con el indice y el negativo se trata como 0', () => {
  let prev = -1
  for (let i = 0; i < 8; i++) {
    const d = iconDelayMs(i, 8)
    assert.ok(d > prev)
    prev = d
  }
  assert.equal(iconDelayMs(-3, 8), ENTRANCE_START_MS)
})

test('glitchDir alterna 1 y -1', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(glitchDir), [1, -1, 1, -1, 1])
})

test('limpieza: total mas margen, por modo', () => {
  assert.ok(entranceCleanupMs('glitch', 8) > entranceTotalMs(8))
  assert.ok(entranceCleanupMs('soft', 8) > softTotalMs(8))
  assert.equal(softTotalMs(0), 0)
})

test('vigencia de la senal armada', () => {
  assert.equal(isEntranceArmFresh(0, 1000), false)
  assert.equal(isEntranceArmFresh(1000, 1000), true)
  assert.equal(isEntranceArmFresh(1000, 1000 + ENTRANCE_ARM_TTL_MS), true)
  assert.equal(isEntranceArmFresh(1000, 1001 + ENTRANCE_ARM_TTL_MS), false)
  assert.equal(isEntranceArmFresh(2000, 1000), false)
})

test('peek no consume: el remonte lo ve hasta que se limpia', () => {
  clearLauncherEntrance()
  assert.equal(peekLauncherEntrance(), false)
  requestAuthAnimation()
  assert.equal(peekLauncherEntrance(), true)
  assert.equal(peekLauncherEntrance(), true)
  clearLauncherEntrance()
  assert.equal(peekLauncherEntrance(), false)
})
