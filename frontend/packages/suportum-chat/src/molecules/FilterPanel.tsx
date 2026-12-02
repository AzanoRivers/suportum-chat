import type { ReactNode } from 'react'
import { Collapse } from '../atoms/Collapse'

interface FilterPanelProps {
  /** Id que referencia el boton de la barra (aria-controls). */
  id: string
  open: boolean
  /** Texto del unico "Limpiar filtros". */
  clearLabel: string
  onClear: () => void
  /** Filas (FilterRow). */
  children: ReactNode
}

// Panel plegable presentacional: cabecera con un solo "Limpiar filtros" y las filas de cada grupo. Cerrado se desmonta.
export function FilterPanel({ id, open, clearLabel, onClear, children }: FilterPanelProps) {
  return (
    <div id={id}>
      <Collapse open={open}>
        <div className="filter-panel">
          <div className="filter-panel__head">
            <button type="button" className="filter-link filter-link--solid filter-panel__clear" onClick={onClear}>
              {clearLabel}
            </button>
          </div>
          {children}
        </div>
      </Collapse>
    </div>
  )
}
