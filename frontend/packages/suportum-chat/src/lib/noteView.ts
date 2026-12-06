// Vista de las notas (f32): busqueda, color, orden y pagina, todo en el cliente (las notas ya estan en memoria, tope 200).
// Funciones puras, sin React ni stores y sin textos. Ninguna lanza ni muta sus entradas.

import { moveIndex } from './noteOrder.ts'
import { COLOR_FAMILIES, isColorFamily, noteColorFamily, type ColorFamily } from './noteColor.ts'
import type { Note } from './notes.ts'
import { buildSearchText, matchesWords, normalizeSearch, searchWords } from './searchText.ts'

/** Orden de la lista: `manual` es el orden propio del usuario (el unico que permite reordenar). */
export const NOTE_SORTS = ['manual', 'newest', 'oldest', 'title'] as const
export type NoteSort = (typeof NOTE_SORTS)[number]
export const DEFAULT_NOTE_SORT: NoteSort = 'manual'

/** Filtro de color: todas, solo las notas sin color, o el id de una familia de color (f33). */
export const COLOR_ALL = 'all'
export const COLOR_NONE = 'none'
export type NoteColorFilter = typeof COLOR_ALL | typeof COLOR_NONE | ColorFamily

export function isNoteSort(value: unknown): value is NoteSort {
  return (NOTE_SORTS as readonly unknown[]).includes(value)
}

/** Un filtro de color valido (`all`, `none` o una familia). Cualquier otra cosa, un hex incluido, cae a `all`. */
export function normalizeColorFilter(value: unknown): NoteColorFilter {
  if (value === COLOR_NONE) return COLOR_NONE
  return isColorFamily(value) ? value : COLOR_ALL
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
    if (color !== COLOR_ALL && color !== COLOR_NONE && (note.color === null || noteColorFamily(note.color) !== color)) return false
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

export interface FamilyCount {
  family: ColorFamily
  count: number
}

export interface ColorOptions {
  /** Familias presentes en las notas con su contador, en el orden de COLOR_FAMILIES. */
  families: FamilyCount[]
  /** Notas sin color. */
  uncolored: number
}

/** Familias presentes en las notas (con cuantas notas tiene cada una) y cuantas notas no tienen color. */
export function colorsPresent(notes: readonly Note[]): ColorOptions {
  const counts = new Map<ColorFamily, number>()
  let uncolored = 0
  for (const note of notes) {
    if (note.color === null) {
      uncolored++
      continue
    }
    const family = noteColorFamily(note.color)
    if (family !== null) counts.set(family, (counts.get(family) ?? 0) + 1)
  }
  const families: FamilyCount[] = []
  for (const family of COLOR_FAMILIES) {
    const count = counts.get(family)
    if (count !== undefined) families.push({ family, count })
  }
  return { families, uncolored }
}

/**
 * Opciones del filtro de color. Conserva visible la familia elegida aunque ya no tenga notas (se edito o borro la ultima), con
 * contador 0: asi el usuario puede quitarla. "Sin color" se muestra si hay notas sin color o esta elegido.
 */
export function colorChoices(notes: readonly Note[], selected: NoteColorFilter): ColorOptions & { showUncolored: boolean } {
  const found = colorsPresent(notes)
  const families: FamilyCount[] = []
  for (const family of COLOR_FAMILIES) {
    const hit = found.families.find((f) => f.family === family)
    if (hit !== undefined) families.push(hit)
    else if (selected === family) families.push({ family, count: 0 })
  }
  return { families, uncolored: found.uncolored, showUncolored: found.uncolored > 0 || selected === COLOR_NONE }
}

/** Cuantos filtros restringen la lista (busqueda, color y un orden distinto al manual). */
export function appliedNoteFilterCount(view: { search: string; color: NoteColorFilter; sort: NoteSort }): number {
  let count = 0
  if (searchWords(view.search).length > 0) count++
  if (normalizeColorFilter(view.color) !== COLOR_ALL) count++
  if (view.sort !== DEFAULT_NOTE_SORT) count++
  return count
}

export interface NoteCounter {
  /** `quota`: sin busqueda ni color, cuantas notas hay del cupo ("12/200"). `filtered`: cuantas pasan los filtros ("3 de 12"). */
  mode: 'quota' | 'filtered'
  n: number
  /** Denominador: el cupo (`quota`) o el total de notas (`filtered`). */
  of: number
}

/**
 * Contador unico de la barra. Sin busqueda ni color activos muestra el cupo (notas / maximo); con alguno activo muestra cuantas
 * notas pasan los filtros sobre el total. El orden no restringe la lista, asi que no cuenta como filtro aqui.
 */
export function noteCounter(view: { search: string; color: NoteColorFilter }, shown: number, total: number, max: number): NoteCounter {
  const filtering = searchWords(view.search).length > 0 || normalizeColorFilter(view.color) !== COLOR_ALL
  return filtering ? { mode: 'filtered', n: shown, of: total } : { mode: 'quota', n: total, of: max }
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
