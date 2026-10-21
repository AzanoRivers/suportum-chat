import { create } from 'zustand'

// Mensajes sin leer por sala (solo en memoria: el servidor no guarda quien leyo que).
// Alimenta los puntos de aviso del icono de Soporte y de las tarjetas de chat.
interface NotificationState {
  /** Salas con mensajes que el usuario aun no vio, por id de sala ("ticket:{id}"). */
  unreadRooms: Record<string, true>
  /** Hay avisos que el usuario aun no vio desde el escritorio: punto en el icono de Soporte. */
  supportIconDot: boolean
  /** Sala que el usuario esta mirando ahora (chat montado), o null. */
  activeRoomId: string | null
  /** La app Soporte esta abierta: sus tarjetas ya muestran los avisos, el icono no los repite. */
  supportOpen: boolean
  addUnread: (roomId: string) => void
  markRead: (roomId: string) => void
  setActiveRoom: (roomId: string | null) => void
  setSupportOpen: (open: boolean) => void
  reset: () => void
}

const EMPTY = { unreadRooms: {}, supportIconDot: false, activeRoomId: null, supportOpen: false }

export const useNotificationStore = create<NotificationState>((set) => ({
  ...EMPTY,
  addUnread: (roomId) =>
    set((s) => ({
      unreadRooms: { ...s.unreadRooms, [roomId]: true as const },
      supportIconDot: s.supportIconDot || !s.supportOpen,
    })),
  markRead: (roomId) =>
    set((s) => {
      if (!s.unreadRooms[roomId]) return s
      const rest = { ...s.unreadRooms }
      delete rest[roomId]
      return { unreadRooms: rest }
    }),
  setActiveRoom: (roomId) => set({ activeRoomId: roomId }),
  // Abrir Soporte quita el punto del icono; las tarjetas conservan el suyo hasta abrir cada chat.
  setSupportOpen: (open) => set((s) => ({ supportOpen: open, supportIconDot: open ? false : s.supportIconDot })),
  reset: () => set(EMPTY),
}))
