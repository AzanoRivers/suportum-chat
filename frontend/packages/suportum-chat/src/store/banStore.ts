import { create } from 'zustand'

// Bloqueo del usuario actual (/ban). Solo en memoria: la fuente de verdad es el servidor, que
// vuelve a informarlo al conectar (evento `ban:state`) y en vivo cuando un admin lo cambia.
interface BanState {
  banned: boolean
  /** Fecha ISO en que vence el bloqueo, o null si es permanente (o no hay bloqueo). */
  until: string | null
  setBan: (banned: boolean, until: string | null) => void
  reset: () => void
}

export const useBanStore = create<BanState>((set) => ({
  banned: false,
  until: null,
  setBan: (banned, until) => set({ banned, until: banned ? until : null }),
  reset: () => set({ banned: false, until: null }),
}))
