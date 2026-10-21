import { create } from 'zustand'
import { apiClient } from '../lib/api'

// pending y open los asigna el servidor solos (sin/con respuesta del staff); el resto
// los marca el staff. resolved, closed y refund son finales: el dueno ya no puede escribir
// y el chat deja de contar entre sus chats activos.
export type TicketStatus =
  | 'pending'
  | 'open'
  | 'processing'
  | 'priority'
  | 'error'
  | 'refund'
  | 'resolved'
  | 'closed'

export const FINAL_TICKET_STATUSES: TicketStatus[] = ['resolved', 'closed', 'refund']

export const STAFF_TICKET_STATUSES: TicketStatus[] = [
  'open', 'processing', 'priority', 'error', 'refund', 'resolved', 'closed',
]

export const ALL_TICKET_STATUSES: TicketStatus[] = ['pending', ...STAFF_TICKET_STATUSES]

export function isFinalStatus(status: TicketStatus): boolean {
  return FINAL_TICKET_STATUSES.includes(status)
}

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
