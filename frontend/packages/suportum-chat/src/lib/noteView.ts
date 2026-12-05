// Vista de las notas (f32): busqueda, color, orden y pagina, todo en el cliente (las notas ya estan en memoria, tope 200).
// Funciones puras, sin React ni stores y sin textos. Ninguna lanza ni muta sus entradas.

import { moveIndex } from './noteOrder.ts'
import { normalizeHex } from './noteColor.ts'
import type { Note } from './notes.ts'
import { buildSearchText, matchesWords, normalizeSearch, searchWords } from './searchText.ts'

/** Orden de la lista: `manual` es el orden propio del usuario (el unico que permite reordenar). */
export const NOTE_SORTS = ['manual', 'newest', 'oldest', 'title'] as const
export type NoteSort = (typeof NOTE_SORTS)[number]
export const DEFAULT_NOTE_SORT: NoteSort = 'manual'

/** Filtro de color: todas, solo las notas sin color, o un `#rrggbb` en minusculas. */
export const COLOR_ALL = 'all'
export const COLOR_NONE = 'none'
export type NoteColorFilter = typeof COLOR_ALL | typeof COLOR_NONE | string

export function isNoteSort(value: unknown): value is NoteSort {
  return (NOTE_SORTS as readonly unknown[]).includes(value)
}

/** Un filtro de color valido (`all`, `none` o un hex). Cualquier otra cosa cae a `all`. */
export function normalizeColorFilter(value: unknown): NoteColorFilter {
  if (value === COLOR_NONE) return COLOR_NONE
  return normalizeHex(value) ?? COLOR_ALL
}

export interface NoteFilters {
  search: string
  color: NoteColorFilter
}

/** Texto buscable de una nota: titulo y contenido, sin acentos ni mayusculas. */
export function noteSearchText(note: Note): string {
  return buildSearchText([note.title, note.body])
}

/** Notas que cumplen la busqueda (todas las palabras, en titulo o contenido) y el color. Sin filtros devuelve la misma lista. */
export function filterNotes(notes: readonly Note[], filters: NoteFilters): readonly Note[] {
  const words = searchWords(filters.search)
  const color = normalizeColorFilter(filters.color)
  if (words.length === 0 && color === COLOR_ALL) return notes
  return notes.filter((note) => {
    if (color === COLOR_NONE && note.color !== null) return false
    if (color !== COLOR_ALL && color !== COLOR_NONE && note.color !== color) return false
    return words.length === 0 || matchesWords(noteSearchText(note), words)
  })
}

function byTime(a: string, b: string): number {
  const ta = Date.parse(a)
  const tb = Date.parse(b)
  const na = Number.isFinite(ta) ? ta : 0
  const nb = Number.isFinite(tb) ? tb : 0
  return na - nb
}

/**
 * Copia ordenada. `manual` conserva el orden recibido (el del usuario). Mas recientes y mas antiguas usan la fecha de creacion,
 * titulo A-Z compara sin acentos ni mayusculas. Estable: los empates conservan el orden manual.
 */
export function sortNotes(notes: readonly Note[], sort: NoteSort): Note[] {
  const indexed = notes.map((note, i) => ({ note, i }))
  if (sort === 'newest') indexed.sort((a, b) => byTime(b.note.createdAt, a.note.createdAt) || a.i - b.i)
  else if (sort === 'oldest') indexed.sort((a, b) => byTime(a.note.createdAt, b.note.createdAt) || a.i - b.i)
  else if (sort === 'title') {
    const fold = normalizeSearch
    indexed.sort((a, b) => {
      const fa = fold(a.note.title)
      const fb = fold(b.note.title)
      return (fa < fb ? -1 : fa > fb ? 1 : 0) || a.i - b.i
    })
  }
  return indexed.map((x) => x.note)
}

export interface ColorOptions {
  /** Colores que existen en las notas (hex en minusculas, sin repetir), en orden de aparicion. */
  colors: string[]
  /** Hay notas sin color. */
  hasUncolored: boolean
}

/** Colores presentes en las notas y si hay notas sin color. */
export function colorsPresent(notes: readonly Note[]): ColorOptions {
  const colors: string[] = []
  let hasUncolored = false
  for (const note of notes) {
    if (note.color === null) hasUncolored = true
    else if (!colors.includes(note.color)) colors.push(note.color)
  }
  return { colors, hasUncolored }
}

/**
 * Opciones del filtro de color. Conserva visible el color elegido aunque ya no exista en ninguna nota (se edito o borro la
 * ultima): asi el usuario puede quitarlo. Lo mismo con "Sin color".
 */
export function colorChoices(notes: readonly Note[], selected: NoteColorFilter): ColorOptions {
  const found = colorsPresent(notes)
  const colors = selected !== COLOR_ALL && selected !== COLOR_NONE && !found.colors.includes(selected)
    ? [...found.colors, selected]
    : found.colors
  return { colors, hasUncolored: found.hasUncolored || selected === COLOR_NONE }
}

/** Cuantos filtros restringen la lista (busqueda, color y un orden distinto al manual). */
export function appliedNoteFilterCount(view: { search: string; color: NoteColorFilter; sort: NoteSort }): number {
  let count = 0
  if (searchWords(view.search).length > 0) count++
  if (normalizeColorFilter(view.color) !== COLOR_ALL) count++
  if (view.sort !== DEFAULT_NOTE_SORT) count++
  return count
}

/** Solo se puede reordenar con la vista en orden manual y sin busqueda ni color: si no, la posicion visible no es la real. */
export function canReorderNotes(view: { search: string; color: NoteColorFilter; sort: NoteSort }): boolean {
  return view.sort === DEFAULT_NOTE_SORT
    && searchWords(view.search).length === 0
    && normalizeColorFilter(view.color) === COLOR_ALL
}

/**
 * Orden global (lista de ids) tras mover, dentro de una pagina, la nota de `from` a `to` (indices relativos a la pagina).
 * Solo se reubican las notas de esa pagina entre si: ocupan los mismos huecos del orden global y el resto no se mueve.
 * Con la vista en orden manual y sin filtros la pagina es un tramo contiguo, asi que equivale a mover dentro de ese tramo.
 * Devuelve null si no hay cambio (indices fuera de rango o iguales) para no enviar un orden identico.
 */
export function reorderWithinPage(
  allIds: readonly string[],
  page: number,
  pageSize: number,
  from: number,
  to: number,
): string[] | null {
  const size = Math.max(1, Math.floor(pageSize) || 1)
  const start = (Math.max(1, Math.floor(page) || 1) - 1) * size
  if (start >= allIds.length) return null
  const pageIds = allIds.slice(start, start + size)
  if (from < 0 || from >= pageIds.length) return null
  const target = Math.max(0, Math.min(pageIds.length - 1, to))
  if (target === from) return null
  return [...allIds.slice(0, start), ...moveIndex(pageIds, from, target), ...allIds.slice(start + pageIds.length)]
}
