// Cliente REST de las notas personales (/api/v1/notes, cualquier rol). Ninguna funcion lanza: cada una devuelve un resultado
// explicito con el codigo de error del servidor (para resolverlo con i18n) o NETWORK_ERROR. Las notas solo viven en el store
// en memoria. El reorden es optimista: la lista cambia al soltar y se envia `PUT /notes/order` con la lista completa de ids
// por una cola de un solo envio en vuelo; si falla se vuelve al ultimo orden aceptado por el servidor.
import { apiClient, ApiError } from './api'
import { createOrderQueue, moveIndex, type OrderSendResult } from './noteOrder'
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

export async function createNote(title: string, body: string): Promise<NoteResult> {
  try {
    const note = readNote(await apiClient.post<unknown>(BASE, { title, body }))
    if (!note) return { ok: false, code: 'INTERNAL_ERROR' }
    useNoteStore.getState().upsertNote(note)
    confirmedIds = [...confirmedIds.filter((id) => id !== note.id), note.id]
    return { ok: true, note }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}

export async function updateNote(id: string, title: string, body: string): Promise<NoteResult> {
  try {
    const res = await apiClient.patch<unknown>(`${BASE}/${encodeURIComponent(id)}`, { title, body })
    const current = useNoteStore.getState().notes.find((n) => n.id === id)
    const note = readNote(res) ?? (current ? { ...current, title, body } : null)
    if (!note) return { ok: false, code: 'INTERNAL_ERROR' }
    useNoteStore.getState().upsertNote(note)
    return { ok: true, note }
  } catch (err) {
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

/**
 * Mueve la nota de `from` a `to`: cambia la lista al instante y encola el envio del orden completo. Un movimiento nuevo con
 * otro en vuelo reemplaza lo encolado (solo viaja el ultimo estado). Devuelve el id movido o null si no hubo cambio.
 */
export function moveNote(from: number, to: number): string | null {
  const store = useNoteStore.getState()
  const notes = store.notes
  if (from < 0 || from >= notes.length) return null
  const target = Math.max(0, Math.min(notes.length - 1, to))
  if (target === from) return null
  const next = moveIndex(notes, from, target)
  store.applyIds(next.map((n) => n.id))
  store.setReorderFailed(false)
  pushEpoch = store.epoch
  void orderQueue.push(next.map((n) => n.id))
  return notes[from].id
}
