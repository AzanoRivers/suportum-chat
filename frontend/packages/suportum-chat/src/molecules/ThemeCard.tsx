import type { KeyboardEvent, Ref } from 'react'
import { Check } from 'lucide-react'
import { useI18n } from '../i18n'
import { THEMES, type ThemeId } from '../lib/themes'

interface ThemeCardProps {
  themeId: ThemeId
  isActive: boolean
  onSelect: () => void
  /** Roving tabindex del grupo: solo la tarjeta activa entra con Tab (0), las demas se alcanzan con flechas (-1). */
  tabIndex?: number
  /** Flechas, Inicio y Fin los resuelve el grupo (`ThemePicker`). Enter y espacio los resuelve la tarjeta. */
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
  ref?: Ref<HTMLDivElement>
}

// Tarjeta de un tema con su vista previa en vivo. Los colores salen del registro de temas (lib/themes.ts), no de la pantalla.
// Es un radio: `role="radio"` con `aria-checked`, dentro de un `radiogroup` (ThemePicker). La activa lleva el check y el anillo de acento.
export function ThemeCard({ themeId, isActive, onSelect, tabIndex = 0, onKeyDown, ref }: ThemeCardProps) {
  const { t } = useI18n()
  const colors = THEMES[themeId].preview

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect()
      return
    }
    onKeyDown?.(e)
  }

  return (
    <div
      ref={ref}
      role="radio"
      aria-checked={isActive}
      tabIndex={tabIndex}
      onClick={onSelect}
      onKeyDown={handleKeyDown}
      className={['theme-card cursor-pointer rounded-sm overflow-hidden transition-all focus-visible:outline-none border-2', isActive ? 'theme-card--active' : 'theme-card--inactive'].join(' ')}
      style={{ '--tc-bg': colors.bg, '--tc-surface': colors.surface, '--tc-accent': colors.accent, '--tc-text': colors.text } as React.CSSProperties}
    >
      <div className="theme-card__preview">
        <div className="theme-card__surface">
          <div className="theme-card__bar--accent" />
          <div className="theme-card__bar--text1" />
          <div className="theme-card__bar--text2" />
        </div>
      </div>
      <div className="theme-card__label px-2 py-1.5 flex items-center justify-between gap-1">
        <span className="theme-card__name">{t(THEMES[themeId].labelKey)}</span>
        {isActive && <Check size={14} strokeWidth={3} className="theme-card__check" aria-hidden="true" />}
      </div>
    </div>
  )
}
