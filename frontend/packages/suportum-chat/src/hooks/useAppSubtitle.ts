import { useEffect } from 'react'

export type SetAppSubtitle = ((subtitle: string | null) => void) | undefined

// Publica el subtitulo y devuelve su limpieza (volver a null). Separado del hook para poder probarlo sin montar React.
export function publishSubtitle(setSubtitle: SetAppSubtitle, subtitle: string | null): () => void {
  setSubtitle?.(subtitle)
  return () => setSubtitle?.(null)
}

// Publica en la cabecera del escritorio (OsShell) el subtitulo de la app mientras `subtitle` no sea null ("Ajustes / Roles").
// Se limpia al pasar a null, al cambiar el texto y al desmontar, de modo que nunca queda un subtitulo de otra pantalla o app.
export function useAppSubtitle(setSubtitle: SetAppSubtitle, subtitle: string | null): void {
  useEffect(() => publishSubtitle(setSubtitle, subtitle), [setSubtitle, subtitle])
}
