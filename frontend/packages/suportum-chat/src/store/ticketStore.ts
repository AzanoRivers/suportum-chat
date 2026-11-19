import { create } from 'zustand'
import { apiClient } from '../lib/api'
import { beginLoad, loadFailed, loadSucceeded } from '../lib/listLoad'
import { upsertById } from '../lib/listOps'
import { createFetchGate } from '../lib/requestSeq'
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
  /** Descarta todo (cambio de sesion): listas vacias, seleccion nula y estado de carga inicial. */
  reset: () => void
}

const gate = createFetchGate()

export const useTicketStore = create<TicketState>((set) => ({
  tickets: [],
  selectedTicket: null,
  isLoading: false,
  hasLoaded: false,
  failed: false,

  // Una sola peticion en vuelo; la respuesta de una sesion anterior (reset) se descarta.
  fetchTickets: () =>
    gate.run(async (isCurrent) => {
      // Con datos ya cargados el refresco es silencioso (la lista no parpadea).
      set((s) => beginLoad(s))
      try {
        const data = await apiClient.get<{ tickets: Ticket[] }>('/api/v1/tickets')
        if (!isCurrent()) return false
        set({ tickets: data.tickets, ...loadSucceeded() })
        return true
      } catch {
        if (!isCurrent()) return false
        set(loadFailed())
        return false
      }
    }),

  // Upsert solo con la lista ya cargada: el staff ve todos los tickets del proyecto, asi que un
  // ticket desconocido es uno nuevo. Antes de la primera carga el fetch lo traera.
  updateTicket: (ticket) =>
    set((s) => ({
      tickets: s.hasLoaded ? upsertById(s.tickets, ticket) : s.tickets,
      selectedTicket: s.selectedTicket?.id === ticket.id ? ticket : s.selectedTicket,
    })),

  selectTicket: (ticket) => set({ selectedTicket: ticket }),

  reset: () => {
    gate.invalidate()
    set({ tickets: [], selectedTicket: null, isLoading: false, hasLoaded: false, failed: false })
  },
}))
