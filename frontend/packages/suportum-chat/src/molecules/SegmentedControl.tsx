import { useRef, type KeyboardEvent } from 'react'
import type { LucideIcon } from 'lucide-react'

interface SegmentedOption<T extends string> {
  value: T
  label: string
  /** Icono opcional antes del texto (decorativo: el nombre accesible es el texto). */
  icon?: LucideIcon
}

interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  /** Nombre accesible del grupo. */
  label: string
}

// Control segmentado generico: radiogroup con una sola opcion tabulable y flechas para moverse entre ellas.
export function SegmentedControl<T extends string>({ options, value, onChange, label }: SegmentedControlProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  const move = (from: number, step: number) => {
    const next = (from + step + options.length) % options.length
    onChange(options[next].value)
    refs.current[next]?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault()
      move(index, 1)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault()
      move(index, -1)
    }
  }

  return (
    <div role="radiogroup" aria-label={label} className="segmented">
      {options.map((option, index) => {
        const checked = option.value === value
        return (
          <button
            key={option.value}
            ref={(el) => { refs.current[index] = el }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={['segmented__option', option.icon ? 'segmented__option--icon' : '', checked ? 'segmented__option--active' : ''].filter(Boolean).join(' ')}
          >
            {option.icon && <option.icon size={14} strokeWidth={2} aria-hidden="true" />}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
