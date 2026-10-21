import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useTicketStore, type Ticket } from '../store/ticketStore'
import { useSocket } from './useSocket'
import { apiClient } from '../lib/api'

// Gestion de tickets para el staff (agent/admin). Los chats de Soporte propios del
// usuario viven en useSupport.
export function useTickets(apiUrl: string, apiKey: string) {
  const { tickets, selectedTicket, isLoading, fetchTickets, updateTicket, selectTicket } =
    useTicketStore()
  const userId = useAuthStore((s) => s.userId)
  const socket = useSocket(apiKey)

  useEffect(() => {
    void fetchTickets()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiUrl])

  useEffect(() => {
    if (!socket) return

    const handler = ({ ticket }: { ticket: Ticket }) => {
      updateTicket(ticket)
    }

    socket.on('ticket:updated', handler)
    return () => {
      socket.off('ticket:updated', handler)
    }
  }, [socket, updateTicket])

  const updateTicketStatus = async (ticketId: string, status: string): Promise<void> => {
    try {
      const updated = await apiClient.patch<{ ticket: Ticket }>(`/api/v1/tickets/${ticketId}`, { status })
      updateTicket(updated.ticket)
    } catch {
      // El estado no cambio: la UI conserva el valor actual.
    }
  }

  const assignTicket = async (ticketId: string): Promise<void> => {
    if (!userId) return
    try {
      const updated = await apiClient.patch<{ ticket: Ticket }>(`/api/v1/tickets/${ticketId}`, { agent_id: userId })
      updateTicket(updated.ticket)
    } catch {
      // No se pudo asignar: se mantiene la asignacion actual.
    }
  }

  return {
    tickets,
    isLoading,
    selectedTicket,
    updateTicketStatus,
    assignTicket,
    selectTicket,
  }
}
