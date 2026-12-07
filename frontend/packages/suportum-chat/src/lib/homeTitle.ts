// Titulo personalizable de la pantalla de inicio (f44, contrato b36): un texto por idioma que reemplaza a "Soporte" / "Support" en la
// cabecera de la ventana, solo en el inicio. Vacio = el texto por defecto de ese idioma. El titulo vive en la base de datos del
// proyecto: aqui solo se lee, se valida lo escrito y se arma el cuerpo del PATCH. Funciones puras, sin React ni textos. Nunca lanzan.
import type { Locale } from '../i18n'
import { ROLE_LOCALES, counterTone, hasControlChar, nameLength, type CounterTone } from './roleNames.ts'

/** Largo maximo del titulo de un idioma, en caracteres (el backend y el campo de Ajustes lo limitan igual). */
export const HOME_TITLE_LIMIT = 30

/** Titulo de cada idioma, o null si usa el texto por defecto de ese idioma. */
export type HomeTitle = Record<Locale, string | null>

/** Lo escrito en cada entrada del formulario. Vacio = sin titulo propio. */
export type HomeTitleDraft = Record<Locale, string>

export type HomeTitleIssue = 'tooLong' | 'invalidChars'

function byLocale<T>(make: (locale: Locale) => T): Record<Locale, T> {
  return Object.fromEntries(ROLE_LOCALES.map((locale) => [locale, make(locale)])) as Record<Locale, T>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** Texto de un idioma: recortado y limitado a 30 caracteres (un emoji cuenta como uno), o null si no hay un texto util. */
export function cleanHomeTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = Array.from(value.trim()).slice(0, HOME_TITLE_LIMIT).join('').trim()
  return text === '' ? null : text
}

/**
 * `home_title` del endpoint de marca o de los ajustes: `{ es, en }` con texto o null. Tolerante: un backend viejo que no lo manda,
 * un valor que no es objeto, un idioma ausente o que no es texto cuentan como "sin titulo". Sin ningun texto devuelve null.
 */
export function parseHomeTitle(raw: unknown): HomeTitle | null {
  const source = asRecord(raw)
  if (!source) return null
  const title = byLocale((locale) => cleanHomeTitle(source[locale]))
  return ROLE_LOCALES.some((locale) => title[locale] !== null) ? title : null
}

/** Mismos titulos? (para no volver a pintar sin motivo). */
export function sameHomeTitle(a: HomeTitle | null, b: HomeTitle | null): boolean {
  if (a === null || b === null) return a === b
  return ROLE_LOCALES.every((locale) => a[locale] === b[locale])
}

/** Titulo de la cabecera en el inicio: el del idioma activo si el proyecto lo definio, y si no el texto por defecto. */
export function resolveHomeTitle(raw: unknown, locale: Locale, fallback: string): string {
  return parseHomeTitle(raw)?.[locale] ?? fallback
}

// ── Formulario de Ajustes ───────────────────────────────────────────

/** Lo que se muestra en las entradas a partir del titulo guardado. */
export function draftFromHomeTitle(raw: unknown): HomeTitleDraft {
  const title = parseHomeTitle(raw)
  return byLocale((locale) => title?.[locale] ?? '')
}

/** Largo de lo escrito, en caracteres, tal como lo cuenta el backend (recortado). */
export function homeTitleLength(text: string): number {
  return nameLength(text.trim())
}

/** Tono del contador de una entrada: normal, cerca del limite o pasado. */
export function homeTitleTone(text: string): CounterTone {
  return counterTone(homeTitleLength(text), HOME_TITLE_LIMIT)
}

/** Problema de lo escrito (mismas reglas del backend: 1 a 30 caracteres, sin control ni `<` `>`), o null. Vacio es valido. */
export function homeTitleIssue(text: string): HomeTitleIssue | null {
  const clean = text.trim()
  if (clean === '') return null
  if (nameLength(clean) > HOME_TITLE_LIMIT) return 'tooLong'
  if (hasControlChar(clean) || clean.includes('<') || clean.includes('>')) return 'invalidChars'
  return null
}

/** Problema de cada entrada, o null. */
export function validateHomeTitle(draft: HomeTitleDraft): Record<Locale, HomeTitleIssue | null> {
  return byLocale((locale) => homeTitleIssue(draft[locale]))
}

export function hasHomeTitleIssues(issues: Record<Locale, HomeTitleIssue | null>): boolean {
  return ROLE_LOCALES.some((locale) => issues[locale] !== null)
}

/** Valor de `settings.home_title` del PATCH: SIEMPRE los dos idiomas, el texto recortado o null (cadena vacia = por defecto). */
export function buildHomeTitlePayload(draft: HomeTitleDraft): HomeTitle {
  return byLocale((locale) => {
    const clean = draft[locale].trim()
    return clean === '' ? null : clean
  })
}

/** Clave i18n del mensaje de un problema de validacion. */
export function homeTitleIssueKey(issue: HomeTitleIssue): string {
  return `settings.appearance.homeTitle.${issue}`
}
