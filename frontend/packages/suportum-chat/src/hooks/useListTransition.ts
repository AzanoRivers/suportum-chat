import { useEffect, useRef, useState } from 'react'
import {
  inPhaseTotalMs,
  outPhaseTotalMs,
  phaseOnTimeout,
  shouldAnimateChange,
  staggerStepMs,
  type TransitionPhase,
} from '../lib/listTransition'

interface ListTransition<T> {
  /** Lo que la grilla debe pintar: durante 'out' los items anteriores congelados, si no los actuales. */
  shown: T[]
  /** Clases de la grilla (styles/organisms/list-transition.css). */
  className: string
  /** Escalon entre tarjetas, como valor de la custom property --tx-step. */
  step: string
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

// Coreografia de la grilla cuando el usuario cambia filtros, orden, tamano o pagina (`token` sube solo en esas
// acciones, ver stores). Dos fases: las tarjetas actuales salen (out) y las nuevas entran escalonadas (in).
// Sin token nuevo (primer montaje, volver de un detalle, cambios en vivo, refresco silencioso) pinta los items
// tal cual, sin fases. Sin JS por frame: solo clases CSS y un temporizador, que se cancela al desmontar.
export function useListTransition<T>(items: T[], token: number, enabled: boolean): ListTransition<T> {
  const [seen, setSeen] = useState(token)
  const [phase, setPhase] = useState<TransitionPhase>('idle')
  const [frozen, setFrozen] = useState<T[] | null>(null)
  // Ultimos items confirmados en pantalla: lo que hay que congelar cuando empieza la salida.
  const lastItems = useRef(items)

  // Cambio de vista detectado en el propio render (patron "derivar estado de props"): evita pintar un frame con
  // la lista nueva antes de congelar la anterior. Si ya estaba saliendo se conserva lo congelado y el temporizador.
  if (token !== seen) {
    setSeen(token)
    if (shouldAnimateChange({ seen, token, enabled, reducedMotion: prefersReducedMotion() })) {
      if (phase !== 'out') {
        // Si no habia nada en pantalla no hay que esperar una salida: entra directo.
        const nothingToLeave = lastItems.current.length === 0
        setFrozen(nothingToLeave ? null : lastItems.current)
        setPhase(nothingToLeave ? 'in' : 'out')
      }
    } else if (phase !== 'idle') {
      setFrozen(null)
      setPhase('idle')
    }
  }

  useEffect(() => {
    if (phase !== 'out') lastItems.current = items
  })

  // Un unico temporizador por fase. Cambiar otro filtro mitad de 'out' no lo reinicia (el destino es siempre lo
  // ultimo); mitad de 'in' vuelve a 'out' y este efecto limpia el temporizador anterior.
  const count = items.length
  useEffect(() => {
    if (phase === 'idle') return
    const ms = phase === 'out' ? outPhaseTotalMs() : inPhaseTotalMs(count)
    const timer = setTimeout(() => {
      const next = phaseOnTimeout(phase)
      if (next !== 'out') setFrozen(null)
      setPhase(next)
    }, ms)
    return () => clearTimeout(timer)
    // count se lee solo al empezar 'in': no debe reiniciar el temporizador por cambios en vivo.
  }, [phase])

  const shown = phase === 'out' && frozen ? frozen : items
  return {
    shown,
    className: phase === 'idle' ? 'tx-grid' : `tx-grid tx-grid--${phase}`,
    step: `${staggerStepMs(shown.length)}ms`,
  }
}
