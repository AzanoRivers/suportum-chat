// Pruebas puras de la curva de intensidad, el despegue a +10 y el aviso DESPEGUE / LIFTOFF (lib/sparks.ts, clickStreak.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STREAK_GAP_MS, STREAK_LIFTOFF, registerClick, type StreakState } from '../src/lib/clickStreak.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'
import { createRng } from '../src/lib/captchaGlitch.ts'
import {
  BANNER_DIP_MS, BANNER_LIFE_MS, BANNER_MAX_PX, BANNER_REDUCED_MS, LABEL_BASE_FONT_PX, LABEL_MAX_FONT_PX, LIFTOFF_MAX, LIFTOFF_MIN,
  MAX_PARTICLES, isLiftoffLocked, bannerAlpha, bannerFlicker, bannerScale, createSparkState, hasLive, labelLife, labelScale, spawnBurst, spawnLiftoff,
  stepSparks, streakIntensity,
} from '../src/lib/sparks.ts'
import { drawSparks, type SparkCtx } from '../src/lib/sparksDraw.ts'

function fakeCtx() {
  const ops: string[] = []
  const fonts: string[] = []
  const composites: string[] = []
  let font = ''
  let comp = 'source-over'
  const rec = (op: string) => () => { ops.push(op) }
  const ctx = {
    setTransform: rec('setTransform'), clearRect: rec('clearRect'), beginPath: rec('beginPath'), moveTo: rec('moveTo'),
    lineTo: rec('lineTo'), stroke: rec('stroke'), fillText: rec('fillText'), strokeText: rec('strokeText'), rect: rec('rect'),
    clip: rec('clip'), fillRect: rec('fillRect'), save: rec('save'), restore: rec('restore'), translate: rec('translate'),
    scale: rec('scale'),
    globalAlpha: 1, strokeStyle: '', fillStyle: '', lineWidth: 0, lineCap: 'butt', textAlign: 'start', textBaseline: 'alphabetic',
    get font() { return font },
    set font(v: string) { font = v; fonts.push(v) },
    get globalCompositeOperation() { return comp },
    set globalCompositeOperation(v: string) { comp = v; composites.push(v) },
  } as unknown as SparkCtx
  return { ctx, ops, fonts, composites }
}

const COLORS = { a: '#f00', b: '#0ff', c: '#fff', hot: '#ffe' }

test('streakIntensity: monotona, acotada y con valores clave', () => {
  let prev = -1
  for (let n = 1; n <= 15; n++) {
    const v = streakIntensity(n)
    assert.ok(v >= 0 && v <= 1)
    assert.ok(v >= prev)
    prev = v
  }
  assert.equal(streakIntensity(1), 0)
  assert.equal(streakIntensity(5), 0.25)
  assert.equal(streakIntensity(9), 1)
  assert.equal(streakIntensity(10), 1)
  assert.ok(streakIntensity(9) - streakIntensity(8) > streakIntensity(3) - streakIntensity(2))
})

test('tamano del +N crece de +1 a +9 y cabe en 375 px', () => {
  assert.equal(labelScale(1), 1)
  for (let n = 2; n <= 9; n++) assert.ok(labelScale(n) > labelScale(n - 1))
  assert.equal(labelScale(10), labelScale(9))
  assert.equal(LABEL_BASE_FONT_PX * labelScale(10), LABEL_MAX_FONT_PX)
  assert.ok('+10'.length * 0.6 * LABEL_MAX_FONT_PX < 375)
  assert.ok(labelLife(10) > labelLife(1))
  assert.equal(labelLife(10), 1000)
})

test('despegue: el clic #10 lo dispara una sola vez y reinicia la racha', () => {
  let state: StreakState | null = null
  let liftoffs = 0
  const counts: number[] = []
  for (let i = 0; i < 10; i++) {
    const r = registerClick(state, i * 100, STREAK_GAP_MS)
    state = r.state
    counts.push(r.count)
    if (r.liftoff) liftoffs++
  }
  assert.deepEqual(counts, [1, 2, 3, 4, 5, 6, 7, 8, 9, STREAK_LIFTOFF])
  assert.equal(liftoffs, 1)
  assert.equal(state, null)
  // Aun dentro de la ventana el siguiente clic es +1, y fuera de ella tambien.
  const next = registerClick(state, 1000, STREAK_GAP_MS)
  assert.equal(next.count, 1)
  assert.equal(next.liftoff, false)
  assert.equal(registerClick(next.state, 1000 + STREAK_GAP_MS + 1, STREAK_GAP_MS).count, 1)
})

test('onLiftoff: una sola llamada por despegue', () => {
  let state: StreakState | null = null
  let calls = 0
  const click = (t: number) => {
    const r = registerClick(state, t, STREAK_GAP_MS)
    state = r.state
    if (r.liftoff) calls++
  }
  for (let i = 0; i < 10; i++) click(i * 50)
  assert.equal(calls, 1)
  for (let i = 0; i < 10; i++) click(1000 + i * 50)
  assert.equal(calls, 2)
})

test('texto del aviso desde i18n en es y en', () => {
  assert.equal(es.home.liftoff, 'DESPEGUE')
  assert.equal(en.home.liftoff, 'LIFTOFF')
})

test('aviso: entrada con punch, mantenimiento, salida y fin', () => {
  const s = createSparkState()
  const rng = createRng(5)
  spawnLiftoff(s, 375, 500, 'DESPEGUE', rng, false)
  const b = s.banner
  assert.ok(b.alive)
  assert.ok(bannerScale(b) > 1.5)
  stepSparks(s, 160, rng)
  assert.equal(bannerScale(b), 1)
  stepSparks(s, 400, rng)
  assert.equal(bannerAlpha(b), 1)
  stepSparks(s, 700, rng)
  assert.ok(bannerAlpha(b) > 0 && bannerAlpha(b) < 1)
  stepSparks(s, BANNER_LIFE_MS + 2000, rng)
  assert.equal(b.alive, false)
  assert.equal(s.aliveParticles, 0)
  assert.equal(hasLive(s), false)
})

test('aviso: tamano acotado, ancho en 375 px, destellos limitados', () => {
  const s = createSparkState()
  spawnLiftoff(s, 375, 500, 'DESPEGUE', createRng(1), false)
  assert.ok(40 * s.banner.fontScale <= BANNER_MAX_PX)
  assert.ok(8 * 34 * s.banner.fontScale <= 375 * 0.7 + 0.001)
  spawnLiftoff(s, 2000, 500, 'LIFTOFF', createRng(1), false)
  assert.equal(40 * s.banner.fontScale, BANNER_MAX_PX)
  assert.ok(BANNER_DIP_MS.length <= 3)
  s.banner.age = BANNER_DIP_MS[0][0] + 1
  assert.ok(bannerFlicker(s.banner) < 1)
  s.banner.age = 100
  assert.equal(bannerFlicker(s.banner), 1)
})

test('despegue: 40 a 60 chispas hacia arriba y tope duro del pool', () => {
  const s = createSparkState()
  const n = spawnLiftoff(s, 375, 500, 'DESPEGUE', createRng(2), false)
  assert.ok(n >= LIFTOFF_MIN && n <= LIFTOFF_MAX)
  const p = s.particles.find((x) => x.alive)
  assert.ok(p && p.vy < 0 && p.g < 0 && p.y === 500)
  for (let i = 0; i < 30; i++) spawnLiftoff(s, 375, 500, 'DESPEGUE', createRng(i), false)
  assert.ok(s.aliveParticles <= MAX_PARTICLES)
})

test('+N con temblor desde +6 y sin temblor con reduced-motion', () => {
  const s = createSparkState()
  spawnBurst(s, 50, 50, 6, createRng(1), false)
  const l = s.labels.find((x) => x.alive)
  assert.ok(l && l.shake >= 1 && l.shake <= 2)
  stepSparks(s, 16, createRng(3))
  assert.ok(Math.abs(l.jx) <= 2 && Math.abs(l.jy) <= 2)
  const r = createSparkState()
  spawnBurst(r, 50, 50, 9, createRng(1), true)
  const rl = r.labels.find((x) => x.alive)
  assert.ok(rl && rl.shake === 0 && rl.rise === 0 && rl.scale > 2)
})

test('dibujo del aviso: caracter por caracter, lighter, monospace, sin shadowBlur', () => {
  const s = createSparkState()
  spawnLiftoff(s, 375, 500, 'LIFTOFF', createRng(4), false)
  for (const p of s.particles) p.alive = false
  s.aliveParticles = 0
  stepSparks(s, 20, createRng(4))
  const { ctx, ops, fonts, composites } = fakeCtx()
  drawSparks(ctx, s, 375, 500, 1, COLORS)
  // Tres capas de texto (rosa, cian, principal) de 7 caracteres, mas las franjas de glitch.
  assert.ok(ops.filter((o) => o === 'fillText').length >= 7 * 3)
  assert.ok(composites.includes('lighter'))
  assert.equal('shadowBlur' in ctx, false)
  assert.ok(fonts.length > 0 && fonts.every((f) => f.endsWith('monospace')))
})

test('aviso con reduced-motion: solo opacidad, sin particulas ni cortes', () => {
  const s = createSparkState()
  const n = spawnLiftoff(s, 375, 500, 'LIFTOFF', createRng(4), true)
  assert.equal(n, 0)
  assert.equal(s.banner.life, BANNER_REDUCED_MS)
  assert.equal(bannerScale(s.banner), 1)
  assert.equal(bannerFlicker(s.banner), 1)
  stepSparks(s, 600, createRng(1))
  const { ctx, ops, composites } = fakeCtx()
  drawSparks(ctx, s, 375, 500, 1, COLORS)
  assert.equal(ops.filter((o) => o === 'fillText').length, 7)
  assert.equal(ops.filter((o) => o === 'clip' || o === 'fillRect').length, 0)
  assert.equal(composites.includes('lighter'), false)
  stepSparks(s, BANNER_REDUCED_MS, createRng(1))
  assert.equal(s.banner.alive, false)
})

test('sin residuos: muchas rafagas con reloj falso terminan en 0 vivas, pool libre y buffer completo limpio', () => {
  const s = createSparkState()
  const rng = createRng(11)
  let now = 0
  for (let i = 0; i < 60; i++) {
    spawnBurst(s, (i * 13) % 300, 590, (i % 10) + 1, rng, false)
    if (i % 10 === 9) spawnLiftoff(s, 375, 613, 'DESPEGUE', rng, false)
    now += 40
    stepSparks(s, 40, rng)
  }
  // Avanza el reloj falso mas alla de la vida maxima de todo (chispas 1100 ms, rotulos 1000, aviso 1460).
  for (let t = 0; t < 4000; t += 16) stepSparks(s, 16, rng)
  assert.equal(s.aliveParticles, 0)
  assert.equal(s.aliveLabels, 0)
  assert.equal(s.particles.filter((p) => p.alive).length, 0)
  assert.equal(s.labels.filter((l) => l.alive).length, 0)
  assert.equal(s.banner.alive, false)
  assert.equal(hasLive(s), false)
  // El pool queda libre: una rafaga nueva obtiene su cantidad completa.
  assert.ok(spawnBurst(s, 10, 10, 1, createRng(1), false) >= 10)
})

test('el ultimo dibujo limpia TODO el buffer con identidad, tambien con dpr fraccionario', () => {
  const s = createSparkState()
  const calls: { op: string; args: number[] }[] = []
  const ctx = {
    setTransform: (...a: number[]) => { calls.push({ op: 'setTransform', args: a }) },
    clearRect: (...a: number[]) => { calls.push({ op: 'clearRect', args: a }) },
    save() {}, restore() {}, translate() {}, scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fillText() {},
    strokeText() {}, rect() {}, clip() {}, fillRect() {},
    globalAlpha: 1, globalCompositeOperation: 'source-over', strokeStyle: '', fillStyle: '', lineWidth: 0, lineCap: 'butt',
    font: '', textAlign: 'start', textBaseline: 'alphabetic',
  } as unknown as SparkCtx
  // 375x613 a dpr 1.5: el buffer es 563x920 (redondeo) y w*dpr = 562.5, h*dpr = 919.5: un clear escalado no cubre la ultima fila.
  drawSparks(ctx, s, 375, 613, 1.5, COLORS, 563, 920)
  const clear = calls.findIndex((c) => c.op === 'clearRect')
  assert.deepEqual(calls[clear].args, [0, 0, 563, 920])
  const before = calls.slice(0, clear).filter((c) => c.op === 'setTransform').pop()
  assert.deepEqual(before?.args, [1, 0, 0, 1, 0, 0])
  // Sin tamano de buffer explicito el limite por defecto tambien cubre el redondeo hacia arriba.
  calls.length = 0
  drawSparks(ctx, s, 375, 613, 1.5, COLORS)
  const c2 = calls.find((c) => c.op === 'clearRect')
  assert.ok(c2 && c2.args[2] >= 563 && c2.args[3] >= 920)
})

// Reproduce el flujo del hook (bloqueo, racha, rafaga, onStreak, despegue) sobre el estado puro.
function makeSim(reduced: boolean) {
  const state = createSparkState()
  const rng = createRng(21)
  const sim = {
    state, now: 0, streak: null as StreakState | null, onStreak: [] as number[], liftoffs: 0,
    click() {
      if (isLiftoffLocked(state)) return false
      const r = registerClick(sim.streak, sim.now, STREAK_GAP_MS)
      sim.streak = r.state
      spawnBurst(state, 100, 400, r.count, rng, reduced, r.liftoff)
      sim.onStreak.push(r.count)
      if (r.liftoff) { spawnLiftoff(state, 375, 500, 'LIFTOFF', rng, reduced); sim.liftoffs++ }
      return true
    },
    advance(ms: number) {
      for (let t = 0; t < ms; t += 10) { stepSparks(state, 10, rng); sim.now += 10 }
    },
  }
  return sim
}

test('bloqueo: se activa en el despegue, bloquea clics y se libera al vaciarse los tres elementos', () => {
  const sim = makeSim(false)
  for (let i = 0; i < 10; i++) { assert.equal(sim.click(), true); sim.advance(30) }
  assert.equal(sim.liftoffs, 1)
  assert.equal(isLiftoffLocked(sim.state), true)
  const snapshot = JSON.stringify([sim.onStreak, sim.streak, sim.state.aliveParticles, sim.state.aliveLabels])
  // Clics durante el bloqueo: no cambian racha, no crean elementos, no llaman a onStreak.
  for (let i = 0; i < 5; i++) assert.equal(sim.click(), false)
  assert.equal(JSON.stringify([sim.onStreak, sim.streak, sim.state.aliveParticles, sim.state.aliveLabels]), snapshot)
  assert.equal(sim.liftoffs, 1)
  // Con el reloj real de la animacion: sigue bloqueado mientras viva el aviso (1460 ms).
  sim.advance(1000)
  assert.equal(isLiftoffLocked(sim.state), true)
  // Se libera exactamente cuando no queda aviso, +10 ni chispa del despegue.
  let guard = 0
  while (isLiftoffLocked(sim.state) && guard++ < 1000) sim.advance(10)
  const s = sim.state
  assert.equal(s.banner.alive, false)
  assert.equal(s.labels.some((l) => l.alive && l.liftoff), false)
  assert.equal(s.particles.some((p) => p.alive && p.liftoff), false)
  // El siguiente clic es +1 aunque haya pasado poco desde el #10 (la racha quedo en null).
  assert.equal(sim.click(), true)
  assert.equal(sim.onStreak[sim.onStreak.length - 1], 1)
})

test('bloqueo: cada elemento del despegue lo sostiene por separado', () => {
  const s = createSparkState()
  const rng = createRng(3)
  spawnBurst(s, 10, 10, 10, rng, false, true)
  spawnLiftoff(s, 375, 500, 'LIFTOFF', rng, false)
  assert.equal(isLiftoffLocked(s), true)
  s.banner.alive = false
  assert.equal(isLiftoffLocked(s), true)
  for (const l of s.labels) l.alive = false
  s.aliveLabels = 0
  assert.equal(isLiftoffLocked(s), true)
  for (const p of s.particles) if (p.liftoff) p.alive = false
  assert.equal(isLiftoffLocked(s), false)
})

test('bloqueo: las chispas normales de clics anteriores no lo sostienen', () => {
  const s = createSparkState()
  spawnBurst(s, 10, 10, 3, createRng(1), false)
  assert.ok(s.aliveParticles > 0)
  assert.equal(isLiftoffLocked(s), false)
})

test('bloqueo con reduced-motion: dura lo mismo que el aviso (1200 ms)', () => {
  const sim = makeSim(true)
  for (let i = 0; i < 10; i++) sim.click()
  assert.equal(sim.liftoffs, 1)
  assert.equal(sim.state.aliveParticles, 0)
  sim.advance(BANNER_REDUCED_MS - 50)
  assert.equal(isLiftoffLocked(sim.state), true)
  assert.equal(sim.click(), false)
  sim.advance(100)
  assert.equal(isLiftoffLocked(sim.state), false)
  assert.equal(sim.click(), true)
  assert.equal(sim.onStreak[sim.onStreak.length - 1], 1)
})

test('fotosensibilidad: el glitch del aviso cambia a lo sumo a 30 fps y el brillo a lo sumo 3 veces por segundo', () => {
  // Pantalla de 120 Hz: pasos de ~8.3 ms durante toda la vida del aviso.
  const s = createSparkState()
  const rng = createRng(11)
  spawnLiftoff(s, 375, 500, 'DESPEGUE', rng, false)
  const b = s.banner
  const signature = (): string => `${b.frame.bandCount}:${b.frame.split}:${b.frame.alpha}:${b.frame.bands.map((x) => `${x.y}/${x.dx}`).join(',')}`
  let last = signature()
  let rerolls = 0
  let flickerChanges = 0
  let lastFlicker = bannerFlicker(b)
  const step = 1000 / 120
  let elapsed = 0
  while (b.alive && elapsed < 5000) {
    stepSparks(s, step, rng)
    elapsed += step
    const sig = signature()
    if (sig !== last) { rerolls++; last = sig }
    const f = bannerFlicker(b)
    if (f !== lastFlicker) { flickerChanges++; lastFlicker = f }
  }
  const seconds = BANNER_LIFE_MS / 1000
  // 30 fps: como mucho un re-sorteo cada GLITCH_FRAME_MS (33 ms).
  assert.ok(rerolls <= Math.ceil(BANNER_LIFE_MS / 33) + 1, `${rerolls} re-sorteos del glitch`)
  // Los cambios de brillo (entrar y salir de cada bajon) no pasan de 3 pares por segundo: 6 transiciones por segundo.
  assert.ok(flickerChanges / seconds <= 6, `${flickerChanges} cambios de brillo en ${seconds} s`)
  assert.ok(BANNER_DIP_MS.length <= 3)
})
