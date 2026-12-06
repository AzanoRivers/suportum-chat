import { useRef, type KeyboardEvent } from 'react'
import { ThemeCard } from '../molecules/ThemeCard'
import { stepIndex } from '../lib/appearanceUi'
import { THEME_IDS, type ThemeId } from '../lib/themes'

interface ThemePickerProps {
  /** Nombre accesible del grupo. */
  label: string
  value: ThemeId
  onChange: (theme: ThemeId) => void
}

// Cuadricula de tarjetas de tema con semantica de radio: un solo tema marcado, Tab entra en el activo y las flechas (con Inicio y Fin)
// mueven el foco y lo seleccionan. Misma pieza en la pantalla del admin y en la personal.
export function ThemePicker({ label, value, onChange }: ThemePickerProps) {
  const cards = useRef<Array<HTMLDivElement | null>>([])

  const handleKey = (index: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    const next = stepIndex(THEME_IDS.length, index, e.key)
    if (next === null) return
    e.preventDefault()
    onChange(THEME_IDS[next])
    cards.current[next]?.focus()
  }

  return (
    <div className="settings-theme-grid" role="radiogroup" aria-label={label}>
      {THEME_IDS.map((id, index) => (
        <ThemeCard
          key={id}
          ref={(el) => { cards.current[index] = el }}
          themeId={id}
          isActive={value === id}
          tabIndex={value === id ? 0 : -1}
          onSelect={() => onChange(id)}
          onKeyDown={handleKey(index)}
        />
      ))}
    </div>
  )
}
