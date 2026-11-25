// Logica pura de la lista del Buzon: filtrar por estado y no leidos, buscar y derivar lo que muestra la tarjeta.
// Mismo patron que lib/userView.ts. Sin React ni stores.
import { buildSearchText, filterBySearchIndex } from './searchText.ts'
import { unreadOf, type DirectChat } from './inboxState.ts'

export type InboxStatusFilter = 'all' | 'open' | 'closed'

export interface InboxFilters {
  status: InboxStatusFilter
  /** Solo los chats con mensajes sin leer. */
  onlyUnread: boolean
}

export const INBOX_STATUS_FILTERS: readonly InboxStatusFilter[] = ['all', 'open', 'closed']

export const DEFAULT_INBOX_FILTERS: Readonly<InboxFilters> = { status: 'all', onlyUnread: false }

type FilterableChat = Pick<DirectChat, 'status' | 'unread_count'>

/** Aplica los dos filtros a la vez. No muta el arreglo recibido. */
export function filterChats<T extends FilterableChat>(chats: readonly T[], filters: InboxFilters): T[] {
  return chats.filter((c) => {
    if (filters.status !== 'all' && c.status !== filters.status) return false
    if (filters.onlyUnread && unreadOf(c) === 0) return false
    return true
  })
}

/** Cuantos chats tienen mensajes sin leer (contador del filtro de no leidos). */
export function countUnreadChats(chats: readonly Pick<DirectChat, 'unread_count'>[]): number {
  return chats.reduce((n, c) => (unreadOf(c) > 0 ? n + 1 : n), 0)
}

/** Cuantos filtros restringen la lista: estado distinto de todos y solo no leidos. */
export function appliedInboxFilterCount(filters: InboxFilters): number {
  return (filters.status !== 'all' ? 1 : 0) + (filters.onlyUnread ? 1 : 0)
}

type SearchableChat = Pick<DirectChat, 'last_message_preview'> & { other: Pick<DirectChat['other'], 'username'> }

/** Texto buscable de un chat: usuario del otro y vista previa del ultimo mensaje. */
export function inboxSearchText(chat: SearchableChat): string {
  return buildSearchText([chat.other.username, chat.last_message_preview])
}

/** Indice paralelo a la lista: un texto buscable por chat. Se recalcula solo cuando cambia la lista. */
export function buildInboxSearchIndex(chats: readonly SearchableChat[]): string[] {
  return chats.map(inboxSearchText)
}

/** Busqueda por todas las palabras (AND) sobre un indice ya calculado. Cadena vacia = sin filtro. */
export function searchChats<T>(chats: readonly T[], index: readonly string[], query: unknown): readonly T[] {
  return filterBySearchIndex(chats, index, query)
}

/** Que muestra la vista previa de la tarjeta: el texto, el rotulo de imagen o nada. */
export type PreviewKind = 'text' | 'image' | 'none'

export function previewKind(chat: Pick<DirectChat, 'last_message_preview' | 'last_message_type' | 'last_message_at'>): PreviewKind {
  if (chat.last_message_preview) return 'text'
  if (chat.last_message_type === 'image' || chat.last_message_type === 'text+image') return 'image'
  return 'none'
}

/** El ultimo mensaje es de quien mira (prefijo "Tu:"). Los simulados (`sim:...`) nunca lo son. */
export function isOwnLastMessage(chat: Pick<DirectChat, 'last_message_sender_id'>, userId: string | null | undefined): boolean {
  return Boolean(userId) && chat.last_message_sender_id === userId
}

/** Aviso suave sobre el otro participante: desactivado (no puede recibir) o bloqueado. Desactivado manda. */
export type OtherNotice = 'inactive' | 'banned' | null

export function otherNotice(other: Pick<DirectChat['other'], 'is_active' | 'banned'>): OtherNotice {
  if (!other.is_active) return 'inactive'
  return other.banned ? 'banned' : null
}
