import type { ReactNode } from 'react'

interface SettingsFrameProps {
  title: string
  children: ReactNode
}

// Marco de una microapp de Ajustes: barra de titulo corta y cuerpo en tarjetas. El boton Volver es el del escritorio (OsShell).
export function SettingsFrame({ title, children }: SettingsFrameProps) {
  return (
    <div className="settings">
      <header className="settings__header">
        <h1 className="settings__title">{title}</h1>
      </header>
      <div className="settings__body">{children}</div>
    </div>
  )
}
