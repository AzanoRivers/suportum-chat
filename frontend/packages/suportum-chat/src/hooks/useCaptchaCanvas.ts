import { useEffect, useRef, useState } from 'react'
import { bufferScale, bufferSize, drawChallenge, drawScanlines, type CaptchaColors } from '../lib/captchaDraw'
import {
  GLITCH_FRAME_MS,
  createGlitchFrame,
  createRng,
  fillGlitchFrame,
  glitchDuration,
  type GlitchFrame,
} from '../lib/captchaGlitch'
import type { CaptchaChallenge } from '../lib/captchaMachine'

const FALLBACK_ACCENT = '#4FC3FF'
// Respaldo de --glitch-red y --glitch-cyan (styles/themes/*.css); el valor del tema manda.
const FALLBACK_GLITCH_RED = '#ff2d55'
const FALLBACK_GLITCH_CYAN = '#00e5ff'
const CHANNEL_ALPHA = 0.7

// Buffers fuera de pantalla: el dibujo limpio y sus copias teñidas se pintan UNA vez por desafio. El glitch solo
// compone esos buffers con drawImage, nunca vuelve a trazar polilineas.
interface Buffers {
  base: HTMLCanvasElement
  red: HTMLCanvasElement | null
  cyan: HTMLCanvasElement | null
  w: number
  h: number
  scale: number
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

function tinted(base: HTMLCanvasElement, color: string): HTMLCanvasElement | null {
  const c = makeCanvas(base.width, base.height)
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(base, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, c.width, c.height)
  return c
}

/** Lee los tokens del tema una sola vez por render del desafio (no por cuadro). */
function readColors(el: Element): CaptchaColors {
  const cs = getComputedStyle(el)
  const accent = cs.getPropertyValue('--color-accent').trim() || FALLBACK_ACCENT
  return { stroke: accent, noise: accent, scanline: accent }
}

/** Colores de los canales del glitch: los tokens del tema, con el valor de Crew Dragon como respaldo. */
function readGlitchColors(el: Element): { red: string; cyan: string } {
  const cs = getComputedStyle(el)
  return {
    red: cs.getPropertyValue('--glitch-red').trim() || FALLBACK_GLITCH_RED,
    cyan: cs.getPropertyValue('--glitch-cyan').trim() || FALLBACK_GLITCH_CYAN,
  }
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function blit(ctx: CanvasRenderingContext2D, bufs: Buffers): void {
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.clearRect(0, 0, bufs.w, bufs.h)
  ctx.drawImage(bufs.base, 0, 0)
}

function drawGlitchFrame(ctx: CanvasRenderingContext2D, bufs: Buffers, f: GlitchFrame): void {
  const { base, red, cyan, w, h, scale } = bufs
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.clearRect(0, 0, w, h)
  ctx.globalAlpha = f.alpha
  ctx.drawImage(base, 0, 0)
  const split = f.split * scale
  if (split > 0 && red && cyan) {
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = f.alpha * CHANNEL_ALPHA
    ctx.drawImage(red, split, 0)
    ctx.drawImage(cyan, -split, 0)
  }
  for (let i = 0; i < f.bandCount; i++) {
    const b = f.bands[i]
    const sy = b.y * scale
    const sh = Math.min(b.h * scale, h - sy)
    if (sh <= 0) continue
    const dx = b.dx * scale
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.clearRect(0, sy, w, sh)
    ctx.drawImage(base, 0, sy, w, sh, dx, sy, w, sh)
    if (red && cyan) {
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = CHANNEL_ALPHA
      ctx.drawImage(red, 0, sy, w, sh, dx + split * 1.5, sy, w, sh)
      ctx.drawImage(cyan, 0, sy, w, sh, dx - split * 1.5, sy, w, sh)
    }
  }
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
}

/**
 * Pinta el desafio en un <canvas> y anima el glitch de aparicion. Un unico bucle requestAnimationFrame que se
 * detiene solo al terminar (cero trabajo en reposo), se cancela al desmontar o al llegar otro desafio y se corta
 * si la pestana se oculta. Con movimiento reducido el cambio es instantaneo. Ante un cambio de tema se repinta el
 * dibujo limpio (sin glitch) con los colores nuevos.
 */
export function useCaptchaCanvas(challenge: CaptchaChallenge | null) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<GlitchFrame>(createGlitchFrame())
  const lastChallengeRef = useRef<CaptchaChallenge | null>(null)
  const [themeTick, setThemeTick] = useState(0)

  // Cambio de tema: la clase `theme-*` vive en un ancestro del widget.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof MutationObserver === 'undefined') return
    const host = canvas.closest('[class*="theme-"]')
    if (!host) return
    let last = getComputedStyle(canvas).getPropertyValue('--color-accent').trim()
    const observer = new MutationObserver(() => {
      const now = getComputedStyle(canvas).getPropertyValue('--color-accent').trim()
      if (now !== last) {
        last = now
        setThemeTick((n) => n + 1)
      }
    })
    observer.observe(host, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    if (!challenge) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      lastChallengeRef.current = null
      return
    }

    const isNew = lastChallengeRef.current !== challenge
    lastChallengeRef.current = challenge

    const scale = bufferScale(window.devicePixelRatio)
    const { w, h } = bufferSize(challenge.width, challenge.height, scale)
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h

    const colors = readColors(canvas)
    const base = makeCanvas(w, h)
    const bctx = base.getContext('2d')
    if (!bctx) return
    drawChallenge(bctx, challenge, scale, colors)
    drawScanlines(bctx, challenge.width, challenge.height, scale, colors.scanline)
    const bufs: Buffers = { base, red: null, cyan: null, w, h, scale }

    const reduced = prefersReducedMotion()
    const hidden = document.visibilityState === 'hidden'
    if (!isNew || glitchDuration(reduced) === 0 || hidden) {
      blit(ctx, bufs)
      return
    }

    const glitch = readGlitchColors(canvas)
    bufs.red = tinted(base, glitch.red)
    bufs.cyan = tinted(base, glitch.cyan)

    const frame = frameRef.current
    const rng = createRng((Math.random() * 4294967296) >>> 0)
    const duration = glitchDuration(false)
    const start = performance.now()
    let lastDraw = -Infinity
    let raf = 0

    const tick = (now: number) => {
      raf = 0
      const progress = (now - start) / duration
      if (progress >= 1 || document.visibilityState === 'hidden') {
        blit(ctx, bufs)
        return
      }
      if (now - lastDraw >= GLITCH_FRAME_MS) {
        lastDraw = now
        fillGlitchFrame(frame, progress, challenge.height, rng)
        drawGlitchFrame(ctx, bufs, frame)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      // Interrumpido a mitad: el proximo render del mismo desafio (StrictMode, cambio de tema) vuelve a animar.
      if (raf) {
        cancelAnimationFrame(raf)
        lastChallengeRef.current = null
      }
    }
  }, [challenge, themeTick])

  return canvasRef
}
