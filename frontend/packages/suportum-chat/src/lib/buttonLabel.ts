// Etiqueta del boton flotante del chat (f37): precedencia entre la etiqueta del proyecto, la prop del sitio y el defecto.
// Funciones puras, sin React ni textos. Nunca lanzan.

/** Largo maximo de la etiqueta (el backend y el campo de Ajustes la limitan igual). */
export const BUTTON_LABEL_LIMIT = 60

/** Espera maxima por la marca antes de mostrar el texto con lo que haya (la peticion lenta no deja el boton sin texto). */
export const BRANDING_WAIT_MS = 1500

/** Etiqueta publica del proyecto: texto recortado y limitado a 60 caracteres, o null si no hay un texto util. */
export function parseButtonLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().slice(0, BUTTON_LABEL_LIMIT).trim()
  return text === '' ? null : text
}

/**
 * Texto del boton: 1) etiqueta del proyecto, 2) prop `buttonLabel` del sitio, 3) el defecto. Los vacios y los espacios
 * cuentan como "no hay".
 */
export function resolveButtonLabel(projectLabel: unknown, propLabel: unknown, fallback: string): string {
  return parseButtonLabel(projectLabel) ?? parseButtonLabel(propLabel) ?? fallback
}

/** El texto del boton ya puede mostrarse: la marca resolvio (bien o mal) o se agoto la espera. */
export function isBrandingReady(isLoading: boolean, waited: boolean): boolean {
  return !isLoading || waited
}
