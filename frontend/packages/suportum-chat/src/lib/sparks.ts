// Fisica y estado de las chispas del fondo del home. Funciones PURAS con `rng` inyectable, sin DOM: testeables y sin
// asignaciones por fotograma (pools preasignados con tope duro). El dibujo vive en lib/sparksDraw.ts.

import { STREAK_LIFTOFF } from './clickStreak.ts'
import { GLITCH_DURATION_MS, GLITCH_FRAME_MS, createGlitchFrame, fillGlitchFrame, type GlitchFrame } from './captchaGlitch.ts'

export { STREAK_LIFTOFF }

export const MAX_PARTICLES = 480
export const MAX_LABELS = 12
export const BURST_MIN = 10
export const BURST_MAX = 24
export const BURST_CAP = 28
export const SPARK_LIFE_MIN_MS = 450
export const SPARK_LIFE_MAX_MS = 700
/** Velocidad inicial en px por segundo y gravedad hacia abajo en px por segundo al cuadrado. */
export const SPARK_SPEED_MIN = 110
export const SPARK_SPEED_MAX = 300
export const SPARK_GRAVITY = 360
/** Largo del rastro de cada chispa en px. */
export const SPARK_LEN_MIN = 6
export const SPARK_LEN_MAX = 14

/** Racha en la que el +N llega a su tamano, brillo y halo maximos (los +9 y +10 son iguales). */
export const STREAK_PEAK = 9
/** Tamano del +N en px: base en +1 y maximo en +9/+10 (ajustable). Fuente base del lienzo: bold 16px monospace. */
export const LABEL_BASE_FONT_PX = 16
export const LABEL_MAX_FONT_PX = 46
export const LABEL_SCALE_MAX = LABEL_MAX_FONT_PX / LABEL_BASE_FONT_PX
/** Vida del +N: 700 ms en +1 y hasta 1000 ms en el maximo. */
export const LABEL_LIFE_MS = 700
export const LABEL_LIFE_MAX_MS = 1000
export const LABEL_RISE_MIN = 28
export const LABEL_RISE_MAX = 40
/** Desde esta racha el +N tiembla 1 a 2 px. */
export const SHAKE_FROM = 6

/** Aviso de despegue: entrada con punch, mantenimiento y salida (ms). Total 1460 ms. */
export const BANNER_ENTER_MS = 160
export const BANNER_HOLD_MS = 1000
export const BANNER_EXIT_MS = 300
export const BANNER_LIFE_MS = BANNER_ENTER_MS + BANNER_HOLD_MS + BANNER_EXIT_MS
/** Con movimiento reducido: solo fundido de opacidad. */
export const BANNER_REDUCED_MS = 1200
/** Tamano de fuente maximo del aviso (px) y fraccion del ancho del contenedor que ocupa. */
export const BANNER_MAX_PX = 54
export const BANNER_WIDTH_RATIO = 0.7
/** Fuente base del lienzo para el aviso y avance por caracter en unidades de esa fuente (0.6 em de monospace + tracking). */
export const BANNER_BASE_PX = 40
export const BANNER_STEP = 34
/** Alto de la caja del texto en unidades de fuente base (para bandas de glitch y lineas de escaneo). */
export const BANNER_BOX_H = 44
export const BANNER_PUNCH_FROM = 1.6
/** Fotosensibilidad: dos bajones breves de brillo (nunca mas de 3 destellos por segundo, sin cambios de pantalla completa). */
export const BANNER_DIP_MS: readonly [number, number][] = [[220, 290], [450, 520]]
export const BANNER_DIP_LEVEL = 0.6

/** Chispas del despegue (hacia arriba desde la base): cantidad, gravedad invertida (px/s2), estela (px). */
export const LIFTOFF_MIN = 40
export const LIFTOFF_MAX = 60
export const LIFTOFF_SPEED_MIN = 320
export const LIFTOFF_SPEED_MAX = 640
export const LIFTOFF_GRAVITY = -260
export const LIFTOFF_LEN_MIN = 14
export const LIFTOFF_LEN_MAX = 30
export const LIFTOFF_LIFE_MIN_MS = 700
export const LIFTOFF_LIFE_MAX_MS = 1100

export interface Particle {
  alive: boolean
  x: number
  y: number
  vx: number
  vy: number
  /** Aceleracion vertical en px/s2: positiva cae, negativa sube (despegue). */
  g: number
  age: number
  life: number
  len: number
  /** 0 rosa (--spark-a), 1 cian (--spark-b), 2 blanco (--spark-c). */
  color: number
  /** true si es una chispa del despegue (sostiene el bloqueo de entrada). */
  liftoff: boolean
}

export interface SparkLabel {
  alive: boolean
  x: number
  y0: number
  rise: number
  age: number
  life: number
  text: string
  scale: number
  /** 0 rosa, 1 cian. */
  mix: number
  /** 0 a 1, curva ease-in de la racha. */
  intensity: number
  /** Temblor maximo en px (0 si no hay) y desplazamiento actual. */
  shake: number
  jx: number
  jy: number
  /** Separacion RGB en unidades de la fuente base (ya dividida por la escala). */
  split: number
  /** true si es el +10 del clic que dispara el despegue (sostiene el bloqueo de entrada). */
  liftoff: boolean
}

export interface Banner {
  alive: boolean
  age: number
  life: number
  reduced: boolean
  text: string
  x: number
  y: number
  /** Escala de la fuente base (BANNER_BASE_PX) para que el texto ocupe el ancho previsto, con tope BANNER_MAX_PX. */
  fontScale: number
  frame: GlitchFrame
  /** ms desde el ultimo re-sorteo del glitch: se re-sortea cada GLITCH_FRAME_MS (30 fps), no por fotograma (120 Hz). */
  glitchAcc: number
}

export interface SparkState {
  particles: Particle[]
  labels: SparkLabel[]
  banner: Banner
  aliveParticles: number
  aliveLabels: number
}

export function createSparkState(): SparkState {
  const particles: Particle[] = []
  for (let i = 0; i < MAX_PARTICLES; i++) {
    particles.push({ alive: false, x: 0, y: 0, vx: 0, vy: 0, g: SPARK_GRAVITY, age: 0, life: 1, len: 0, color: 0, liftoff: false })
  }
  const labels: SparkLabel[] = []
  for (let i = 0; i < MAX_LABELS; i++) {
    labels.push({ alive: false, x: 0, y0: 0, rise: 0, age: 0, life: 1, text: '', scale: 1, mix: 0, intensity: 0, shake: 0, jx: 0, jy: 0, split: 0, liftoff: false })
  }
  const banner: Banner = { alive: false, age: 0, life: BANNER_LIFE_MS, reduced: false, text: '', x: 0, y: 0, fontScale: 1, frame: createGlitchFrame(), glitchAcc: 0 }
  return { particles, labels, banner, aliveParticles: 0, aliveLabels: 0 }
}

export function hasLive(state: SparkState): boolean {
  return state.aliveParticles > 0 || state.aliveLabels > 0 || state.banner.alive
}

/**
 * Bloqueo de entrada del despegue: true mientras viva CUALQUIER elemento visual del despegue (el aviso, el +10 del clic #10
 * o alguna chispa que sube). Se calcula sobre el estado real de los pools, sin temporizador propio: se activa en
 * `spawnLiftoff` y se libera solo en el instante en que se vacian los tres. Las chispas normales de clics anteriores no
 * lo sostienen.
 */
export function isLiftoffLocked(state: SparkState): boolean {
  if (state.banner.alive) return true
  for (const l of state.labels) if (l.alive && l.liftoff) return true
  for (const p of state.particles) if (p.alive && p.liftoff) return true
  return false
}

/**
 * Intensidad 0 a 1 de la racha: ease-in (cuadratica) de +1 a +9, constante en 1 desde +9. Monotona y acotada:
 * los ultimos numeros explotan mas que los primeros.
 */
export function streakIntensity(streak: number): number {
  const p = Math.min(1, Math.max(0, (streak - 1) / (STREAK_PEAK - 1)))
  return p * p
}

/** Chispas por clic: 10 a 24 al azar, +1 por cada clic de racha, con tope en 28. */
export function sparkCount(streak: number, rng: () => number): number {
  const base = BURST_MIN + Math.floor(rng() * (BURST_MAX - BURST_MIN + 1))
  return Math.min(BURST_CAP, base + Math.max(0, streak - 1))
}

/** Multiplicador de velocidad: 1 en el primer clic, hasta 1.63 en +10. */
export function speedFactor(streak: number): number {
  return 1 + Math.min(Math.max(0, streak - 1), STREAK_PEAK) * 0.07
}

/** 0 (rosa) a 1 (cian) segun la racha (lineal hasta +9). */
export function streakMix(streak: number): number {
  return Math.min(1, Math.max(0, (streak - 1) / (STREAK_PEAK - 1)))
}

/** Escala del +N: 1 en +1 (16 px) hasta LABEL_SCALE_MAX (46 px) en +9 y +10. */
export function labelScale(streak: number): number {
  return 1 + (LABEL_SCALE_MAX - 1) * streakIntensity(streak)
}

/** Vida del +N en ms: 700 en +1, hasta 1000 en el maximo. */
export function labelLife(streak: number): number {
  return LABEL_LIFE_MS + (LABEL_LIFE_MAX_MS - LABEL_LIFE_MS) * streakIntensity(streak)
}

/** Color de una chispa: rosa 50%, cian 38%, blanco ocasional 12%. */
export function pickSparkColor(rng: () => number): number {
  const r = rng()
  return r < 0.5 ? 0 : r < 0.88 ? 1 : 2
}

function freeParticle(state: SparkState): Particle | null {
  for (const p of state.particles) if (!p.alive) return p
  return null
}

function takeLabel(state: SparkState): SparkLabel {
  let oldest = state.labels[0]
  for (const l of state.labels) {
    if (!l.alive) return l
    if (l.age > oldest.age) oldest = l
  }
  // Pool lleno: se recicla el mas viejo.
  state.aliveLabels--
  oldest.alive = false
  return oldest
}

/**
 * Crea una rafaga en (x, y). Devuelve cuantas chispas entraron al pool (el tope duro puede recortarlas).
 * Con `reduced` no hay chispas ni temblor: solo el rotulo (con su tamano creciente), que se desvanece por opacidad sin subir.
 * `liftoff` marca el rotulo como el +10 del despegue (las chispas radiales del clic no sostienen el bloqueo).
 */
export function spawnBurst(state: SparkState, x: number, y: number, streak: number, rng: () => number, reduced: boolean, liftoff = false): number {
  let spawned = 0
  if (!reduced) {
    const n = sparkCount(streak, rng)
    const speedK = speedFactor(streak)
    for (let i = 0; i < n; i++) {
      const p = freeParticle(state)
      if (!p) break
      const angle = rng() * Math.PI * 2
      const speed = (SPARK_SPEED_MIN + rng() * (SPARK_SPEED_MAX - SPARK_SPEED_MIN)) * speedK
      p.alive = true
      p.x = x
      p.y = y
      p.vx = Math.cos(angle) * speed
      p.vy = Math.sin(angle) * speed
      p.g = SPARK_GRAVITY
      p.age = 0
      p.life = SPARK_LIFE_MIN_MS + rng() * (SPARK_LIFE_MAX_MS - SPARK_LIFE_MIN_MS)
      p.len = SPARK_LEN_MIN + rng() * (SPARK_LEN_MAX - SPARK_LEN_MIN)
      p.color = pickSparkColor(rng)
      p.liftoff = false
      state.aliveParticles++
      spawned++
    }
  }
  const intensity = streakIntensity(streak)
  const scale = labelScale(streak)
  const l = takeLabel(state)
  l.alive = true
  l.x = x
  l.y0 = y
  l.rise = reduced ? 0 : (LABEL_RISE_MIN + rng() * (LABEL_RISE_MAX - LABEL_RISE_MIN)) * (1 + 0.5 * intensity)
  l.age = 0
  l.life = labelLife(streak)
  l.text = `+${streak}`
  l.scale = scale
  l.mix = streakMix(streak)
  l.intensity = intensity
  l.shake = !reduced && streak >= SHAKE_FROM ? 1 + intensity : 0
  l.jx = 0
  l.jy = 0
  l.split = (1 + 2 * intensity) / scale
  l.liftoff = liftoff
  state.aliveLabels++
  return spawned
}

/**
 * Despegue: arma el aviso (un unico rotulo; mientras vive la entrada esta bloqueada, ver isLiftoffLocked) y, sin movimiento reducido, lanza 40 a 60
 * chispas veloces hacia ARRIBA desde la base del contenedor (gravedad invertida, estelas largas, rosa y cian).
 * `w` y `h` son las dimensiones logicas del contenedor. Devuelve cuantas chispas entraron al pool.
 */
export function spawnLiftoff(state: SparkState, w: number, h: number, text: string, rng: () => number, reduced: boolean): number {
  const b = state.banner
  b.alive = true
  b.age = 0
  b.reduced = reduced
  b.life = reduced ? BANNER_REDUCED_MS : BANNER_LIFE_MS
  b.text = text
  b.x = w / 2
  b.y = h * 0.72
  const n = Math.max(1, text.length)
  b.fontScale = Math.min(BANNER_MAX_PX / BANNER_BASE_PX, (w * BANNER_WIDTH_RATIO) / (n * BANNER_STEP))
  fillGlitchFrame(b.frame, 1, BANNER_BOX_H, rng, true)
  b.glitchAcc = 0

  let spawned = 0
  if (!reduced) {
    const count = LIFTOFF_MIN + Math.floor(rng() * (LIFTOFF_MAX - LIFTOFF_MIN + 1))
    for (let i = 0; i < count; i++) {
      const p = freeParticle(state)
      if (!p) break
      p.alive = true
      p.x = rng() * w
      p.y = h
      p.vx = (rng() * 2 - 1) * 40
      p.vy = -(LIFTOFF_SPEED_MIN + rng() * (LIFTOFF_SPEED_MAX - LIFTOFF_SPEED_MIN))
      p.g = LIFTOFF_GRAVITY
      p.age = 0
      p.life = LIFTOFF_LIFE_MIN_MS + rng() * (LIFTOFF_LIFE_MAX_MS - LIFTOFF_LIFE_MIN_MS)
      p.len = LIFTOFF_LEN_MIN + rng() * (LIFTOFF_LEN_MAX - LIFTOFF_LEN_MIN)
      p.color = rng() < 0.5 ? 0 : 1
      p.liftoff = true
      state.aliveParticles++
      spawned++
    }
  }
  return spawned
}

/** Avanza `dtMs`: mueve las chispas, hace temblar los rotulos, envejece el aviso y libera lo que cumplio su vida. Devuelve lo que sigue vivo. */
export function stepSparks(state: SparkState, dtMs: number, rng: () => number = Math.random): number {
  const dt = dtMs / 1000
  for (const p of state.particles) {
    if (!p.alive) continue
    p.age += dtMs
    if (p.age >= p.life) {
      p.alive = false
      state.aliveParticles--
      continue
    }
    p.vy += p.g * dt
    p.x += p.vx * dt
    p.y += p.vy * dt
  }
  for (const l of state.labels) {
    if (!l.alive) continue
    l.age += dtMs
    if (l.age >= l.life) {
      l.alive = false
      state.aliveLabels--
      continue
    }
    if (l.shake > 0) {
      l.jx = (rng() * 2 - 1) * l.shake
      l.jy = (rng() * 2 - 1) * l.shake
    }
  }
  const b = state.banner
  if (b.alive) {
    b.age += dtMs
    if (b.age >= b.life) b.alive = false
    else if (!b.reduced) {
      // Fotosensibilidad: el glitch cambia a lo sumo cada GLITCH_FRAME_MS, sin importar la frecuencia de la pantalla.
      b.glitchAcc += dtMs
      if (b.glitchAcc >= GLITCH_FRAME_MS) {
        b.glitchAcc = 0
        fillGlitchFrame(b.frame, b.age / GLITCH_DURATION_MS, BANNER_BOX_H, rng, false)
      }
    }
  }
  return state.aliveParticles + state.aliveLabels + (b.alive ? 1 : 0)
}

/** Paso maximo de fisica por pasada (ms) y tope de pasadas por fotograma: cubre ~300 ms de retraso real sin saltos. */
export const MAX_STEP_MS = 50
export const MAX_STEPS_PER_FRAME = 6

/**
 * Reparte el tiempo real de un fotograma en pasos de fisica de a lo sumo `maxStepMs`, con tope de `maxSteps` pasos (un tiron
 * mas largo se recorta: tras una pausa no hay saltos). Asi en un dispositivo lento la animacion y el bloqueo del despegue
 * siguen el reloj real en vez de estirarse. `stepMs * steps` es el tiempo avanzado.
 */
export function frameSteps(dtMs: number, maxStepMs: number = MAX_STEP_MS, maxSteps: number = MAX_STEPS_PER_FRAME): { steps: number; stepMs: number } {
  if (!(dtMs > 0)) return { steps: 0, stepMs: 0 }
  const total = Math.min(dtMs, maxStepMs * maxSteps)
  const steps = Math.max(1, Math.ceil(total / maxStepMs))
  return { steps, stepMs: total / steps }
}

/** Apaga todo (pestana oculta o desmontaje). */
export function clearSparks(state: SparkState): void {
  for (const p of state.particles) p.alive = false
  for (const l of state.labels) l.alive = false
  state.banner.alive = false
  state.aliveParticles = 0
  state.aliveLabels = 0
}

/** Opacidad de una chispa: lineal de 1 a 0 a lo largo de su vida. */
export function sparkAlpha(p: Particle): number {
  return Math.max(0, 1 - p.age / p.life)
}

/** Opacidad del rotulo: pleno el primer tercio y luego se desvanece. */
export function labelAlpha(l: SparkLabel): number {
  const t = Math.min(1, l.age / l.life)
  return t < 0.35 ? 1 : Math.max(0, 1 - (t - 0.35) / 0.65)
}

/** Posicion vertical del rotulo: sube con salida suave (ease-out) hasta `rise` px. */
export function labelY(l: SparkLabel): number {
  const t = Math.min(1, l.age / l.life)
  return l.y0 - l.rise * (1 - (1 - t) * (1 - t))
}

/** Opacidad del aviso: entrada rapida, pleno, salida de BANNER_EXIT_MS. Con movimiento reducido: fundido de 150 ms y salida del ultimo 40%. */
export function bannerAlpha(b: Banner): number {
  if (!b.alive) return 0
  if (b.reduced) {
    const fadeOut = b.life * 0.4
    if (b.age < 150) return b.age / 150
    return b.age > b.life - fadeOut ? Math.max(0, (b.life - b.age) / fadeOut) : 1
  }
  if (b.age < 80) return b.age / 80
  return b.age > b.life - BANNER_EXIT_MS ? Math.max(0, (b.life - b.age) / BANNER_EXIT_MS) : 1
}

/** Escala del aviso por el punch de entrada: de 1.6x a 1x en BANNER_ENTER_MS (ease-out). Sin movimiento siempre 1. */
export function bannerScale(b: Banner): number {
  if (b.reduced || b.age >= BANNER_ENTER_MS) return 1
  const t = b.age / BANNER_ENTER_MS
  return BANNER_PUNCH_FROM - (BANNER_PUNCH_FROM - 1) * (1 - (1 - t) * (1 - t))
}

/** Brillo del aviso: 1, con dos bajones breves programados (no aleatorios). Sin movimiento siempre 1. */
export function bannerFlicker(b: Banner): number {
  if (b.reduced) return 1
  for (const [from, to] of BANNER_DIP_MS) if (b.age >= from && b.age < to) return BANNER_DIP_LEVEL
  return 1
}
