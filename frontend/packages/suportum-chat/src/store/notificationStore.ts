import { create } from 'zustand'

// Mensajes sin leer por sala (solo en memoria) de General y Soporte. Alimenta los puntos de aviso del icono de Soporte
// y de las tarjetas de chat. Los chats directos NO pasan por aqui: sus no leidos los guarda el servidor y viven en
// inboxStore (unread_count), de donde se deriva el punto del icono del Buzon.
interface NotificationState {
  /** Salas de General y Soporte con mensajes que el usuario aun no vio, por id de sala ("ticket:{id}"). */
  unreadRooms: Record<string, true>
  /** Hay avisos que el usuario aun no vio desde el escritorio: punto en el icono de Soporte. */
  supportIconDot: boolean
  /** Mensajes del chat General sin ver desde el escritorio: punto en el icono de Chat general. */
  generalIconDot: boolean
  /** Sala que el usuario esta mirando ahora (chat montado), o null. */
  activeRoomId: string | null
  /** La app Soporte esta abierta: sus tarjetas ya muestran los avisos, el icono no los repite. */
  supportOpen: boolean
  addUnread: (roomId: string) => void
  /**
   * Llego un aviso de mensaje: se cuenta salvo que el usuario ya este viendo esa sala. Devuelve si se conto (suena y marca
   * la barra minimizada). Un directo se cuenta pero no se guarda aqui: su no leido llega por direct:updated.
   */
  notifyIncoming: (roomId: string) => boolean
  markRead: (roomId: string) => void
  setActiveRoom: (roomId: string | null) => void
  setSupportOpen: (open: boolean) => void
  reset: () => void
}

// Sala del chat general: su aviso va al icono de Chat general, no al de Soporte.
export const GENERAL_ROOM_ID = 'general'
const DIRECT_ROOM_PREFIX = 'direct:'

const EMPTY = { unreadRooms: {}, supportIconDot: false, generalIconDot: false, activeRoomId: null, supportOpen: false }

export const useNotificationStore = create<NotificationState>((set, get) => ({
  ...EMPTY,
  notifyIncoming: (roomId) => {
    if (get().activeRoomId === roomId) return false
    if (!roomId.startsWith(DIRECT_ROOM_PREFIX)) get().addUnread(roomId)
    return true
  },
  addUnread: (roomId) => {
    // Los directos los lleva el Buzon (inboxStore): aqui no se registran.
    if (roomId.startsWith(DIRECT_ROOM_PREFIX)) return
    set((s) => ({
      unreadRooms: { ...s.unreadRooms, [roomId]: true as const },
      ...(roomId === GENERAL_ROOM_ID
        ? { generalIconDot: true }
        : { supportIconDot: s.supportIconDot || !s.supportOpen }),
    }))
  },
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
  reset: () => set(EMPTY),
}))
