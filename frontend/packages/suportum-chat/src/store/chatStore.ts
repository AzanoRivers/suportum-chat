import { create } from 'zustand'

export interface Message {
  id: string
  room_id: string
  user_id: string
  username: string
  role?: string
  content: string
  /** 'system' = marca de cambio de estado del chat (content es el codigo del estado). */
  content_type?: string
  created_at: string
  attachment?: {
    url: string
    width: number
    height: number
    size_bytes: number
  }
}

interface ChatState {
  messagesByRoom: Record<string, Message[]>
  typingByRoom: Record<string, string[]>
  // Hay mensajes mas viejos en el servidor que aun no se cargaron.
  hasMoreByRoom: Record<string, boolean>
  loadingMoreByRoom: Record<string, boolean>
  addMessage: (roomId: string, msg: Message) => void
  setHistory: (roomId: string, msgs: Message[], hasMore: boolean) => void
  prependHistory: (roomId: string, msgs: Message[], hasMore: boolean) => void
  setLoadingMore: (roomId: string, loading: boolean) => void
  setTyping: (roomId: string, username: string, active: boolean) => void
  removeMessage: (roomId: string, messageId: string) => void
  clearRoom: (roomId: string) => void
  /** Descarta todos los rooms (cambio de usuario o logout). */
  reset: () => void
}

export const useChatStore = create<ChatState>((set) => ({
  messagesByRoom: {},
  typingByRoom: {},
  hasMoreByRoom: {},
  loadingMoreByRoom: {},

  addMessage: (roomId, msg) =>
    set((state) => {
      const existing = state.messagesByRoom[roomId] ?? []
      if (existing.some((m) => m.id === msg.id)) return state
      return {
        messagesByRoom: {
          ...state.messagesByRoom,
          [roomId]: [...existing, msg],
        },
      }
    }),

  setHistory: (roomId, msgs, hasMore) =>
    set((state) => ({
      messagesByRoom: {
        ...state.messagesByRoom,
        [roomId]: msgs,
      },
      hasMoreByRoom: { ...state.hasMoreByRoom, [roomId]: hasMore },
      loadingMoreByRoom: { ...state.loadingMoreByRoom, [roomId]: false },
    })),

  prependHistory: (roomId, msgs, hasMore) =>
    set((state) => {
      const existing = state.messagesByRoom[roomId] ?? []
      const known = new Set(existing.map((m) => m.id))
      const older = msgs.filter((m) => !known.has(m.id))
      return {
        messagesByRoom: {
          ...state.messagesByRoom,
          [roomId]: [...older, ...existing],
        },
        hasMoreByRoom: { ...state.hasMoreByRoom, [roomId]: hasMore },
        loadingMoreByRoom: { ...state.loadingMoreByRoom, [roomId]: false },
      }
    }),

  setLoadingMore: (roomId, loading) =>
    set((state) => ({
      loadingMoreByRoom: { ...state.loadingMoreByRoom, [roomId]: loading },
    })),

  setTyping: (roomId, username, active) =>
    set((state) => {
      const current = state.typingByRoom[roomId] ?? []
      const updated = active
        ? current.includes(username)
          ? current
          : [...current, username]
        : current.filter((u) => u !== username)
      return {
        typingByRoom: {
          ...state.typingByRoom,
          [roomId]: updated,
        },
      }
    }),

  removeMessage: (roomId, messageId) =>
    set((state) => ({
      messagesByRoom: {
        ...state.messagesByRoom,
        [roomId]: (state.messagesByRoom[roomId] ?? []).filter((m) => m.id !== messageId),
      },
    })),

  reset: () =>
    set({ messagesByRoom: {}, typingByRoom: {}, hasMoreByRoom: {}, loadingMoreByRoom: {} }),

  clearRoom: (roomId) =>
    set((state) => {
      const newMessages = { ...state.messagesByRoom }
      const newTyping = { ...state.typingByRoom }
      const newHasMore = { ...state.hasMoreByRoom }
      const newLoadingMore = { ...state.loadingMoreByRoom }
      delete newMessages[roomId]
      delete newTyping[roomId]
      delete newHasMore[roomId]
      delete newLoadingMore[roomId]
      return {
        messagesByRoom: newMessages,
        typingByRoom: newTyping,
        hasMoreByRoom: newHasMore,
        loadingMoreByRoom: newLoadingMore,
      }
    }),
}))
