import { create } from 'zustand'

// Clave vigente del proyecto tras regenerarla desde Ajustes. Solo en memoria (nunca se persiste): el integrador sigue pasando
// la clave vieja por props, y esta tiene prioridad hasta cerrar sesion (ver lib/socketKey resolveApiKey).
interface ActiveKeyState {
  override: string | null
  setOverride: (key: string) => void
  reset: () => void
}

export const useActiveKeyStore = create<ActiveKeyState>((set) => ({
  override: null,
  setOverride: (key) => set({ override: key }),
  reset: () => set({ override: null }),
}))
