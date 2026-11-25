import { useEffect, useRef, type RefObject } from 'react'

// Lleva el scroll del contenedor arriba cuando cambia `key` (pagina o tamano). No actua en el primer montaje,
// asi volver de un detalle conserva el sitio. Con prefers-reduced-motion el salto es instantaneo.
export function useScrollTopOnChange(ref: RefObject<HTMLElement | null>, key: string): void {
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const el = ref.current
    if (!el) return
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
  }, [ref, key])
}
