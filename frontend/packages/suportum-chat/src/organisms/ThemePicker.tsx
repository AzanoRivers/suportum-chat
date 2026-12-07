import { useRef, type KeyboardEvent } from 'react'
import { useThemeSound } from '../hooks/useThemeSound'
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
// f43: toda eleccion del usuario (clic, toque, Enter, espacio, flechas) pasa por `choose`, que ademas dispara el sonido de
// Stranger Things. Cargar el widget o aplicar un tema desde el storage o el proyecto no pasa por aqui, asi que no suena.
export function ThemePicker({ label, value, onChange }: ThemePickerProps) {
  const cards = useRef<Array<HTMLDivElement | null>>([])
  const playThemeSound = useThemeSound()

  const choose = (theme: ThemeId) => {
    playThemeSound(value, theme)
    onChange(theme)
  }

  const handleKey = (index: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    const next = stepIndex(THEME_IDS.length, index, e.key)
    if (next === null) return
    e.preventDefault()
    choose(THEME_IDS[next])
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
          onSelect={() => choose(id)}
          onKeyDown={handleKey(index)}
        />
      ))}
    </div>
  )
}
