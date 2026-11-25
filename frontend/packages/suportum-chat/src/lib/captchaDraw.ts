// Dibujo del desafio en un contexto 2D. No toca el DOM: recibe cualquier objeto con la forma de DrawContext, asi se
// prueba con un contexto falso. Las coordenadas del servidor son logicas (220x80); `scale` las lleva a pixeles.
import type { CaptchaChallenge, CaptchaPoint } from './captchaMachine.ts'

export const STROKE_WIDTH = 2.2
export const NOISE_ALPHA = 0.35
export const SCANLINE_ALPHA = 0.07
const SCANLINE_STEP = 3
const MIN_SCALE = 1
const MAX_SCALE = 3

export interface DrawContext {
  lineCap: CanvasLineCap
  lineJoin: CanvasLineJoin
  lineWidth: number
  strokeStyle: string | CanvasGradient | CanvasPattern
  fillStyle: string | CanvasGradient | CanvasPattern
  globalAlpha: number
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  stroke(): void
  fillRect(x: number, y: number, w: number, h: number): void
  clearRect(x: number, y: number, w: number, h: number): void
}

export interface CaptchaColors {
  stroke: string
  noise: string
  scanline: string
}

/** Escala de pixeles del buffer: devicePixelRatio acotado a 1..3 (valores raros o ausentes dan 1). */
export function bufferScale(dpr: number): number {
  if (typeof dpr !== 'number' || !Number.isFinite(dpr)) return MIN_SCALE
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, dpr))
}

export function bufferSize(width: number, height: number, scale: number): { w: number; h: number } {
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) }
}

/** Mantiene el trazo dentro del lienzo (0..max), tambien con valores no finitos. */
export function clampCoord(v: number, max: number): number {
  if (!Number.isFinite(v)) return 0
  return v < 0 ? 0 : v > max ? max : v
}

function strokePolylines(
  ctx: DrawContext,
  lines: readonly (readonly CaptchaPoint[])[],
  scale: number,
  width: number,
  height: number,
): number {
  let segments = 0
  ctx.beginPath()
  for (const line of lines) {
    if (line.length === 0) continue
    ctx.moveTo(clampCoord(line[0][0], width) * scale, clampCoord(line[0][1], height) * scale)
    for (let i = 1; i < line.length; i++) {
      ctx.lineTo(clampCoord(line[i][0], width) * scale, clampCoord(line[i][1], height) * scale)
      segments++
    }
  }
  ctx.stroke()
  return segments
}

/** Pinta las lineas senuelo (tenues) y los trazos de los glifos. Devuelve cuantos segmentos dibujo. */
export function drawChallenge(
  ctx: DrawContext,
  challenge: CaptchaChallenge,
  scale: number,
  colors: CaptchaColors,
): number {
  const { width, height } = challenge
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = STROKE_WIDTH * scale

  ctx.globalAlpha = NOISE_ALPHA
  ctx.strokeStyle = colors.noise
  let segments = strokePolylines(ctx, challenge.noise, scale, width, height)

  ctx.globalAlpha = 1
  ctx.strokeStyle = colors.stroke
  segments += strokePolylines(ctx, challenge.strokes, scale, width, height)
  return segments
}

/** Scanlines finas, se pintan una sola vez en el buffer. Devuelve cuantas lineas dibujo. */
export function drawScanlines(ctx: DrawContext, width: number, height: number, scale: number, color: string): number {
  ctx.globalAlpha = SCANLINE_ALPHA
  ctx.fillStyle = color
  let lines = 0
  for (let y = 0; y < height; y += SCANLINE_STEP) {
    ctx.fillRect(0, y * scale, width * scale, scale)
    lines++
  }
  ctx.globalAlpha = 1
  return lines
}
