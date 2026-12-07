import { useRef, type KeyboardEvent } from 'react'
import { stepCorner, POSITION_GRID } from '../lib/appearanceUi'
import type { Position } from '../lib/projectResponse'

interface PositionPickerOption {
  value: Position
  /** Nombre accesible de la esquina ("Inferior derecha"). */
  label: string
}

interface PositionPickerProps {
  /** Nombre accesible del grupo. */
  label: string
  options: ReadonlyArray<PositionPickerOption>
  value: Position
  onChange: (value: Position) => void
  /** Accion opcional bajo el selector (por ejemplo "Usar la del proyecto"). `disabled` la apaga cuando no hay nada que restablecer. */
  reset?: { label: string; disabled: boolean; onClick: () => void }
}

// Selector visual de la esquina del boton de chat: una mini pantalla 2x2 con un punto en cada esquina; el elegido se rellena con el
// acento. Semantica de radio (`radiogroup`, `aria-checked`), Tab entra en la esquina elegida y las flechas se mueven por la cuadricula.
export function PositionPicker({ label, options, value, onChange, reset }: PositionPickerProps) {
  const cells = useRef<Partial<Record<Position, HTMLButtonElement | null>>>({})
  const labelOf = (pos: Position) => options.find((o) => o.value === pos)?.label ?? pos

  const handleKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = stepCorner(value, e.key)
    if (next === null) return
    e.preventDefault()
    if (next !== value) onChange(next)
    cells.current[next]?.focus()
  }

  return (
    <div className="position-picker">
      <div className="position-picker__screen" role="radiogroup" aria-label={label}>
        {POSITION_GRID.map((pos) => {
          const checked = value === pos
          return (
            <button
              key={pos}
              ref={(el) => { cells.current[pos] = el }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={labelOf(pos)}
              tabIndex={checked ? 0 : -1}
              className={['position-picker__cell', `position-picker__cell--${pos}`, checked ? 'position-picker__cell--on' : ''].filter(Boolean).join(' ')}
              onClick={() => onChange(pos)}
              onKeyDown={handleKey}
            >
              <span className="position-picker__dot" aria-hidden="true" />
            </button>
          )
        })}
      </div>
      <span className="position-picker__caption" aria-hidden="true">{labelOf(value)}</span>
      {reset && (
        <button type="button" className="position-picker__reset" disabled={reset.disabled} onClick={reset.onClick}>
          {reset.label}
        </button>
      )}
    </div>
  )
}
