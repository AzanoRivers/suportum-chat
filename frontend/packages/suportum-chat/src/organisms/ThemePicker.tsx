import { useRef, type KeyboardEvent } from 'react'
import { useThemeSound } from '../hooks/useThemeSound'
import { ThemeCard } from '../molecules/ThemeCard'
import { stepIndex } from '../lib/appearanceUi'
import { THEME_IDS, type ThemeId } from '../lib/themes'
import type { ThemeChangeMode } from '../lib/personalTheme'

interface ThemePickerProps {
  /** Nombre accesible del grupo. */
  label: string
  value: ThemeId
  /** `commit` (clic, toque, Enter, espacio) y `preview` (flechas, Inicio, Fin): quien guarda en un servidor puede esperar en `preview`. */
  onChange: (theme: ThemeId, mode: ThemeChangeMode) => void
  /** Accion opcional bajo la cuadricula (por ejemplo "Usar el del proyecto"). `disabled` la apaga cuando no hay nada que restablecer. */
  reset?: { label: string; disabled: boolean; onClick: () => void }
}

// Cuadricula de tarjetas de tema con semantica de radio: un solo tema marcado, Tab entra en el activo y las flechas (con Inicio y Fin)
// mueven el foco y lo seleccionan. Misma pieza en la pantalla del admin y en la personal.
// f43: toda eleccion del usuario (clic, toque, Enter, espacio, flechas) pasa por `choose`, que ademas dispara el sonido de
// Stranger Things (una vez por eleccion: guardar despues no pasa por aqui). Las flechas son vista previa (`preview`) y el clic o toque
// confirma (`commit`). Cargar el widget o aplicar un tema desde el storage o el proyecto no pasa por aqui, asi que no suena.
export function ThemePicker({ label, value, onChange, reset }: ThemePickerProps) {
  const cards = useRef<Array<HTMLDivElement | null>>([])
  const playThemeSound = useThemeSound()

  const choose = (theme: ThemeId, mode: ThemeChangeMode = 'commit') => {
    playThemeSound(value, theme)
    onChange(theme, mode)
  }

  const handleKey = (index: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    const next = stepIndex(THEME_IDS.length, index, e.key)
    if (next === null) return
    e.preventDefault()
    choose(THEME_IDS[next], 'preview')
    cards.current[next]?.focus()
  }

  return (
    <div className="theme-picker">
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
      {reset && (
        <button type="button" className="theme-picker__reset" disabled={reset.disabled} onClick={reset.onClick}>
          {reset.label}
        </button>
      )}
    </div>
  )
}
