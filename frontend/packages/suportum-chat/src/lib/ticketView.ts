// Logica pura de la lista de Tickets: filtrar por estado y ordenar. Sin React ni stores, para poder probarla sola.
// Solo importa tipos del store y la maquina pura (nada del cliente HTTP), asi las pruebas de node la cargan sola.
import type { Ticket, TicketStatus } from '../store/ticketStore'
import { activeStatuses } from './machines/ticketMachine.ts'
import { buildSearchText, filterBySearchIndex } from './searchText.ts'
import { shortTicketId } from './ticketId.ts'

/** Campo por el que se ordena: ultima actividad (last_message_at) o fecha de creacion (created_at). */
export type TicketSortField = 'activity' | 'created'
export type SortDirection = 'desc' | 'asc'

export const DEFAULT_SORT_FIELD: TicketSortField = 'activity'
export const DEFAULT_SORT_DIRECTION: SortDirection = 'desc'

/** Estados activos por defecto: los no finales, tal como los define la maquina del ticket. */
export const DEFAULT_ACTIVE_STATUSES: readonly TicketStatus[] = activeStatuses

type FilterableTicket = Pick<Ticket, 'status'>
type SortableTicket = Pick<Ticket, 'id' | 'created_at' | 'last_message_at'>

/** Filtro vacio = todos. No muta el arreglo recibido. */
export function filterTickets<T extends FilterableTicket>(tickets: readonly T[], statuses: readonly TicketStatus[]): T[] {
  if (statuses.length === 0) return [...tickets]
  return tickets.filter((ticket) => statuses.includes(ticket.status))
}

function timeOf(ticket: SortableTicket, field: TicketSortField): number {
  const raw = field === 'activity' ? ticket.last_message_at : ticket.created_at
  return new Date(raw).getTime()
}

/**
 * Ordena por el campo y sentido indicados. Estable y determinista: ante fechas iguales desempata por id
 * (ascendente, sin importar el sentido). Las fechas invalidas van siempre al final. No muta el arreglo.
 */
export function sortTickets<T extends SortableTicket>(
  tickets: readonly T[],
  field: TicketSortField,
  direction: SortDirection,
): T[] {
  const sign = direction === 'desc' ? -1 : 1
  return [...tickets].sort((a, b) => {
    const ta = timeOf(a, field)
    const tb = timeOf(b, field)
    const aBad = Number.isNaN(ta)
    const bBad = Number.isNaN(tb)
    if (aBad !== bBad) return aBad ? 1 : -1
    if (!aBad && ta !== tb) return (ta - tb) * sign
    if (a.id === b.id) return 0
    return a.id < b.id ? -1 : 1
  })
}

/**
 * Cuantas pildoras de estado restringen la lista. Lista vacia (= todos) o todos los estados seleccionados
 * no restringen nada: 0. Ignora el orden y los duplicados, y los estados que no estan en allStatuses.
 */
export function appliedFilterCount(active: readonly TicketStatus[], allStatuses: readonly TicketStatus[]): number {
  const selected = new Set(active.filter((s) => allStatuses.includes(s)))
  if (selected.size === 0 || selected.size >= new Set(allStatuses).size) return 0
  return selected.size
}

/** Texto buscable de un ticket: titulo, cliente, agente asignado e id corto (el que se ve en el detalle). */
export function ticketSearchText(ticket: Pick<Ticket, 'id' | 'title' | 'client_name' | 'agent_name'>): string {
  return buildSearchText([ticket.title, ticket.client_name, ticket.agent_name, shortTicketId(ticket.id)])
}

/** Indice paralelo a la lista: un texto buscable por ticket. Se recalcula solo cuando cambia la lista. */
export function buildTicketSearchIndex(tickets: readonly Pick<Ticket, 'id' | 'title' | 'client_name' | 'agent_name'>[]): string[] {
  return tickets.map(ticketSearchText)
}

/** Busqueda por todas las palabras (AND) sobre un indice ya calculado. Cadena vacia = sin filtro. */
export function searchTickets<T>(tickets: readonly T[], index: readonly string[], query: unknown): readonly T[] {
  return filterBySearchIndex(tickets, index, query)
}
