import { useId, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

interface SettingsSectionProps {
  title: string
  /** Descripcion corta bajo el titulo. */
  description?: string
  icon?: LucideIcon
  /** critical: lo importante (clave, dominio) con borde superior de acento. danger: acciones de riesgo, en rojo. default: seccion comun. */
  tone?: 'default' | 'critical' | 'danger'
  children: ReactNode
}

// Tarjeta de una seccion de Ajustes: icono y titulo, descripcion corta y los controles alineados debajo. Es el mismo lenguaje
// que las tarjetas de Ordenes (borde, radio y fondo de superficie). El borde superior de acento marca lo critico.
export function SettingsSection({ title, description, icon: Icon, tone = 'default', children }: SettingsSectionProps) {
  const titleId = useId()
  return (
    <section
      className={['settings-section', tone === 'critical' ? 'settings-section--critical' : '', tone === 'danger' ? 'settings-section--danger' : ''].filter(Boolean).join(' ')}
      aria-labelledby={titleId}
    >
      <header className="settings-section__head">
        {Icon && <Icon size={16} strokeWidth={2} className="settings-section__icon" aria-hidden="true" />}
        <h2 id={titleId} className="settings-section__title">{title}</h2>
      </header>
      {description && <p className="settings-section__desc">{description}</p>}
      <div className="settings-section__body">{children}</div>
    </section>
  )
}
