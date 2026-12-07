import type { KeyboardEvent, Ref } from 'react'
import { BadgeCheck, Check } from 'lucide-react'
import { useI18n } from '../i18n'
import { useTheme } from '../providers/ThemeProvider'
import { THEMES, isDefaultTheme, type ThemeId } from '../lib/themes'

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
// f43: la del tema por defecto lleva ademas una insignia de verificado junto al nombre, distinta del check. f46: es el tema por defecto EFECTIVO
// (el del proyecto si lo hay, si no el de la prop o `DEFAULT_THEME`), que da el proveedor de temas (`defaultTheme`).
export function ThemeCard({ themeId, isActive, onSelect, tabIndex = 0, onKeyDown, ref }: ThemeCardProps) {
  const { t } = useI18n()
  const colors = THEMES[themeId].preview
  const { defaultTheme } = useTheme()
  const isDefault = isDefaultTheme(themeId, defaultTheme)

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
        <span className="theme-card__title">
          <span className="theme-card__name">{t(THEMES[themeId].labelKey)}</span>
          {isDefault && (
            <span className="theme-card__default" title={t('settings.themes.default')}>
              <BadgeCheck size={14} strokeWidth={2.5} aria-hidden="true" />
              <span className="sr-only">{t('settings.themes.default')}</span>
            </span>
          )}
        </span>
        {isActive && <Check size={14} strokeWidth={3} className="theme-card__check" aria-hidden="true" />}
      </div>
    </div>
  )
}
