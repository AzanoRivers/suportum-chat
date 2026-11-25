// Cliente REST del Buzon (/api/v1/direct-chats). Ninguna funcion lanza: cada una devuelve un resultado explicito
// `{ ok: true, ... } | { ok: false, code }` con el codigo de error del servidor (para resolverlo con i18n) o NETWORK_ERROR.
// Al terminar bien aplican el resultado al store, asi la lista y el punto del icono se actualizan sin esperar al socket.
import { apiClient, ApiError } from './api'
import type { DirectChat } from './inboxState'
import { inboxGate, useInboxStore } from '../store/inboxStore'

export type InboxResult = { ok: true; chat: DirectChat } | { ok: false; code: string }
export type InboxVoid = { ok: true } | { ok: false; code: string }

/** Persona que devuelve el buscador de usuarios (la usa el modal de "Iniciar chat directo"). */
export interface DirectSearchUser {
  id: string
  username: string
  role: 'client' | 'agent' | 'admin'
  banned: boolean
}
export type SearchUsersResult = { ok: true; users: DirectSearchUser[] } | { ok: false; code: string }

const BASE = '/api/v1/direct-chats'

function codeOf(err: unknown): string {
  return err instanceof ApiError ? err.code : 'NETWORK_ERROR'
}

async function chatRequest(run: () => Promise<{ chat: DirectChat }>): Promise<InboxResult> {
  try {
    const { chat } = await run()
    useInboxStore.getState().upsertChat(chat)
    return { ok: true, chat }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}

/**
 * Pide la lista completa. Una sola peticion en vuelo y la respuesta de una sesion anterior (reset) se descarta.
 * Con datos ya cargados el refresco es silencioso. Devuelve si se aplico.
 */
export function fetchInbox(): Promise<boolean> {
  return inboxGate.run(async (isCurrent) => {
    const store = useInboxStore.getState()
    store.startLoad()
    try {
      const data = await apiClient.get<{ chats: DirectChat[] }>(BASE)
      if (!isCurrent()) return false
      useInboxStore.getState().setChats(data.chats)
      return true
    } catch {
      if (!isCurrent()) return false
      useInboxStore.getState().setFailed()
      return false
    }
  })
}

/** Abre (o recupera) el chat con una persona. Solo staff: 201 si lo crea, 200 si ya existia. */
export function openDirectChat(targetUserId: string): Promise<InboxResult> {
  return chatRequest(() => apiClient.post<{ chat: DirectChat }>(BASE, { target_user_id: targetUserId }))
}

export function closeDirectChat(id: string): Promise<InboxResult> {
  return chatRequest(() => apiClient.post<{ chat: DirectChat }>(`${BASE}/${encodeURIComponent(id)}/close`, {}))
}

export function reopenDirectChat(id: string): Promise<InboxResult> {
  return chatRequest(() => apiClient.post<{ chat: DirectChat }>(`${BASE}/${encodeURIComponent(id)}/reopen`, {}))
}

/** Marca el chat como leido (unread_count 0). 409 DIRECT_HIDDEN si el usuario lo oculto. */
export function markDirectRead(id: string): Promise<InboxResult> {
  return chatRequest(() => apiClient.post<{ chat: DirectChat }>(`${BASE}/${encodeURIComponent(id)}/read`, {}))
}

/** Borrar para mi: oculta el chat solo para quien borra (idempotente, 204). */
export async function removeDirectChat(id: string): Promise<InboxVoid> {
  try {
    await apiClient.delete<void>(`${BASE}/${encodeURIComponent(id)}`)
    useInboxStore.getState().removeChat(id)
    return { ok: true }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}

/** Busca personas para iniciar un chat (solo staff, maximo 10). Lo usa la fase 2B. */
export async function searchDirectUsers(query: string): Promise<SearchUsersResult> {
  try {
    const data = await apiClient.get<{ users: DirectSearchUser[] }>(`${BASE}/search-users?q=${encodeURIComponent(query)}`)
    return { ok: true, users: data.users }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}
