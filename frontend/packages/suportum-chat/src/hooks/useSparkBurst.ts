import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { StreakState } from '../lib/clickStreak'
import { useI18n } from '../i18n'
import { eventPath } from '../lib/domScope'
import { handleSparkClick, isTap } from '../lib/sparkClick'
import { isSparkZone } from '../lib/sparkZone'
import { clearSparks, createSparkState, frameSteps, hasLive, isLiftoffLocked, spawnBurst, spawnLiftoff, stepSparks, type SparkState } from '../lib/sparks'
import { drawSparks, type SparkColors } from '../lib/sparksDraw'

const MAX_DPR = 2

const FALLBACK_COLORS: SparkColors = { a: '#FF5A7A', b: '#4FC3FF', c: '#ffffff', hot: '#FFF1D0' }

interface Engine {
  state: SparkState
  streak: StreakState | null
  raf: number
  last: number
  w: number
  h: number
  dpr: number
  /** El buffer del canvas ya se asigno (perezoso: solo tras el primer clic valido). Sin asignar ocupa 1x1. */
  allocated: boolean
}

/** Toque en curso: se decide al soltar (un scroll o pinch lo cancela o lo mueve mas que el margen). */
interface PendingTouch {
  x: number
  y: number
  valid: boolean
}

interface SparkBurstOptions {
  containerRef: RefObject<HTMLElement | null>
  canvasRef: RefObject<HTMLCanvasElement | null>
  /**
   * Punto de enganche para el easter egg futuro: se invoca en cada clic valido (zona sensible) con el largo de la
   * racha actual (1, 2, 3...). Hoy nadie lo pasa.
   */
  onStreak?: (count: number) => void
  /**
   * Punto de enganche del easter egg futuro: se invoca UNA vez por despegue (el clic que llega a STREAK_LIFTOFF, +10).
   * Justo despues la racha vuelve a cero: el siguiente clic, aun dentro de la ventana, es +1. Hoy nadie lo pasa.
   */
  onLiftoff?: () => void
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Lee los colores del tema solo al disparar (no por cuadro). */
function readColors(el: Element): SparkColors {
  const cs = getComputedStyle(el)
  return {
    a: cs.getPropertyValue('--spark-a').trim() || FALLBACK_COLORS.a,
    b: cs.getPropertyValue('--spark-b').trim() || cs.getPropertyValue('--color-accent').trim() || FALLBACK_COLORS.b,
    c: cs.getPropertyValue('--spark-c').trim() || FALLBACK_COLORS.c,
    hot: cs.getPropertyValue('--spark-hot').trim() || FALLBACK_COLORS.hot,
  }
}

/** Libera el buffer del canvas (1x1): sin chispas el launcher no retiene memoria de lienzo. */
function releaseBuffer(canvas: HTMLCanvasElement | null, eng: Engine | null): void {
  if (eng) eng.allocated = false
  if (!canvas) return
  canvas.width = 1
  canvas.height = 1
}

/**
 * Chispas y contador de racha al pulsar el fondo del launcher. Devuelve los manejadores de puntero para el contenedor
 * (un solo juego de listeners). Raton y lapiz cuentan al pulsar. Un toque cuenta al soltar, solo si no se movio mas que el
 * margen y no se cancelo: un scroll o un pinch no es un clic. Sin preventDefault ni stopPropagation. La decision (bloqueo,
 * zona, region, racha) vive en lib/sparkClick. Un unico requestAnimationFrame que arranca con el primer clic y se detiene
 * cuando no queda nada vivo; se cancela al desmontar. El buffer del canvas se asigna en el primer clic valido y se libera al
 * ocultarse el launcher o desmontar.
 */
export function useSparkBurst({ containerRef, canvasRef, onStreak, onLiftoff }: SparkBurstOptions) {
  const { t } = useI18n()
  const liftoffTextRef = useRef('')
  liftoffTextRef.current = t('home.liftoff')
  const engineRef = useRef<Engine | null>(null)
  const touchesRef = useRef<Map<number, PendingTouch>>(new Map())
  const onStreakRef = useRef(onStreak)
  onStreakRef.current = onStreak
  const onLiftoffRef = useRef(onLiftoff)
  onLiftoffRef.current = onLiftoff

  const getEngine = (): Engine => {
    if (!engineRef.current) {
      engineRef.current = { state: createSparkState(), streak: null, raf: 0, last: 0, w: 0, h: 0, dpr: 1, allocated: false }
    }
    return engineRef.current
  }

  // Sincroniza el tamano logico con el contenedor y, si el buffer ya existe, tambien el del canvas (asignar width/height
  // limpia el canvas). Un contenedor sin tamano (launcher oculto) libera el buffer.
  const syncSize = useCallback((): void => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return
    const eng = getEngine()
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1)
    const w = container.clientWidth
    const h = container.clientHeight
    eng.w = w
    eng.h = h
    eng.dpr = dpr
    if (w === 0 || h === 0) {
      if (eng.allocated) releaseBuffer(canvas, eng)
      return
    }
    if (!eng.allocated) return
    canvas.width = Math.max(1, Math.round(w * dpr))
    canvas.height = Math.max(1, Math.round(h * dpr))
  }, [containerRef, canvasRef])

  useEffect(() => {
    const container = containerRef.current
    let observer: ResizeObserver | null = null
    if (container && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => syncSize())
      observer.observe(container)
    }
    const touches = touchesRef.current
    return () => {
      observer?.disconnect()
      touches.clear()
      const eng = engineRef.current
      if (eng) {
        if (eng.raf) cancelAnimationFrame(eng.raf)
        eng.raf = 0
        clearSparks(eng.state)
        // Sin chispas pintadas ni buffer retenido al desmontar.
        releaseBuffer(canvasRef.current, eng)
      }
    }
  }, [containerRef, canvasRef, syncSize])

  // Ejecuta un clic ya reconocido (pointerdown de raton/lapiz o pointerup de un toque valido).
  const fire = useCallback((e: ReactPointerEvent<HTMLElement>): void => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return
    const eng = getEngine()
    if (document.visibilityState === 'hidden') return

    const rect = container.getBoundingClientRect()
    const kx = rect.width > 0 ? container.clientWidth / rect.width : 1
    const ky = rect.height > 0 ? container.clientHeight / rect.height : 1
    const x = (e.clientX - rect.left) * kx
    const y = (e.clientY - rect.top) * ky

    const action = handleSparkClick({
      locked: isLiftoffLocked(eng.state),
      secondaryButton: e.pointerType === 'mouse' && e.button !== 0,
      inZone: () => isSparkZone(eventPath(e.nativeEvent), container),
      y,
      height: container.clientHeight,
      now: performance.now(),
      streak: eng.streak,
    })
    if (action.kind === 'ignore') return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // Primer clic valido: recien ahora se asigna el buffer del canvas.
    if (!eng.allocated) {
      eng.allocated = true
      syncSize()
      // Contenedor sin tamano: syncSize libero el buffer, no hay donde pintar.
      if (!eng.allocated) return
    }

    const reduced = prefersReducedMotion()
    eng.streak = action.streak
    spawnBurst(eng.state, x, y, action.count, Math.random, reduced, action.liftoff)
    onStreakRef.current?.(action.count)
    if (action.liftoff) {
      spawnLiftoff(eng.state, eng.w, eng.h, liftoffTextRef.current, Math.random, reduced)
      onLiftoffRef.current?.()
    }

    if (eng.raf) return
    const colors = readColors(canvas)
    eng.last = performance.now()
    const tick = (now: number): void => {
      eng.raf = 0
      if (document.visibilityState === 'hidden') {
        clearSparks(eng.state)
        releaseBuffer(canvas, eng)
        return
      }
      // Tiempo real repartido en pasos de a lo sumo MAX_STEP_MS (con tope): en un equipo lento la animacion y el bloqueo
      // siguen el reloj en vez de estirarse.
      const { steps, stepMs } = frameSteps(now - eng.last)
      eng.last = now
      for (let i = 0; i < steps; i++) stepSparks(eng.state, stepMs)
      if (eng.allocated) drawSparks(ctx, eng.state, eng.w, eng.h, eng.dpr, colors, canvas.width, canvas.height)
      if (hasLive(eng.state)) eng.raf = requestAnimationFrame(tick)
    }
    eng.raf = requestAnimationFrame(tick)
  }, [containerRef, canvasRef, syncSize])

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>): void => {
    if (e.pointerType !== 'touch') {
      fire(e)
      return
    }
    // Toque: se anota y se decide al soltar. Un segundo dedo (pinch) invalida los toques en curso.
    const touches = touchesRef.current
    const alone = touches.size === 0
    if (!alone) for (const pending of touches.values()) pending.valid = false
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, valid: alone })
  }, [fire])

  const onPointerUp = useCallback((e: ReactPointerEvent<HTMLElement>): void => {
    if (e.pointerType !== 'touch') return
    const pending = touchesRef.current.get(e.pointerId)
    touchesRef.current.delete(e.pointerId)
    if (!pending || !pending.valid) return
    if (!isTap(e.clientX - pending.x, e.clientY - pending.y)) return
    fire(e)
  }, [fire])

  const onPointerCancel = useCallback((e: ReactPointerEvent<HTMLElement>): void => {
    touchesRef.current.delete(e.pointerId)
  }, [])

  return { onPointerDown, onPointerUp, onPointerCancel }
}
