import { create } from 'zustand'
import { withDraft, withoutDraft, type Drafts } from '../lib/drafts.ts'

// Borradores del campo de texto, uno por sala. Solo en memoria (nada en localStorage): sobreviven a cambiar de
// sala, ticket o rol y a cerrar y volver a abrir el chat; se descartan al enviar y al cerrar sesion.
interface DraftState {
  drafts: Drafts
  setDraft: (roomId: string, value: string) => void
  clearDraft: (roomId: string) => void
  reset: () => void
}

export const useDraftStore = create<DraftState>((set) => ({
  drafts: {},
  setDraft: (roomId, value) => set((s) => {
    const drafts = withDraft(s.drafts, roomId, value)
    return drafts === s.drafts ? s : { drafts }
  }),
  clearDraft: (roomId) => set((s) => {
    const drafts = withoutDraft(s.drafts, roomId)
    return drafts === s.drafts ? s : { drafts }
  }),
  reset: () => set({ drafts: {} }),
}))
