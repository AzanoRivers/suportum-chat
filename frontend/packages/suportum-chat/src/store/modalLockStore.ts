import { create } from 'zustand'

// Cuantos dialogos modales estan abiertos. Mientras haya alguno, WidgetShell deja inertes los paneles de debajo (sin
// foco, clics ni lectores de pantalla), la misma tecnica que el aviso de sesion vencida. Cuenta (no booleano) por si dos
// dialogos se solapan un instante al cambiar de uno a otro.
interface ModalLockState {
  count: number
  acquire: () => void
  release: () => void
}

export const useModalLockStore = create<ModalLockState>((set) => ({
  count: 0,
  acquire: () => set((s) => ({ count: s.count + 1 })),
  release: () => set((s) => ({ count: Math.max(0, s.count - 1) })),
}))

/** True si hay un dialogo modal abierto. */
export const selectModalOpen = (s: ModalLockState): boolean => s.count > 0
