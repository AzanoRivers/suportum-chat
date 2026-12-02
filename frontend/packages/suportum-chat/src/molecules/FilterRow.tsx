import type { ReactNode } from 'react'

interface FilterRowProps {
  /** Etiqueta del grupo (micro-etiqueta sobre los controles, tambien nombre accesible del grupo). */
  label: string
  /** Agrupa los controles con role="group". Ponlo en false si el hijo ya es un radiogroup con su propio nombre. */
  group?: boolean
  /** Accion de fila opcional, solo cuando de verdad haga falta (por ejemplo "Todos" en los estados de Tickets). */
  action?: ReactNode
  children: ReactNode
}

// Fila de un grupo de filtros: la etiqueta va en su propia linea sobre los controles, que ocupan todo el ancho de la fila
// (pildoras con wrap, segmentados repartiendose el espacio). El nombre accesible lo da el grupo, por eso la etiqueta visible
// va aria-hidden.
export function FilterRow({ label, group = true, action, children }: FilterRowProps) {
  return (
    <div className="filter-row" role={group ? 'group' : undefined} aria-label={group ? label : undefined}>
      <span className="filter-row__label" aria-hidden="true">{label}</span>
      <div className="filter-row__ctl">
        {children}
        {action}
      </div>
    </div>
  )
}
