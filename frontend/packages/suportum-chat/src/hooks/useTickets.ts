import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useTicketStore, type Ticket } from '../store/ticketStore'
import { useSocket } from './useSocket'
import { apiClient, ApiError } from '../lib/api'
import { claimListOwner } from '../store/sessionReset'

export type TicketActionResult = { ok: true } | { ok: false; code: string }

// Gestion de tickets para el staff (agent/admin). Los chats de Soporte propios del
// usuario viven en useSupport.
// sync (por defecto true): mantiene la lista al dia (revalida al montar y al reconectar, y escucha
// ticket:updated). Los consumidores que solo ejecutan acciones pasan false para no repetirlo.
export function useTickets(apiUrl: string, apiKey: string, sync = true) {
  const { tickets, selectedTicket, isLoading, fetchTickets, updateTicket, selectTicket } =
    useTicketStore()
  const userId = useAuthStore((s) => s.userId)
  const socket = useSocket(apiKey)

  // Siempre se revalida al montar: los listeners de socket solo existen con la app montada, asi que
  // lo ocurrido mientras estaba desmontada o sin conexion solo se recupera pidiendo la lista. Con
  // datos ya cargados es silencioso (no hay parpadeo) y una peticion en vuelo se reutiliza.
  useEffect(() => {
    if (!sync) return
    claimListOwner(apiUrl)
    void fetchTickets()
  }, [apiUrl, userId, sync, fetchTickets])

  useEffect(() => {
    if (!socket || !sync) return

    const handler = ({ ticket }: { ticket: Ticket }) => {
      updateTicket(ticket)
    }
    // Tras una reconexion se pudieron perder actualizaciones: se vuelve a pedir la lista.
    const onConnect = () => { void fetchTickets() }

    socket.on('ticket:updated', handler)
    socket.on('connect', onConnect)
    return () => {
      socket.off('ticket:updated', handler)
      socket.off('connect', onConnect)
    }
  }, [socket, sync, updateTicket, fetchTickets])

  const updateTicketStatus = async (ticketId: string, status: string): Promise<void> => {
    try {
      const updated = await apiClient.patch<{ ticket: Ticket }>(`/api/v1/tickets/${ticketId}`, { status })
      updateTicket(updated.ticket)
    } catch {
      // El estado no cambio: la UI conserva el valor actual.
    }
  }

  const assignTicket = async (ticketId: string): Promise<TicketActionResult> => {
    if (!userId) return { ok: false, code: 'FORBIDDEN' }
    try {
      const updated = await apiClient.patch<{ ticket: Ticket }>(`/api/v1/tickets/${ticketId}`, { agent_id: userId })
      updateTicket(updated.ticket)
      return { ok: true }
    } catch (err) {
      return { ok: false, code: err instanceof ApiError ? err.code : 'NETWORK_ERROR' }
    }
  }

  // Quita al agente asignado (DELETE). Sin throw: devuelve el codigo de error para mostrarlo inline.
  const unassignTicket = async (ticketId: string): Promise<TicketActionResult> => {
    try {
      const updated = await apiClient.delete<{ ticket: Ticket }>(`/api/v1/tickets/${ticketId}/agent`)
      updateTicket(updated.ticket)
      return { ok: true }
    } catch (err) {
      return { ok: false, code: err instanceof ApiError ? err.code : 'NETWORK_ERROR' }
    }
  }

  return {
    tickets,
    isLoading,
    selectedTicket,
    updateTicketStatus,
    assignTicket,
    unassignTicket,
    selectTicket,
  }
}
