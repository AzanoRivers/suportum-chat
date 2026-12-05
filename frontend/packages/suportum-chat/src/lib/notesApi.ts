// Cliente REST de las notas personales (/api/v1/notes, cualquier rol). Ninguna funcion lanza: cada una devuelve un resultado
// explicito con el codigo de error del servidor (para resolverlo con i18n) o NETWORK_ERROR. Las notas solo viven en el store
// en memoria. El reorden es optimista: la lista cambia al soltar y se envia `PUT /notes/order` con la lista completa de ids
// por una cola de un solo envio en vuelo; si falla se vuelve al ultimo orden aceptado por el servidor.
import { apiClient, ApiError } from './api'
import { createOrderQueue, moveIndex, type OrderSendResult } from './noteOrder'
import { reorderWithinPage } from './noteView'
import { parseNote, parseNotes, type Note } from './notes'
import { noteGate, onNoteStoreReset, useNoteStore } from '../store/noteStore'

export type NoteResult = { ok: true; note: Note } | { ok: false; code: string }
export type NoteVoidResult = { ok: true } | { ok: false; code: string }

const BASE = '/api/v1/notes'

function codeOf(err: unknown): string {
  return err instanceof ApiError ? err.code : 'NETWORK_ERROR'
}

// Ultimo orden que el servidor acepto: a el se vuelve si un envio falla.
let confirmedIds: string[] = []

function confirmFromStore(): void {
  confirmedIds = useNoteStore.getState().notes.map((n) => n.id)
}

/** Pide la lista (una sola peticion en vuelo; refresco silencioso con datos ya cargados). Devuelve si se aplico. */
export function fetchNotes(): Promise<boolean> {
  return noteGate.run(async (isCurrent) => {
    useNoteStore.getState().startLoad()
    try {
      const data = await apiClient.get<unknown>(BASE)
      if (!isCurrent()) return false
      useNoteStore.getState().setNotes(parseNotes(data))
      confirmFromStore()
      return true
    } catch {
      if (!isCurrent()) return false
      useNoteStore.getState().setFailed()
      return false
    }
  })
}

function readNote(res: unknown): Note | null {
  const record = res !== null && typeof res === 'object' ? (res as Record<string, unknown>) : {}
  return parseNote(record.note ?? record)
}

export async function createNote(title: string, body: string, color: string | null = null): Promise<NoteResult> {
  try {
    // Sin color se omite el campo (ausente y null significan lo mismo para el servidor).
    const note = readNote(await apiClient.post<unknown>(BASE, { title, body, ...(color !== null ? { color } : {}) }))
    if (!note) return { ok: false, code: 'INTERNAL_ERROR' }
    useNoteStore.getState().upsertNote(note)
    confirmedIds = [...confirmedIds.filter((id) => id !== note.id), note.id]
    return { ok: true, note }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}

/**
 * Guarda los cambios de una nota. Optimista: la tarjeta cambia al instante (titulo, texto y color) y, si el servidor rechaza el
 * cambio, vuelve a como estaba y el llamador muestra el error. `color: null` quita el color (se envia explicito en el PATCH).
 */
export async function updateNote(id: string, title: string, body: string, color: string | null = null): Promise<NoteResult> {
  const store = useNoteStore.getState()
  const previous = store.notes.find((n) => n.id === id)
  if (previous) store.upsertNote({ ...previous, title, body, color })
  try {
    const res = await apiClient.patch<unknown>(`${BASE}/${encodeURIComponent(id)}`, { title, body, color })
    const note = readNote(res) ?? (previous ? { ...previous, title, body, color } : null)
    if (!note) {
      if (previous) useNoteStore.getState().upsertNote(previous)
      return { ok: false, code: 'INTERNAL_ERROR' }
    }
    useNoteStore.getState().upsertNote(note)
    return { ok: true, note }
  } catch (err) {
    // Vuelta atras solo si la nota sigue existiendo en la misma sesion (no se borro ni se cerro sesion mientras tanto).
    if (previous && useNoteStore.getState().notes.some((n) => n.id === id)) useNoteStore.getState().upsertNote(previous)
    return { ok: false, code: codeOf(err) }
  }
}

export async function deleteNote(id: string): Promise<NoteVoidResult> {
  try {
    await apiClient.delete<void>(`${BASE}/${encodeURIComponent(id)}`)
    useNoteStore.getState().removeNote(id)
    confirmedIds = confirmedIds.filter((x) => x !== id)
    return { ok: true }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}

let pushEpoch = 0

// Al cerrar sesion o cambiar de dueno no debe sobrevivir el ultimo orden aceptado ni la marca de envio de la sesion anterior.
onNoteStoreReset(() => {
  confirmedIds = []
  pushEpoch = 0
})

const orderQueue = createOrderQueue(
  async (ids): Promise<OrderSendResult> => {
    try {
      await apiClient.put<unknown>(`${BASE}/order`, { ids })
      // Si la sesion cambio mientras viajaba, no se toca el estado de la nueva.
      if (pushEpoch === useNoteStore.getState().epoch) confirmedIds = ids
      return { ok: true }
    } catch (err) {
      return { ok: false, code: codeOf(err) }
    }
  },
  () => {
    const store = useNoteStore.getState()
    if (pushEpoch !== store.epoch) return
    // Vuelta atras al ultimo orden aceptado y aviso generico.
    store.applyIds(confirmedIds)
    store.setReorderFailed(true)
  },
  (busy) => {
    const store = useNoteStore.getState()
    if (pushEpoch === store.epoch) store.setOrdering(busy)
  },
)

/** Aplica un orden nuevo al instante y encola su envio (un solo envio en vuelo, solo viaja el ultimo estado). */
function commitOrder(ids: string[]): void {
  const store = useNoteStore.getState()
  store.applyIds(ids)
  store.setReorderFailed(false)
  pushEpoch = store.epoch
  void orderQueue.push(ids)
}

/**
 * Mueve la nota de `from` a `to`: cambia la lista al instante y encola el envio del orden completo. Un movimiento nuevo con
 * otro en vuelo reemplaza lo encolado (solo viaja el ultimo estado). Devuelve el id movido o null si no hubo cambio.
 */
export function moveNote(from: number, to: number): string | null {
  const notes = useNoteStore.getState().notes
  if (from < 0 || from >= notes.length) return null
  const target = Math.max(0, Math.min(notes.length - 1, to))
  if (target === from) return null
  commitOrder(moveIndex(notes, from, target).map((n) => n.id))
  return notes[from].id
}

/**
 * Mueve una nota dentro de la pagina visible (indices relativos a la pagina, vista en orden manual y sin filtros): solo se
 * reubican entre si las notas de esa pagina y el orden global del resto no cambia. Devuelve el id movido o null si no hubo cambio.
 */
export function moveNoteInPage(page: number, pageSize: number, from: number, to: number): string | null {
  const notes = useNoteStore.getState().notes
  const next = reorderWithinPage(notes.map((n) => n.id), page, pageSize, from, to)
  if (next === null) return null
  const movedId = notes[(Math.max(1, Math.floor(page) || 1) - 1) * pageSize + from]?.id ?? null
  commitOrder(next)
  return movedId
}
