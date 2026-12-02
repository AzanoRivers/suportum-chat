// Dibujo de las chispas en un contexto 2D. Sin DOM real: recibe el `ctx` (en los tests, uno falso). Sin asignaciones por
// fotograma salvo la paleta de 3 colores. Dos pasadas aditivas ('lighter'): una ancha y tenue, una fina y brillante.
// Sin shadowBlur (caro en movil).

import {
  BANNER_BOX_H, BANNER_STEP, bannerAlpha, bannerFlicker, bannerScale, labelAlpha, labelY, sparkAlpha,
  type SparkState,
} from './sparks.ts'

/** Solo palabra clave generica de familia (la auditoria prohibe nombres de fuente). */
export const LABEL_FONT = 'bold 16px monospace'
/** Fuente base del aviso de despegue (el tamano final sale de la escala del contexto). */
export const BANNER_FONT = 'bold 40px monospace'
export const WIDE_LINE_WIDTH = 4
export const FINE_LINE_WIDTH = 1.4
export const WIDE_ALPHA = 0.22

export interface SparkColors {
  a: string
  b: string
  c: string
  /** Blanco calido de los +9 y +10 y del aviso. */
  hot: string
}

export type SparkCtx = Pick<
  CanvasRenderingContext2D,
  'setTransform' | 'clearRect' | 'beginPath' | 'moveTo' | 'lineTo' | 'stroke' | 'fillText' | 'strokeText' | 'save' | 'restore' | 'translate' | 'scale' | 'rect' | 'clip' | 'fillRect'
> & {
  globalAlpha: number
  globalCompositeOperation: GlobalCompositeOperation
  strokeStyle: string | CanvasGradient | CanvasPattern
  fillStyle: string | CanvasGradient | CanvasPattern
  lineWidth: number
  lineCap: CanvasLineCap
  font: string
  textAlign: CanvasTextAlign
  textBaseline: CanvasTextBaseline
}

function colorOf(colors: SparkColors, index: number): string {
  return index === 1 ? colors.b : index === 2 ? colors.c : colors.a
}

function strokePass(ctx: SparkCtx, state: SparkState, colors: SparkColors, width: number, alphaK: number): void {
  ctx.lineWidth = width
  for (const p of state.particles) {
    if (!p.alive) continue
    const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy)
    const dx = sp > 0.001 ? p.vx / sp : 0
    const dy = sp > 0.001 ? p.vy / sp : 1
    ctx.globalAlpha = sparkAlpha(p) * alphaK
    ctx.strokeStyle = colorOf(colors, p.color)
    ctx.beginPath()
    ctx.moveTo(p.x, p.y)
    ctx.lineTo(p.x - dx * p.len, p.y - dy * p.len)
    ctx.stroke()
  }
}

/** Escribe `text` caracter por caracter (sin depender de ctx.letterSpacing), centrado en `dx`. */
function fillSpaced(ctx: SparkCtx, text: string, dx: number): void {
  const x0 = dx - ((text.length - 1) * BANNER_STEP) / 2
  for (let i = 0; i < text.length; i++) ctx.fillText(text.charAt(i), x0 + i * BANNER_STEP, 0)
}

/**
 * Aviso de despegue: tres capas de texto (rosa y cian separados con 'lighter', texto en blanco calido con franjas de
 * glitch desplazadas), lineas de escaneo finas y punch de entrada. Con movimiento reducido solo la capa de texto, con opacidad.
 */
function drawBanner(ctx: SparkCtx, state: SparkState, colors: SparkColors): void {
  const b = state.banner
  const a = bannerAlpha(b)
  if (a <= 0) return
  const fs = b.fontScale
  const sc = bannerScale(b) * fs
  const bright = a * bannerFlicker(b)
  ctx.save()
  ctx.translate(b.x, b.y)
  ctx.scale(sc, sc)
  ctx.font = BANNER_FONT
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (!b.reduced) {
    const split = Math.max(1.5, b.frame.split)
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = bright * 0.85
    ctx.fillStyle = colors.a
    fillSpaced(ctx, b.text, -split)
    ctx.fillStyle = colors.b
    fillSpaced(ctx, b.text, split)
  }
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = bright
  ctx.fillStyle = colors.hot
  fillSpaced(ctx, b.text, 0)
  if (!b.reduced) {
    const half = (b.text.length * BANNER_STEP) / 2 + 20
    // Franjas de glitch: el texto repetido dentro de bandas horizontales, desplazado en X (decrece hasta limpiarse).
    for (let i = 0; i < b.frame.bandCount; i++) {
      const band = b.frame.bands[i]
      ctx.save()
      ctx.beginPath()
      ctx.rect(-half - 40, band.y - BANNER_BOX_H / 2, 2 * half + 80, band.h)
      ctx.clip()
      fillSpaced(ctx, b.text, band.dx)
      ctx.restore()
    }
    // Lineas de escaneo finas sobre el texto.
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = bright * 0.18
    ctx.fillStyle = colors.b
    for (let y = -BANNER_BOX_H / 2; y < BANNER_BOX_H / 2; y += 6) ctx.fillRect(-half, y, 2 * half, 1)
  }
  ctx.restore()
}

/**
 * Pinta el estado completo. `w`/`h` en px logicos, `dpr` ya acotado. `bufW`/`bufH` son los px REALES del buffer del canvas.
 * Limpia SIEMPRE todo el buffer con transformacion identidad: con un `dpr` fraccionario (1.25, 1.5) `w * dpr` no es entero y
 * un clearRect escalado cubre la ultima columna o fila solo en parte; con el raster acelerado por GPU esa franja no se borra
 * del todo y las chispas aditivas quedaban pintadas en el borde inferior y derecho.
 */
export function drawSparks(
  ctx: SparkCtx, state: SparkState, w: number, h: number, dpr: number, colors: SparkColors,
  bufW: number = Math.ceil(w * dpr) + 1, bufH: number = Math.ceil(h * dpr) + 1,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.clearRect(0, 0, bufW, bufH)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  if (state.aliveParticles > 0) {
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    strokePass(ctx, state, colors, WIDE_LINE_WIDTH, WIDE_ALPHA)
    strokePass(ctx, state, colors, FINE_LINE_WIDTH, 1)
  }

  if (state.aliveLabels > 0) {
    ctx.font = LABEL_FONT
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const l of state.labels) {
      if (!l.alive) continue
      const alpha = labelAlpha(l)
      const k = l.intensity
      ctx.save()
      ctx.translate(l.x + l.jx, labelY(l) + l.jy)
      ctx.scale(l.scale, l.scale)
      // Capa 1, halo: trazo grueso y tenue (sin shadowBlur) que crece con la intensidad.
      if (k > 0.3) {
        ctx.globalCompositeOperation = 'lighter'
        ctx.strokeStyle = k >= 1 ? colors.hot : colors.b
        ctx.lineWidth = 3 + 6 * k
        ctx.globalAlpha = alpha * (0.12 + 0.4 * k)
        ctx.strokeText(l.text, 0, 0)
      }
      // Capa 2, corte RGB: copias rosa y cian en sentidos opuestos.
      if (l.split > 0) {
        ctx.globalCompositeOperation = 'lighter'
        ctx.globalAlpha = alpha * 0.8
        ctx.fillStyle = colors.a
        ctx.fillText(l.text, -l.split, 0)
        ctx.fillStyle = colors.b
        ctx.fillText(l.text, l.split, 0)
      }
      // Capa 3, texto: blanco calido en el maximo; antes, rosa que vira a cian (dos capas de opacidad complementaria).
      ctx.globalCompositeOperation = 'source-over'
      if (k >= 1) {
        ctx.fillStyle = colors.hot
        ctx.globalAlpha = alpha
        ctx.fillText(l.text, 0, 0)
      } else {
        if (alpha * (1 - l.mix) > 0) {
          ctx.fillStyle = colors.a
          ctx.globalAlpha = alpha * (1 - l.mix)
          ctx.fillText(l.text, 0, 0)
        }
        if (alpha * l.mix > 0) {
          ctx.fillStyle = colors.b
          ctx.globalAlpha = alpha * l.mix
          ctx.fillText(l.text, 0, 0)
        }
      }
      ctx.restore()
    }
  }

  if (state.banner.alive) drawBanner(ctx, state, colors)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
}
