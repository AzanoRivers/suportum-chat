import { useI18n } from '../i18n'
import { THEMES, type ThemeId } from '../lib/themes'

interface ThemeCardProps {
  themeId: ThemeId
  isActive: boolean
  onSelect: () => void
}

export function ThemeCard({ themeId, isActive, onSelect }: ThemeCardProps) {
  const { t } = useI18n()
  const colors = THEMES[themeId].preview

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSelect() }}
      className={['cursor-pointer rounded-sm overflow-hidden transition-all focus-visible:outline-none border-2', isActive ? 'theme-card--active' : 'theme-card--inactive'].join(' ')}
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
        <span className="text-xs text-(--color-text-primary) font-medium">
          {t(THEMES[themeId].labelKey)}
        </span>
        {isActive && (
          <span className="text-xs theme-card__check">&#10003;</span>
        )}
      </div>
    </div>
  )
}
