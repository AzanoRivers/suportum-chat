import { Fragment, useEffect, useReducer, useRef, type ReactNode } from 'react'
import { isSlideMounted, nextSlidePhase, SLIDE_UNMOUNT_MS, type SlidePhase, type SlideEvent } from '../lib/slidePhase'

interface SlideStackProps {
  // Vista de lista: queda siempre montada debajo (conserva scroll y filtros).
  list: ReactNode
  // Detalle que entra desde la derecha. null = lista visible.
  detail: ReactNode | null
  // Cambia cuando el detalle es otro (remonta el contenido sin deslizar de nuevo).
  detailKey?: string | number
}

interface LastDetail {
  node: ReactNode
  key: string | number | undefined
}

function reducePhase(current: SlidePhase, event: SlideEvent): SlidePhase {
  return nextSlidePhase(current, event)
}

// Lista + detalle con deslizado. El detalle se mantiene montado mientras sale (para que no parpadee
// con datos vacios cuando el store ya limpio la seleccion) y se desmonta al terminar la animacion.
export function SlideStack({ list, detail, detailKey }: SlideStackProps) {
  const hasDetail = detail !== null && detail !== undefined
  const [phase, dispatch] = useReducer(reducePhase, hasDetail ? 'open' : 'closed')
  const lastRef = useRef<LastDetail | null>(hasDetail ? { node: detail, key: detailKey } : null)
  const detailRef = useRef<HTMLDivElement>(null)

  // Ultimo detalle real: se conserva para renderizarlo durante la salida.
  if (hasDetail) lastRef.current = { node: detail, key: detailKey }

  useEffect(() => {
    dispatch(hasDetail ? 'show' : 'hide')
  }, [hasDetail])

  useEffect(() => {
    if (phase === 'opening') {
      // Un frame para que el panel parta fuera de pantalla antes de activar la transicion.
      const frame = requestAnimationFrame(() => {
        // Lectura que fuerza el calculo de estilos con el panel aun fuera de pantalla.
        void detailRef.current?.offsetWidth
        dispatch('frame')
      })
      return () => cancelAnimationFrame(frame)
    }
    if (phase === 'closing') {
      const timer = setTimeout(() => dispatch('timeout'), SLIDE_UNMOUNT_MS)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [phase])

  const mounted = hasDetail || isSlideMounted(phase)
  const active = hasDetail && phase === 'open'
  const last = lastRef.current

  return (
    <div className="slide-stack">
      <div
        className={['slide-stack__pane slide-stack__pane--list', active ? 'is-away' : ''].filter(Boolean).join(' ')}
        inert={active}
        aria-hidden={active ? true : undefined}
      >
        {list}
      </div>

      <div
        ref={detailRef}
        className={['slide-stack__pane slide-stack__pane--detail', active ? 'is-active' : ''].filter(Boolean).join(' ')}
        inert={!active}
        aria-hidden={active ? undefined : true}
      >
        {mounted && last && <Fragment key={last.key}>{hasDetail ? detail : last.node}</Fragment>}
      </div>
    </div>
  )
}
