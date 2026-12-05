import { create } from 'zustand'
import { beginLoad, loadFailed, loadSucceeded } from '../lib/listLoad.ts'
import { createFetchGate } from '../lib/requestSeq.ts'
import { applyOrder } from '../lib/noteOrder.ts'
import type { Note } from '../lib/notes.ts'

// Notas personales del usuario. SOLO en memoria: son privadas y nunca van a safeStorage ni a ningun almacenamiento. Aqui no hay
// red (vive en lib/notesApi.ts). Se descartan al cerrar sesion o cambiar de dueno (sessionReset). `epoch` cambia en cada
// reset para que un envio de orden en vuelo de una sesion anterior no toque la lista de la nueva.
interface NoteState {
  notes: Note[]
  isLoading: boolean
  hasLoaded: boolean
  failed: boolean
  /** Hay un envio de orden en vuelo: crear y borrar esperan (el servidor exige el conjunto exacto de ids). */
  ordering: boolean
  /** El ultimo reorden fallo y se revirtio: la lista muestra un aviso generico. */
  reorderFailed: boolean
  epoch: number
  startLoad: () => void
  setNotes: (notes: Note[]) => void
  setFailed: () => void
  /** Agrega la nota al final o reemplaza la existente por id. */
  upsertNote: (note: Note) => void
  removeNote: (id: string) => void
  /** Reordena la lista local segun estos ids (reorden optimista o vuelta atras). */
  applyIds: (ids: string[]) => void
  setOrdering: (ordering: boolean) => void
  setReorderFailed: (failed: boolean) => void
  reset: () => void
}

export const noteGate = createFetchGate()

// Estado de modulo que debe caer con el store (lib/notesApi lo registra: el store no puede importarlo sin ciclo).
const resetListeners: Array<() => void> = []
export function onNoteStoreReset(listener: () => void): void {
  resetListeners.push(listener)
}

export const useNoteStore = create<NoteState>((set) => ({
  notes: [],
  isLoading: false,
  hasLoaded: false,
  failed: false,
  ordering: false,
  reorderFailed: false,
  epoch: 0,

  startLoad: () => set((s) => beginLoad(s)),
  setNotes: (notes) => set({ notes, ...loadSucceeded() }),
  setFailed: () => set(loadFailed()),
  upsertNote: (note) =>
    set((s) => (s.notes.some((n) => n.id === note.id)
      ? { notes: s.notes.map((n) => (n.id === note.id ? note : n)) }
      : { notes: [...s.notes, note] })),
  removeNote: (id) => set((s) => ({ notes: s.notes.filter((n) => n.id !== id) })),
  applyIds: (ids) => set((s) => ({ notes: applyOrder(s.notes, ids) })),
  setOrdering: (ordering) => set({ ordering }),
  setReorderFailed: (failed) => set({ reorderFailed: failed }),
  reset: () => {
    noteGate.invalidate()
    for (const listener of resetListeners) listener()
    set((s) => ({
      notes: [], isLoading: false, hasLoaded: false, failed: false, ordering: false, reorderFailed: false, epoch: s.epoch + 1,
    }))
  },
}))
