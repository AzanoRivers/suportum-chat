// Busqueda de texto compartida por las listas de Tickets y Usuarios. Funciones puras, sin React.
// Normaliza (minusculas, sin acentos, espacios colapsados) y exige que TODAS las palabras aparezcan (AND).

/** Largo maximo de la busqueda: lo que pase de aqui se recorta. */
export const MAX_SEARCH_LENGTH = 80

/** Minusculas, sin diacriticos (NFD), recortado y con los espacios colapsados. */
export function normalizeSearch(text: unknown): string {
  if (typeof text !== 'string') return ''
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Recorta al largo maximo conservando lo escrito (se muestra tal cual al reabrir el campo). */
export function clampSearch(text: unknown): string {
  return typeof text === 'string' ? text.slice(0, MAX_SEARCH_LENGTH) : ''
}

/** Texto buscable de un item: sus campos normalizados y unidos. Campos vacios o nulos se ignoran. */
export function buildSearchText(fields: readonly (string | null | undefined)[]): string {
  return fields
    .map((f) => normalizeSearch(f))
    .filter(Boolean)
    .join(' ')
}

/** Palabras de una busqueda ya normalizada y recortada. Vacio = sin filtro. */
export function searchWords(query: unknown): string[] {
  const normalized = normalizeSearch(clampSearch(query))
  return normalized === '' ? [] : normalized.split(' ')
}

/** True si el texto buscable contiene todas las palabras. Sin palabras = coincide. */
export function matchesWords(haystack: string, words: readonly string[]): boolean {
  return words.every((w) => haystack.includes(w))
}

/**
 * Filtra `items` con un indice paralelo de textos buscables (precalculado una vez por lista).
 * Cada tecla solo hace `includes`. Sin busqueda devuelve la misma lista sin copiarla. No muta nada.
 */
export function filterBySearchIndex<T>(items: readonly T[], index: readonly string[], query: unknown): readonly T[] {
  const words = searchWords(query)
  if (words.length === 0) return items
  return items.filter((_, i) => matchesWords(index[i] ?? '', words))
}
