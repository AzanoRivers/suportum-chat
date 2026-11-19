import { create } from 'zustand'

// Mensajes sin leer por sala (solo en memoria: el servidor no guarda quien leyo que).
// Alimenta los puntos de aviso del icono de Soporte y de las tarjetas de chat.
interface NotificationState {
  /** Salas con mensajes que el usuario aun no vio, por id de sala ("ticket:{id}"). */
  unreadRooms: Record<string, true>
  /** Hay avisos que el usuario aun no vio desde el escritorio: punto en el icono de Soporte. */
  supportIconDot: boolean
  /** Mensajes del chat General sin ver desde el escritorio: punto en el icono de Chat general. */
  generalIconDot: boolean
  /** Mensajes de chats directos sin ver: punto en el icono de Usuarios (desde ahi se abren los directos). */
  usersIconDot: boolean
  /** Sala que el usuario esta mirando ahora (chat montado), o null. */
  activeRoomId: string | null
  /** La app Usuarios esta abierta: sus filas ya muestran los avisos, el icono no los repite. */
  usersOpen: boolean
  /** La app Soporte esta abierta: sus tarjetas ya muestran los avisos, el icono no los repite. */
  supportOpen: boolean
  addUnread: (roomId: string) => void
  /** Llego un aviso de mensaje: se cuenta como sin leer salvo que el usuario ya este viendo esa sala. Devuelve si se conto. */
  notifyIncoming: (roomId: string) => boolean
  markRead: (roomId: string) => void
  setActiveRoom: (roomId: string | null) => void
  setSupportOpen: (open: boolean) => void
  setUsersOpen: (open: boolean) => void
  reset: () => void
}

// Sala del chat general: su aviso va al icono de Chat general, no al de Soporte.
export const GENERAL_ROOM_ID = 'general'
const DIRECT_ROOM_PREFIX = 'direct:'

const EMPTY = { unreadRooms: {}, supportIconDot: false, generalIconDot: false, usersIconDot: false, usersOpen: false, activeRoomId: null, supportOpen: false }

export const useNotificationStore = create<NotificationState>((set, get) => ({
  ...EMPTY,
  notifyIncoming: (roomId) => {
    if (get().activeRoomId === roomId) return false
    get().addUnread(roomId)
    return true
  },
  addUnread: (roomId) =>
    set((s) => ({
      unreadRooms: { ...s.unreadRooms, [roomId]: true as const },
      ...(roomId === GENERAL_ROOM_ID
        ? { generalIconDot: true }
        : roomId.startsWith(DIRECT_ROOM_PREFIX)
        // Un directo no tiene tarjeta en Soporte: se avisa donde se abre, en Usuarios.
        ? { usersIconDot: s.usersIconDot || !s.usersOpen }
        : { supportIconDot: s.supportIconDot || !s.supportOpen }),
    })),
  markRead: (roomId) =>
    set((s) => {
      if (!s.unreadRooms[roomId]) return s
      const rest = { ...s.unreadRooms }
      delete rest[roomId]
      // Abrir el chat general quita el punto de su icono.
      return roomId === GENERAL_ROOM_ID
        ? { unreadRooms: rest, generalIconDot: false }
        : { unreadRooms: rest }
    }),
  setActiveRoom: (roomId) => set({ activeRoomId: roomId }),
  // Abrir Soporte quita el punto del icono; las tarjetas conservan el suyo hasta abrir cada chat.
  setSupportOpen: (open) => set((s) => ({ supportOpen: open, supportIconDot: open ? false : s.supportIconDot })),
  setUsersOpen: (open) => set((s) => ({ usersOpen: open, usersIconDot: open ? false : s.usersIconDot })),
  reset: () => set(EMPTY),
}))
