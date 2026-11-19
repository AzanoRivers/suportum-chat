import type { ReactNode } from 'react'

export interface DataListItem {
  id: string
  label: string
  value: ReactNode
  /** Accion al final de la fila (por ejemplo un boton de copiar). */
  action?: ReactNode
}

interface DataListProps {
  items: DataListItem[]
}

// Lista de datos etiqueta y valor (dl/dt/dd): cada valor queda asociado a su etiqueta para lectores de pantalla.
export function DataList({ items }: DataListProps) {
  return (
    <dl className="data-list">
      {items.map((item) => (
        <div key={item.id} className="data-list__row">
          <dt className="data-list__label">{item.label}</dt>
          <dd className="data-list__value">
            <span className="data-list__text">{item.value}</span>
            {item.action}
          </dd>
        </div>
      ))}
    </dl>
  )
}
