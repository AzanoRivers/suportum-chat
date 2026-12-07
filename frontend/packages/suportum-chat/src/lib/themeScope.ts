// Alcance del tema en Ajustes del admin (f46): Personal (su cuenta) o Global (todo el proyecto). Logica pura, sin textos ni React.
// Nunca lanza.
import { parseTheme, type ThemeId } from './themes.ts'

export type ThemeScope = 'personal' | 'global'

/** Valor inicial del interruptor: Personal (cambiar el tema de todos exige elegir Global a proposito). */
export const DEFAULT_THEME_SCOPE: ThemeScope = 'personal'

export const THEME_SCOPES: readonly ThemeScope[] = ['personal', 'global']

/**
 * El tema ya puede pintarse sin saltar al del proyecto: hay una eleccion personal en cache (no depende de la red) o la marca publica
 * ya resolvio (bien o mal) o se agoto la espera (`isBrandingReady`). Mismo criterio que la esquina del boton.
 */
export function isThemeReady(hasPersonal: boolean, brandingReady: boolean): boolean {
  return hasPersonal || brandingReady
}

/**
 * El formulario debe enviar `settings.theme` (y abrir el aviso de alcance): el admin toco el selector Global y el borrador difiere del
 * tema guardado en el proyecto. `saved` es null si el proyecto no tiene tema guardado: cualquier eleccion explicita cuenta como cambio.
 * Si no cambio, el tema no viaja en el PATCH.
 */
export function shouldSendGlobalTheme(touched: boolean, draft: unknown, saved: unknown): boolean {
  if (!touched) return false
  const next = parseTheme(draft)
  if (next === null) return false
  return next !== parseTheme(saved)
}

/** Tema global inicial del borrador: el guardado en el proyecto o, sin el, el tema por defecto efectivo. */
export function initialGlobalDraft(saved: unknown, effectiveDefault: ThemeId): ThemeId {
  return parseTheme(saved) ?? effectiveDefault
}
