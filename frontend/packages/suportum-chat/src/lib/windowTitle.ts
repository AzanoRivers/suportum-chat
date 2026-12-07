// Titulo de la cabecera de la ventana (f45): "<principal> / <subtitulo> - <proyecto>". El subtitulo es opcional y lo publica la app abierta
// (hoy Ajustes con el nombre de su pantalla); el proyecto tambien es opcional. Funcion pura, sin React ni textos. Nunca lanza.

export interface WindowTitleParts {
  /** Titulo principal: el del inicio o el de la app abierta. */
  main: string
  /** Subtitulo de la app (pantalla interna), o null si no hay. */
  sub: string | null
  /** Nombre del proyecto, o null si aun no se conoce. */
  project: string | null
}

function usefulText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text === '' ? null : text
}

/** Partes del titulo. Un subtitulo o proyecto nulo, ausente o en blanco cuenta como "sin ese tramo". */
export function buildWindowTitle(main: string, subtitle: string | null | undefined, projectName: string | null | undefined): WindowTitleParts {
  return { main, sub: usefulText(subtitle), project: usefulText(projectName) }
}
