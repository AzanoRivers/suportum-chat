import type { ReactNode } from 'react'

interface SettingsFieldProps {
  label: string
  /** Id del control al que apunta la etiqueta. Sin el (grupos), la etiqueta es solo texto. */
  htmlFor?: string
  /** Ayuda corta bajo el control. */
  hint?: string
  children: ReactNode
}

// Etiqueta pequena arriba, control debajo y ayuda opcional. Misma jerarquia que las filas de los filtros compartidos.
export function SettingsField({ label, htmlFor, hint, children }: SettingsFieldProps) {
  return (
    <div className="settings-field">
      {htmlFor
        ? <label className="settings-field__label" htmlFor={htmlFor}>{label}</label>
        : <span className="settings-field__label">{label}</span>}
      {children}
      {hint && <p className="settings-field__hint">{hint}</p>}
    </div>
  )
}
