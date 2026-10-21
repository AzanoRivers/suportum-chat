import { create } from 'zustand'

interface WidgetState {
  isOpen: boolean
  isExpanded: boolean
  isMinimized: boolean
  /** Llegaron mensajes mientras el widget estaba minimizado. Se limpia al abrir, restaurar o cerrar. */
  hasNewMessages: boolean
  markNewMessages: () => void
  open: () => void
  close: () => void
  expand: () => void
  collapse: () => void
  minimize: () => void
  restore: () => void
}

export const useWidgetStore = create<WidgetState>((set) => ({
  isOpen: false,
  isExpanded: false,
  isMinimized: false,
  hasNewMessages: false,
  markNewMessages: () => set({ hasNewMessages: true }),
  open: () => set({ isOpen: true, isMinimized: false, hasNewMessages: false }),
  close: () => set({ isOpen: false, isMinimized: false, hasNewMessages: false }),
  expand: () => set({ isExpanded: true }),
  collapse: () => set({ isExpanded: false }),
  minimize: () => set({ isMinimized: true }),
  restore: () => set({ isMinimized: false, hasNewMessages: false }),
}))
