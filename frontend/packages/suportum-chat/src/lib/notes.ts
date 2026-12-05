// Logica pura de las notas personales: lectura defensiva de la API, validacion de titulo y cuerpo, extracto de la tarjeta y
// contadores. Texto plano siempre: nada se interpreta como HTML. Ninguna funcion lanza. Sin textos (i18n fuera).

import { normalizeHex } from './noteColor.ts'

export const NOTE_TITLE_MAX = 100
export const NOTE_BODY_MAX = 5000
export const MAX_NOTES = 200
/** Fraccion del limite a partir de la cual el contador se destaca. */
export const COUNTER_WARN_RATIO = 0.9
/** Largo maximo del extracto que se pinta en la tarjeta (el CSS recorta ademas a unas lineas). */
export const EXCERPT_MAX_CHARS = 140

export interface Note {
  id: string
  title: string
  body: string
  position: number
  /** Color de la nota (`#rrggbb` en minusculas) o null si no tiene (las notas viejas). */
  color: string | null
  createdAt: string
  updatedAt: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** Una nota de la API (snake_case), o null si no trae un id y un titulo validos. */
export function parseNote(raw: unknown): Note | null {
  const r = asRecord(raw)
  if (!r) return null
  const id = typeof r.id === 'string' ? r.id : ''
  const title = typeof r.title === 'string' ? r.title : ''
  if (id === '' || title === '') return null
  return {
    id,
    title,
    body: typeof r.body === 'string' ? r.body : '',
    position: typeof r.position === 'number' && Number.isFinite(r.position) ? r.position : 0,
    // Cualquier cosa que no sea un `#rrggbb` valido se ignora (la nota queda sin color): nunca llega CSS crudo a un estilo.
    color: normalizeHex(r.color),
    createdAt: typeof r.created_at === 'string' ? r.created_at : '',
    updatedAt: typeof r.updated_at === 'string' ? r.updated_at : '',
  }
}

/** Lista de la respuesta (`{ notes: [...] }` o un arreglo), descartando entradas invalidas y repetidas, ordenada por position. */
export function parseNotes(data: unknown): Note[] {
  const root = asRecord(data)
  const list = Array.isArray(data) ? data : root && Array.isArray(root.notes) ? root.notes : []
  const seen = new Set<string>()
  const notes: Note[] = []
  for (const raw of list) {
    const note = parseNote(raw)
    if (note && !seen.has(note.id)) {
      seen.add(note.id)
      notes.push(note)
    }
  }
  // sort estable: las notas con la misma position conservan el orden en que llegaron
  return notes.map((n, i) => ({ n, i })).sort((a, b) => a.n.position - b.n.position || a.i - b.i).map((x) => x.n)
}

export type NoteValidation =
  | { ok: true; title: string; body: string }
  | { ok: false; code: 'TITLE_REQUIRED' | 'TITLE_TOO_LONG' | 'BODY_TOO_LONG' }

/** Valida lo que escribe el usuario: titulo de 1 a 100 (sin espacios sobrantes) y cuerpo de hasta 5000. */
export function validateNote(title: string, body: string): NoteValidation {
  const cleanTitle = title.trim()
  if (cleanTitle === '') return { ok: false, code: 'TITLE_REQUIRED' }
  if (cleanTitle.length > NOTE_TITLE_MAX) return { ok: false, code: 'TITLE_TOO_LONG' }
  if (body.length > NOTE_BODY_MAX) return { ok: false, code: 'BODY_TOO_LONG' }
  return { ok: true, title: cleanTitle, body }
}

/** Extracto del cuerpo para la tarjeta: espacios colapsados, recortado con puntos suspensivos. Vacio si no hay cuerpo. */
export function excerpt(body: string, max: number = EXCERPT_MAX_CHARS): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, max).trimEnd()}...`
}

/** El contador de caracteres debe destacarse (cerca o por encima del limite). */
export function counterWarn(length: number, max: number): boolean {
  return length >= Math.floor(max * COUNTER_WARN_RATIO)
}

/** Aun se pueden crear notas (maximo 200 por cuenta). */
export function canCreateNote(count: number): boolean {
  return count < MAX_NOTES
}

/** Posicion visible (1 a n) de una nota para el aviso del lector de pantalla. */
export function positionLabel(index: number, total: number): { position: number; total: number } {
  return { position: Math.max(1, Math.min(total, index + 1)), total }
}
