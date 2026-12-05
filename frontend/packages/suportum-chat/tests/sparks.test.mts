// Pruebas puras del efecto de chispas del home: racha, fisica, zona sensible y dibujo con ctx falso.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STREAK_GAP_MS, nextStreak } from '../src/lib/clickStreak.ts'
import {
  BURST_CAP, LABEL_SCALE_MAX, MAX_LABELS, MAX_PARTICLES, SPARK_LIFE_MAX_MS, createSparkState, hasLive, labelAlpha, labelScale,
  pickSparkColor, sparkCount, spawnBurst, stepSparks, streakMix,
} from '../src/lib/sparks.ts'
import { LABEL_FONT, drawSparks, type SparkCtx } from '../src/lib/sparksDraw.ts'
import { SPARK_ZONE_TOP_RATIO, isInSparkRegion, isSparkZone } from '../src/lib/sparkZone.ts'
import { createRng } from '../src/lib/captchaGlitch.ts'
import { TAP_SLOP_PX, handleSparkClick, isTap, type SparkClickInput } from '../src/lib/sparkClick.ts'
import { frameSteps, MAX_STEP_MS, MAX_STEPS_PER_FRAME } from '../src/lib/sparks.ts'

test('racha: primer clic es 1, dentro de la ventana suma, fuera reinicia', () => {
  const a = nextStreak(null, 1000, STREAK_GAP_MS)
  assert.deepEqual(a, { count: 1, at: 1000 })
  const b = nextStreak(a, 1500, STREAK_GAP_MS)
  assert.equal(b.count, 2)
  assert.equal(nextStreak(b, 1500 + STREAK_GAP_MS + 1, STREAK_GAP_MS).count, 1)
})

test('racha: el borde exacto de STREAK_GAP_MS cuenta como seguido', () => {
  assert.equal(STREAK_GAP_MS, 700)
  const a = nextStreak(null, 0, STREAK_GAP_MS)
  assert.equal(nextStreak(a, 700, STREAK_GAP_MS).count, 2)
  assert.equal(nextStreak(a, 701, STREAK_GAP_MS).count, 1)
})

test('cantidad por racha: 10 a 24 en el primer clic y tope en 28', () => {
  assert.equal(sparkCount(1, () => 0), 10)
  assert.equal(sparkCount(1, () => 0.9999), 24)
  assert.equal(sparkCount(5, () => 0), 14)
  assert.equal(sparkCount(100, () => 0.9999), BURST_CAP)
})

test('color por racha y escala del rotulo con tope', () => {
  assert.equal(streakMix(1), 0)
  assert.equal(streakMix(50), 1)
  assert.ok(streakMix(5) > 0 && streakMix(5) < 1)
  assert.equal(labelScale(1), 1)
  assert.equal(labelScale(1000), LABEL_SCALE_MAX)
  assert.equal(pickSparkColor(() => 0), 0)
  assert.equal(pickSparkColor(() => 0.6), 1)
  assert.equal(pickSparkColor(() => 0.95), 2)
})

test('las particulas mueren, salen del pool y todo se detiene', () => {
  const s = createSparkState()
  const n = spawnBurst(s, 50, 50, 1, createRng(1), false)
  assert.equal(s.aliveParticles, n)
  assert.equal(s.aliveLabels, 1)
  assert.ok(hasLive(s))
  stepSparks(s, 100)
  assert.ok(s.particles.some((p) => p.alive))
  assert.equal(stepSparks(s, SPARK_LIFE_MAX_MS + 100), 0)
  assert.equal(s.aliveParticles, 0)
  assert.equal(hasLive(s), false)
})

test('la gravedad empuja hacia abajo', () => {
  const s = createSparkState()
  spawnBurst(s, 0, 0, 1, () => 0, false)
  const p = s.particles.find((x) => x.alive)
  assert.ok(p)
  const vy0 = p.vy
  stepSparks(s, 100)
  assert.ok(p.vy > vy0)
})

test('el pool respeta el tope duro de particulas y de rotulos', () => {
  const s = createSparkState()
  const rng = createRng(7)
  for (let i = 0; i < 100; i++) spawnBurst(s, 10, 10, 50, rng, false)
  assert.ok(s.aliveParticles <= MAX_PARTICLES)
  assert.equal(s.aliveParticles, s.particles.filter((p) => p.alive).length)
  assert.ok(s.aliveLabels <= MAX_LABELS)
  assert.equal(s.aliveLabels, s.labels.filter((l) => l.alive).length)
})

test('determinismo con rng sembrado', () => {
  const run = () => {
    const s = createSparkState()
    spawnBurst(s, 5, 6, 3, createRng(42), false)
    stepSparks(s, 120)
    return JSON.stringify(s.particles.filter((p) => p.alive))
  }
  assert.equal(run(), run())
})

test('reduced-motion: sin particulas, solo rotulo que no sube', () => {
  const s = createSparkState()
  const n = spawnBurst(s, 20, 30, 4, createRng(3), true)
  assert.equal(n, 0)
  assert.equal(s.aliveParticles, 0)
  assert.equal(s.aliveLabels, 1)
  const l = s.labels.find((x) => x.alive)
  assert.ok(l)
  assert.equal(l.rise, 0)
  assert.equal(l.text, '+4')
  stepSparks(s, 500)
  assert.equal(l.y0, 30)
  assert.ok(labelAlpha(l) < 1)
})

interface Call { op: string }

function fakeCtx() {
  const calls: Call[] = []
  const fonts: string[] = []
  const composites: string[] = []
  let font = ''
  let comp = 'source-over'
  const rec = (op: string) => () => { calls.push({ op }) }
  const ctx = {
    setTransform: rec('setTransform'), clearRect: rec('clearRect'), beginPath: rec('beginPath'), moveTo: rec('moveTo'),
    lineTo: rec('lineTo'), stroke: rec('stroke'), fillText: rec('fillText'), save: rec('save'), restore: rec('restore'),
    translate: rec('translate'), scale: rec('scale'),
    globalAlpha: 1, strokeStyle: '', fillStyle: '', lineWidth: 0, lineCap: 'butt', textAlign: 'start', textBaseline: 'alphabetic',
    get font() { return font },
    set font(v: string) { font = v; fonts.push(v) },
    get globalCompositeOperation() { return comp },
    set globalCompositeOperation(v: string) { comp = v; composites.push(v) },
  } as unknown as SparkCtx
  return { ctx, calls, fonts, composites }
}

const COLORS = { a: '#f00', b: '#0ff', c: '#fff', hot: '#ffe' }

test('dibujo: dos pasadas, lighter, sin shadowBlur, fillText con monospace', () => {
  const s = createSparkState()
  const n = spawnBurst(s, 40, 40, 1, createRng(9), false)
  const { ctx, calls, fonts, composites } = fakeCtx()
  drawSparks(ctx, s, 200, 200, 2, COLORS)
  assert.equal(calls.filter((c) => c.op === 'stroke').length, n * 2)
  assert.ok(composites.includes('lighter'))
  assert.equal('shadowBlur' in ctx, false)
  assert.ok(calls.some((c) => c.op === 'fillText'))
  assert.deepEqual([...new Set(fonts)], [LABEL_FONT])
  assert.match(LABEL_FONT, /monospace$/)
  assert.equal(ctx.lineCap, 'round')
})

test('dibujo con reduced-motion: solo fillText, sin trazos', () => {
  const s = createSparkState()
  spawnBurst(s, 40, 40, 2, createRng(9), true)
  const { ctx, calls, composites } = fakeCtx()
  drawSparks(ctx, s, 200, 200, 1, COLORS)
  assert.equal(calls.filter((c) => c.op === 'stroke').length, 0)
  assert.ok(calls.some((c) => c.op === 'fillText'))
  assert.equal(composites.length > 0, true)
})

// Nodos simulados tipo shadow: parentNode y un matches que entiende tag, clase o role.
function node(tag: string, opts: { cls?: string; role?: string; parent?: unknown } = {}) {
  return {
    parentNode: opts.parent ?? null,
    matches: (sel: string) => sel.split(',').some((part) => {
      const p = part.trim()
      if (p.startsWith('[role=')) return p === `[role="${opts.role}"]`
      if (p.startsWith('.')) return opts.cls === p.slice(1)
      return p === tag
    }),
  }
}

test('isSparkZone: fondo permitido, controles y capas excluidos', () => {
  const widget = node('div', { role: 'dialog' })
  const launcher = node('div', { cls: 'app-launcher', parent: widget })
  const grid = node('div', { cls: 'app-launcher-grid', parent: launcher })
  assert.equal(isSparkZone([grid, launcher, widget], launcher), true)

  const btn = node('button', { parent: launcher })
  const icon = node('svg', { parent: btn })
  assert.equal(isSparkZone([icon, btn, launcher, widget], launcher), false)

  const lang = node('button', { cls: 'app-lang-btn', parent: launcher })
  assert.equal(isSparkZone([lang, launcher], launcher), false)

  const dlg = node('div', { role: 'alertdialog', parent: launcher })
  const inner = node('p', { parent: dlg })
  assert.equal(isSparkZone([inner, dlg, launcher], launcher), false)

  const notice = node('div', { cls: 'session-notice', parent: launcher })
  assert.equal(isSparkZone([notice, launcher], launcher), false)
  const tip = node('div', { cls: 'app-tooltip', parent: launcher })
  assert.equal(isSparkZone([tip, launcher], launcher), false)
})

test('isSparkZone: sin contenedor en el camino no hay zona', () => {
  assert.equal(isSparkZone([node('div')], node('div')), false)
})

test('isSparkZone: contenedores completos excluidos aunque el clic caiga en un hijo no interactivo', () => {
  const launcher = node('div', { cls: 'app-launcher' })
  const iconBtn = node('button', { cls: 'app-icon-btn', parent: launcher })
  const box = node('div', { cls: 'app-icon-box', parent: iconBtn })
  const label = node('span', { cls: 'app-icon-label', parent: iconBtn })
  assert.equal(isSparkZone([box, iconBtn, launcher], launcher), false)
  assert.equal(isSparkZone([label, iconBtn, launcher], launcher), false)
  // Aunque el contenedor no fuera un button, la clase basta.
  const iconDiv = node('div', { cls: 'app-icon-btn', parent: launcher })
  assert.equal(isSparkZone([node('div', { parent: iconDiv }), iconDiv, launcher], launcher), false)

  const strip = node('div', { cls: 'app-user-strip', parent: launcher })
  for (const c of ['app-user-avatar', 'app-user-name', 'app-user-role']) {
    assert.equal(isSparkZone([node('span', { cls: c, parent: strip }), strip, launcher], launcher), false)
  }
  assert.equal(isSparkZone([strip, launcher], launcher), false)

  const footer = node('div', { cls: 'app-footer', parent: launcher })
  assert.equal(isSparkZone([node('span', { cls: 'app-footer-label', parent: footer }), footer, launcher], launcher), false)
  assert.equal(isSparkZone([node('div', { cls: 'app-lang-pills', parent: footer }), footer, launcher], launcher), false)
  assert.equal(isSparkZone([footer, launcher], launcher), false)

  const tip = node('div', { cls: 'app-tooltip', parent: launcher })
  assert.equal(isSparkZone([node('span', { parent: tip }), tip, launcher], launcher), false)
  const dlg = node('div', { role: 'dialog', parent: launcher })
  assert.equal(isSparkZone([node('p', { parent: dlg }), dlg, launcher], launcher), false)
  const notice = node('div', { cls: 'session-notice', parent: launcher })
  assert.equal(isSparkZone([node('p', { parent: notice }), notice, launcher], launcher), false)
})

test('isInSparkRegion: solo la mitad inferior, borde exacto dentro', () => {
  assert.equal(SPARK_ZONE_TOP_RATIO, 0.5)
  assert.equal(isInSparkRegion(0, 600), false)
  assert.equal(isInSparkRegion(299.9, 600), false)
  assert.equal(isInSparkRegion(300, 600), true)
  assert.equal(isInSparkRegion(599, 600), true)
  assert.equal(isInSparkRegion(100, 600, 0.1), true)
  assert.equal(isInSparkRegion(50, 0), false)
  assert.equal(isInSparkRegion(Number.NaN, 600), false)
})

const base = (over: Partial<SparkClickInput> = {}): SparkClickInput => ({
  locked: false, secondaryButton: false, inZone: () => true, y: 400, height: 600, now: 1000, streak: null, ...over,
})

test('handleSparkClick: clic valido abre la racha en 1', () => {
  const a = handleSparkClick(base())
  assert.deepEqual(a, { kind: 'burst', count: 1, liftoff: false, streak: { count: 1, at: 1000 } })
})

test('handleSparkClick: el bloqueo del despegue gana a todo y ni siquiera evalua la zona', () => {
  let zoneCalls = 0
  const streak = { count: 4, at: 900 }
  const a = handleSparkClick(base({ locked: true, secondaryButton: true, streak, inZone: () => { zoneCalls++; return false } }))
  assert.deepEqual(a, { kind: 'ignore', reason: 'locked', streak })
  assert.equal(zoneCalls, 0)
})

test('handleSparkClick: orden boton, zona, region; un clic ignorado no toca la racha', () => {
  const streak = { count: 3, at: 900 }
  assert.deepEqual(handleSparkClick(base({ secondaryButton: true, inZone: () => false, y: 0, streak })), { kind: 'ignore', reason: 'button', streak })
  assert.deepEqual(handleSparkClick(base({ inZone: () => false, y: 0, streak })), { kind: 'ignore', reason: 'zone', streak })
  assert.deepEqual(handleSparkClick(base({ y: 100, streak })), { kind: 'ignore', reason: 'region', streak })
  // Tras ignorados, un clic valido sigue la racha intacta.
  const ok = handleSparkClick(base({ y: 400, now: 1100, streak }))
  assert.equal(ok.kind === 'burst' && ok.count, 4)
})

test('handleSparkClick: la region es la mitad inferior (borde exacto dentro)', () => {
  assert.equal(handleSparkClick(base({ y: 299.9 })).kind, 'ignore')
  assert.equal(handleSparkClick(base({ y: 300 })).kind, 'burst')
})

test('handleSparkClick: el decimo clic seguido despega y reinicia la racha', () => {
  const a = handleSparkClick(base({ streak: { count: 9, at: 900 }, now: 1000 }))
  assert.deepEqual(a, { kind: 'burst', count: 10, liftoff: true, streak: null })
})

test('handleSparkClick: fuera de la ventana reinicia y un reloj que retrocede tambien', () => {
  const late = handleSparkClick(base({ streak: { count: 5, at: 1000 }, now: 1000 + STREAK_GAP_MS + 1 }))
  assert.equal(late.kind === 'burst' && late.count, 1)
  const back = handleSparkClick(base({ streak: { count: 5, at: 5000 }, now: 4000 }))
  assert.equal(back.kind === 'burst' && back.count, 1)
})

test('isTap: dentro del margen es toque, mas es arrastre (scroll)', () => {
  assert.equal(isTap(0, 0), true)
  assert.equal(isTap(TAP_SLOP_PX, 0), true)
  assert.equal(isTap(8, 8), false)
  assert.equal(isTap(0, 40), false)
  assert.equal(isTap(Number.NaN, 0), false)
})

test('frameSteps: pasos de a lo sumo 50 ms que suman el tiempo real, con tope por fotograma', () => {
  assert.deepEqual(frameSteps(0), { steps: 0, stepMs: 0 })
  assert.deepEqual(frameSteps(16), { steps: 1, stepMs: 16 })
  const slow = frameSteps(120)
  assert.equal(slow.steps, 3)
  assert.ok(slow.stepMs <= MAX_STEP_MS)
  assert.ok(Math.abs(slow.steps * slow.stepMs - 120) < 1e-9)
  const pause = frameSteps(60_000)
  assert.equal(pause.steps, MAX_STEPS_PER_FRAME)
  assert.ok(pause.steps * pause.stepMs <= MAX_STEP_MS * MAX_STEPS_PER_FRAME + 1e-9)
})
