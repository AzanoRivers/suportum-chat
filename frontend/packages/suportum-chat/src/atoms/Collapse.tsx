import { useEffect, useState, type ReactNode } from 'react'

// Debe coincidir con la duracion de la transicion en styles/atoms/collapse.css
const DURATION_MS = 260

interface CollapseProps {
  open: boolean
  children: ReactNode
  className?: string
}

/**
 * Muestra u oculta su contenido animando el alto y la opacidad, en ambas direcciones.
 * El contenido se monta al abrir y se desmonta cuando termina de cerrar, asi un formulario
 * vuelve a su estado inicial (campos vacios) cada vez que se cancela.
 */
export function Collapse({ open, children, className }: CollapseProps) {
  const [mounted, setMounted] = useState(open)
  const [expanded, setExpanded] = useState(open)

  useEffect(() => {
    if (open) {
      setMounted(true)
      // Dos frames: el panel debe pintarse colapsado antes de expandirse para que haya transicion.
      let second = 0
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => setExpanded(true))
      })
      return () => {
        cancelAnimationFrame(first)
        cancelAnimationFrame(second)
      }
    }
    setExpanded(false)
    const timer = setTimeout(() => setMounted(false), DURATION_MS + 40)
    return () => clearTimeout(timer)
  }, [open])

  if (!mounted) return null

  return (
    <div
      className={['suportum-collapse', expanded ? 'suportum-collapse--open' : '', className ?? ''].filter(Boolean).join(' ')}
      // inert (no aria-hidden): mientras cierra, saca su contenido del foco y de los lectores de pantalla
      // sin el aviso de "aria-hidden sobre un elemento con foco".
      inert={!open}
    >
      <div className="suportum-collapse__inner">
        <div className="suportum-collapse__content">{children}</div>
      </div>
    </div>
  )
}
