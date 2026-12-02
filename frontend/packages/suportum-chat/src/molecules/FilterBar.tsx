import type { ReactNode } from 'react'
import { ChevronDown, SlidersHorizontal } from 'lucide-react'

interface FilterBarProps {
  open: boolean
  onToggle: () => void
  /** Id del panel que controla (aria-controls). */
  panelId: string
  /** Texto del boton ("Filtros"). */
  title: string
  /** Title del boton segun el estado del panel. */
  toggleTitle: string
  /** Cuantos filtros restringen la lista. 0 no muestra insignia. */
  applied: number
  /** Texto accesible de la insignia ("2 filtros aplicados"). */
  appliedLabel: string
  /** Busqueda, tamano de pagina y accion extra (en ese orden). */
  children?: ReactNode
}

// Barra de filtros presentacional: boton Filtros con insignia y chevron, y el hueco para el resto de controles.
// Los popovers de sus hijos se posicionan contra .filter-bar. No conoce ningun dominio.
export function FilterBar({ open, onToggle, panelId, title, toggleTitle, applied, appliedLabel, children }: FilterBarProps) {
  return (
    <div className="filter-bar">
      <button
        type="button"
        className="filter-bar__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        title={toggleTitle}
        onClick={onToggle}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
        <span>{title}</span>
        {applied > 0 && (
          <span key={applied} className="filter-bar__badge" role="img" aria-label={appliedLabel} title={appliedLabel}>
            {applied}
          </span>
        )}
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={['filter-bar__chevron', open ? 'filter-bar__chevron--open' : ''].filter(Boolean).join(' ')}
        />
      </button>
      {children}
    </div>
  )
}
