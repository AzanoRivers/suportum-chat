import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { registerClick, STREAK_GAP_MS, type StreakState } from '../lib/clickStreak'
import { useI18n } from '../i18n'
import { eventPath } from '../lib/domScope'
import { isInSparkRegion, isSparkZone } from '../lib/sparkZone'
import { clearSparks, createSparkState, hasLive, isLiftoffLocked, spawnBurst, spawnLiftoff, stepSparks, type SparkState } from '../lib/sparks'
import { drawSparks, type SparkColors } from '../lib/sparksDraw'

const MAX_DPR = 2
/** Tope de avance por fotograma: tras una pausa larga no hay saltos de fisica. */
const MAX_DT_MS = 50

const FALLBACK_COLORS: SparkColors = { a: '#FF5A7A', b: '#4FC3FF', c: '#ffffff', hot: '#FFF1D0' }

interface Engine {
  state: SparkState
  streak: StreakState | null
  raf: number
  last: number
  w: number
  h: number
  dpr: number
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

/**
 * Chispas y contador de racha al pulsar el fondo del launcher. Devuelve el manejador `onPointerDown` para el contenedor
 * (un solo listener, cubre raton y toque, multitoque incluido). Sin preventDefault ni stopPropagation. Un unico
 * requestAnimationFrame que arranca con el primer clic y se detiene cuando no queda nada vivo; se cancela al desmontar.
 */
export function useSparkBurst({ containerRef, canvasRef, onStreak, onLiftoff }: SparkBurstOptions) {
  const { t } = useI18n()
  const liftoffTextRef = useRef('')
  liftoffTextRef.current = t('home.liftoff')
  const engineRef = useRef<Engine | null>(null)
  const onStreakRef = useRef(onStreak)
  onStreakRef.current = onStreak
  const onLiftoffRef = useRef(onLiftoff)
  onLiftoffRef.current = onLiftoff

  const getEngine = (): Engine => {
    if (!engineRef.current) {
      engineRef.current = { state: createSparkState(), streak: null, raf: 0, last: 0, w: 0, h: 0, dpr: 1 }
    }
    return engineRef.current
  }

  // Sincroniza el tamano del canvas con el contenedor. Asignar width/height limpia el canvas.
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
    return () => {
      observer?.disconnect()
      const eng = engineRef.current
      if (eng) {
        if (eng.raf) cancelAnimationFrame(eng.raf)
        eng.raf = 0
        clearSparks(eng.state)
        // Sin chispas pintadas al desmontar (identidad, todo el buffer).
        const canvas = canvasRef.current
        const ctx = canvas ? canvas.getContext('2d') : null
        if (canvas && ctx) {
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.clearRect(0, 0, canvas.width, canvas.height)
        }
      }
    }
  }, [containerRef, syncSize])

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>): void => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return
    // Bloqueo del despegue: mientras quede algo de el, el clic no hace nada (ni racha, ni chispas, ni onStreak).
    if (engineRef.current && isLiftoffLocked(engineRef.current.state)) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (!isSparkZone(eventPath(e.nativeEvent), container)) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const eng = getEngine()
    if (eng.w === 0 || eng.h === 0) syncSize()
    if (document.visibilityState === 'hidden') return

    const rect = container.getBoundingClientRect()
    const kx = rect.width > 0 ? container.clientWidth / rect.width : 1
    const ky = rect.height > 0 ? container.clientHeight / rect.height : 1
    const x = (e.clientX - rect.left) * kx
    const y = (e.clientY - rect.top) * ky
    // Mitad inferior solamente. Un clic fuera de la region (o sobre un control, arriba) no toca la racha: ni suma ni rompe.
    if (!isInSparkRegion(y, container.clientHeight)) return

    const reduced = prefersReducedMotion()
    const click = registerClick(eng.streak, performance.now(), STREAK_GAP_MS)
    eng.streak = click.state
    spawnBurst(eng.state, x, y, click.count, Math.random, reduced, click.liftoff)
    onStreakRef.current?.(click.count)
    if (click.liftoff) {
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
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        return
      }
      const dt = Math.min(MAX_DT_MS, Math.max(0, now - eng.last))
      eng.last = now
      stepSparks(eng.state, dt)
      drawSparks(ctx, eng.state, eng.w, eng.h, eng.dpr, colors, canvas.width, canvas.height)
      if (hasLive(eng.state)) eng.raf = requestAnimationFrame(tick)
    }
    eng.raf = requestAnimationFrame(tick)
  }, [containerRef, canvasRef, syncSize])

  return onPointerDown
}
