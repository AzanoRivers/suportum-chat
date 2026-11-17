import { useCallback, useEffect, useRef, useState } from 'react'

/** Clase de la receta `shake` (ver `styles/atoms/glitch.css`). */
export const GLITCH_SHAKE_CLASS = 'suportum-glitch-shake'

interface UseGlitchResult {
  /** true mientras dura el efecto. */
  glitching: boolean
  /** Dispara el efecto. Si ya estaba corriendo, lo reinicia desde el principio. */
  trigger: () => void
  /** Lista para poner en `className`: la clase `shake` mientras dura el efecto, vacia el resto. */
  shakeClass: string
}

/**
 * Dispara el glitch a pedido sobre un elemento que ya esta visible (un campo, un icono, un texto).
 *
 *   const { trigger, shakeClass } = useGlitch()
 *   <button onClick={trigger}><Eye className={shakeClass} /></button>
 *
 * El estado se apaga solo con un temporizador (no depende de `animationend`, asi tambien se limpia
 * con `prefers-reduced-motion`, donde la animacion no corre). Si se dispara de nuevo a mitad del
 * efecto, la clase se quita un cuadro y se vuelve a poner para que la animacion reinicie.
 */
export function useGlitch(durationMs = 450): UseGlitchResult {
  const [glitching, setGlitching] = useState(false)
  const frameRef = useRef<number | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancelPending = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = null
    }
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const trigger = useCallback(() => {
    cancelPending()
    setGlitching(false)
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      setGlitching(true)
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        setGlitching(false)
      }, durationMs)
    })
  }, [cancelPending, durationMs])

  useEffect(() => cancelPending, [cancelPending])

  return { glitching, trigger, shakeClass: glitching ? GLITCH_SHAKE_CLASS : '' }
}
