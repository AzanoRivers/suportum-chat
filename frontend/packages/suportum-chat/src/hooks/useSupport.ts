import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useSupportStore } from '../store/supportStore'
import type { Ticket } from '../store/ticketStore'
import { ApiError, apiClient } from '../lib/api'
import { useSocket } from './useSocket'

export type CreateChatResult =
  | { ok: true; ticket: Ticket }
  | { ok: false; code: string }

/**
 * Chats de Soporte del usuario: lista, estado en vivo (ticket:updated llega a su sala
 * personal user:{id}) y creacion. El chat se crea al enviar el primer mensaje.
 */
export function useSupport(apiKey: string) {
  const socket = useSocket(apiKey)
  const userId = useAuthStore((s) => s.userId)
  const projectId = useAuthStore((s) => s.projectId)
  // Dueno de los datos: usuario + proyecto (el apiKey identifica al proyecto).
  const owner = `${userId ?? ''}|${projectId ?? ''}|${apiKey}`
  const { chats, limits, isLoading, hasLoaded, failed, reset, fetchChats, upsertChat } = useSupportStore()

  useEffect(() => {
    if (useSupportStore.getState().ownerId !== owner) reset(owner)
    // Siempre se revalida al montar (silencioso si ya hay datos del mismo dueno, y una peticion en vuelo se reutiliza).
    void fetchChats()
  }, [owner, reset, fetchChats])

  useEffect(() => {
    if (!socket) return

    const onTicketUpdated = ({ ticket }: { ticket: Ticket }) => {
      if (ticket.client_id === userId) upsertChat(ticket)
    }
    // Tras una reconexion se pudieron perder actualizaciones: se vuelve a pedir la lista.
    const onConnect = () => { void fetchChats() }

    socket.on('ticket:updated', onTicketUpdated)
    socket.on('connect', onConnect)
    return () => {
      socket.off('ticket:updated', onTicketUpdated)
      socket.off('connect', onConnect)
    }
  }, [socket, userId, upsertChat, fetchChats])

  const createChat = async (title: string, firstMessage: string, image?: File): Promise<CreateChatResult> => {
    const form = new FormData()
    form.append('title', title)
    form.append('first_message', firstMessage)
    if (image) form.append('file', image)
    try {
      const data = await apiClient.postForm<{ ticket: Ticket }>('/api/v1/tickets', form)
      upsertChat(data.ticket)
      return { ok: true, ticket: data.ticket }
    } catch (e) {
      return { ok: false, code: e instanceof ApiError ? e.code : 'INTERNAL_ERROR' }
    }
  }

  return {
    chats,
    limits,
    isLoading,
    hasLoaded,
    failed,
    reload: fetchChats,
    canCreate: limits.active < limits.maxActive,
    createChat,
  }
}
