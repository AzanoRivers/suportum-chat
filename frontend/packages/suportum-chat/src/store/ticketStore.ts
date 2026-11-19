import { create } from 'zustand'
import { apiClient } from '../lib/api'
import type { TicketStatus } from '../lib/ticketStatuses'

// Los estados viven en lib/ticketStatuses (puro, probable con node); se reexportan para no cambiar los imports existentes.
export {
  ALL_TICKET_STATUSES,
  FINAL_TICKET_STATUSES,
  STAFF_TICKET_STATUSES,
  isFinalStatus,
  type TicketStatus,
} from '../lib/ticketStatuses'

export interface Ticket {
  id: string
  title: string
  status: TicketStatus
  client_id: string
  client_name: string
  agent_id: string | null
  agent_name: string | null
  created_at: string
  updated_at: string
  /** Fecha del ultimo mensaje enviado en el chat (no cambia con los cambios de estado). */
  last_message_at: string
  staff_replied_at: string | null
}

interface TicketState {
  tickets: Ticket[]
  selectedTicket: Ticket | null
  isLoading: boolean
  hasLoaded: boolean
  failed: boolean
  fetchTickets: () => Promise<boolean>
  updateTicket: (ticket: Ticket) => void
  selectTicket: (ticket: Ticket | null) => void
}

export const useTicketStore = create<TicketState>((set) => ({
  tickets: [],
  selectedTicket: null,
  isLoading: false,
  hasLoaded: false,
  failed: false,

  fetchTickets: async () => {
    set({ isLoading: true })
    try {
      const data = await apiClient.get<{ tickets: Ticket[] }>('/api/v1/tickets')
      set({ tickets: data.tickets, isLoading: false, hasLoaded: true, failed: false })
      return true
    } catch {
      set({ isLoading: false, failed: true })
      return false
    }
  },

  updateTicket: (ticket) =>
    set((s) => ({
      tickets: s.tickets.map((t) => (t.id === ticket.id ? ticket : t)),
      selectedTicket: s.selectedTicket?.id === ticket.id ? ticket : s.selectedTicket,
    })),

  selectTicket: (ticket) => set({ selectedTicket: ticket }),
}))
