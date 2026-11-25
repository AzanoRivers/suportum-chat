import { create } from 'zustand'
import { beginLoad, loadFailed, loadSucceeded } from '../lib/listLoad.ts'
import { createFetchGate } from '../lib/requestSeq.ts'
import { hasUnread, removeChat, upsertChat, type DirectChat } from '../lib/inboxState.ts'

export type { DirectChat, DirectOther } from '../lib/inboxState.ts'

// Chats directos del usuario (Buzon). Los datos vienen de GET /api/v1/direct-chats y se mantienen al dia con
// direct:updated y direct:removed (hooks/useDirectSync). Los no leidos viven en cada chat (unread_count, los guarda el
// servidor): el punto del icono se DERIVA de ellos, no es estado aparte. Aqui no hay red: la peticion vive en
// lib/inboxApi.ts, que usa `inboxGate` para tener una sola en vuelo y descartar respuestas de una sesion anterior.
interface InboxState {
  chats: DirectChat[]
  isLoading: boolean
  hasLoaded: boolean
  failed: boolean
  /** Empieza una carga: con datos ya cargados es silenciosa (no parpadea). */
  startLoad: () => void
  /** Reemplaza todos los chats con la lista del servidor. */
  setChats: (chats: DirectChat[]) => void
  setFailed: () => void
  /** direct:updated o respuesta de una accion: reemplaza el chat o lo agrega. */
  upsertChat: (chat: DirectChat) => void
  /** direct:removed o borrado propio: lo quita. */
  removeChat: (id: string) => void
  /** Descarta todo (cambio de sesion) e invalida lo que esta en vuelo. */
  reset: () => void
}

export const inboxGate = createFetchGate()

export const useInboxStore = create<InboxState>((set) => ({
  chats: [],
  isLoading: false,
  hasLoaded: false,
  failed: false,

  startLoad: () => set((s) => beginLoad(s)),
  setChats: (chats) => set({ chats, ...loadSucceeded() }),
  setFailed: () => set(loadFailed()),
  upsertChat: (chat) => set((s) => ({ chats: upsertChat(s.chats, chat) })),
  removeChat: (id) => set((s) => {
    const chats = removeChat(s.chats, id)
    return chats === s.chats ? s : { chats: [...chats] }
  }),
  reset: () => {
    inboxGate.invalidate()
    set({ chats: [], isLoading: false, hasLoaded: false, failed: false })
  },
}))

/** Selector del punto del icono del Buzon: algun chat tiene mensajes sin leer. */
export const selectInboxDot = (s: { chats: readonly Pick<DirectChat, 'unread_count'>[] }): boolean => hasUnread(s.chats)
