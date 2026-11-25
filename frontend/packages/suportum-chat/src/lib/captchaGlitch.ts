// Calculo puro del glitch del captcha: bandas horizontales con desplazamiento X aleatorio decreciente, separacion
// de canales rojo/cian y parpadeo, que convergen al dibujo limpio. Sin DOM. Todo se escribe en un frame reutilizable
// (cero asignaciones por cuadro) y el azar sale de un generador con semilla, asi las pruebas son deterministas.

export const GLITCH_DURATION_MS = 320
/** Un cuadro cada ~33 ms (30 fps): mas fluido no se nota en un glitch y cuesta el doble. */
export const GLITCH_FRAME_MS = 33
export const MAX_BANDS = 6
const MAX_SHIFT = 18
const MAX_SPLIT = 3.5
const MIN_BAND_H = 4
const MAX_BAND_H = 16

export interface GlitchBand {
  /** Coordenadas logicas (del desafio, no de pixeles). */
  y: number
  h: number
  dx: number
}

export interface GlitchFrame {
  bands: GlitchBand[]
  bandCount: number
  /** Desplazamiento logico de los canales rojo (+) y cian (-). */
  split: number
  alpha: number
}

export function createGlitchFrame(): GlitchFrame {
  const bands: GlitchBand[] = []
  for (let i = 0; i < MAX_BANDS; i++) bands.push({ y: 0, h: 0, dx: 0 })
  return { bands, bandCount: 0, split: 0, alpha: 1 }
}

/** mulberry32: generador con semilla, devuelve numeros en [0, 1). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Intensidad 1 -> 0 con curva cuadratica: fuerte al inicio, se apaga rapido. */
export function glitchIntensity(progress: number): number {
  if (!(progress < 1)) return 0
  const p = progress > 0 ? progress : 0
  return (1 - p) * (1 - p)
}

/** Duracion de la animacion: 0 con movimiento reducido (cambio instantaneo, un solo cuadro limpio). */
export function glitchDuration(reduced: boolean): number {
  return reduced ? 0 : GLITCH_DURATION_MS
}

/**
 * Rellena `frame` para el avance `progress` (0 a 1) de un desafio de `height` de alto logico.
 * Con progress >= 1 o movimiento reducido queda el cuadro limpio: sin bandas, sin separacion, opacidad 1.
 */
export function fillGlitchFrame(
  frame: GlitchFrame,
  progress: number,
  height: number,
  rng: () => number,
  reduced = false,
): GlitchFrame {
  const k = reduced ? 0 : glitchIntensity(progress)
  if (k === 0) {
    frame.bandCount = 0
    frame.split = 0
    frame.alpha = 1
    return frame
  }
  const count = Math.min(MAX_BANDS, Math.floor(MAX_BANDS * k + 0.5))
  const maxDx = MAX_SHIFT * k
  for (let i = 0; i < count; i++) {
    const band = frame.bands[i]
    const h = Math.min(height, MIN_BAND_H + rng() * (MAX_BAND_H - MIN_BAND_H))
    band.h = h
    band.y = rng() * Math.max(0, height - h)
    band.dx = (rng() * 2 - 1) * maxDx
  }
  frame.bandCount = count
  frame.split = MAX_SPLIT * k
  frame.alpha = rng() < 0.3 * k ? 0.4 + rng() * 0.3 : 1
  return frame
}
