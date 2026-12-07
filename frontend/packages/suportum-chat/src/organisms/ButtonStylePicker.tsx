import { useRef, type KeyboardEvent } from 'react'
import { ButtonStyleCard } from '../molecules/ButtonStyleCard'
import { stepIndex } from '../lib/appearanceUi'
import { BUTTON_STYLES, type ButtonStyle } from '../lib/buttonStyles'

interface ButtonStylePickerProps {
  /** Nombre accesible del grupo. */
  label: string
  value: ButtonStyle
  onChange: (style: ButtonStyle) => void
  /** Accion opcional bajo la cuadricula (por ejemplo "Usar el del proyecto"). `disabled` la apaga cuando no hay nada que restablecer. */
  reset?: { label: string; disabled: boolean; onClick: () => void }
}

// Cuadricula de tarjetas de estilo del boton de chat con semantica de radio: uno solo marcado, Tab entra en el activo y las flechas (con Inicio
// y Fin) mueven el foco y lo seleccionan. Misma pieza en la pantalla del admin y en la personal; mismo modelo que `ThemePicker`.
export function ButtonStylePicker({ label, value, onChange, reset }: ButtonStylePickerProps) {
  const cards = useRef<Array<HTMLDivElement | null>>([])

  const handleKey = (index: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    const next = stepIndex(BUTTON_STYLES.length, index, e.key)
    if (next === null) return
    e.preventDefault()
    onChange(BUTTON_STYLES[next])
    cards.current[next]?.focus()
  }

  return (
    <div className="button-style-picker">
      <div className="button-style-grid" role="radiogroup" aria-label={label}>
        {BUTTON_STYLES.map((id, index) => (
          <ButtonStyleCard
            key={id}
            ref={(el) => { cards.current[index] = el }}
            styleId={id}
            isActive={value === id}
            tabIndex={value === id ? 0 : -1}
            onSelect={() => onChange(id)}
            onKeyDown={handleKey(index)}
          />
        ))}
      </div>
      {reset && (
        <button type="button" className="button-style-picker__reset" disabled={reset.disabled} onClick={reset.onClick}>
          {reset.label}
        </button>
      )}
    </div>
  )
}
