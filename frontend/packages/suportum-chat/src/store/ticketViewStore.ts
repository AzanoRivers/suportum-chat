import { create } from 'zustand'
import type { TicketStatus } from './ticketStore'
import {
  DEFAULT_ACTIVE_STATUSES,
  DEFAULT_SORT_DIRECTION,
  DEFAULT_SORT_FIELD,
  type SortDirection,
  type TicketSortField,
} from '../lib/ticketView.ts'

// Vista de la lista de Tickets (filtros, orden y panel abierto). Solo en memoria: sobrevive a abrir un ticket
// y volver, y se reinicia al cerrar sesion.
interface TicketViewState {
  activeStatuses: TicketStatus[]
  sortField: TicketSortField
  sortDirection: SortDirection
  filtersOpen: boolean
  /** Panel plegable "Status Ticket" del detalle de un ticket. */
  actionsOpen: boolean
  /** Panel plegable con la informacion del ticket (barra del detalle). */
  detailOpen: boolean
  toggleStatus: (status: TicketStatus) => void
  /** Reemplaza la seleccion de estados (por ejemplo, todos). */
  setStatuses: (statuses: TicketStatus[]) => void
  /** Vacio = todos los estados. */
  clearStatuses: () => void
  setSortField: (field: TicketSortField) => void
  setSortDirection: (direction: SortDirection) => void
  toggleFilters: () => void
  toggleActions: () => void
  toggleDetail: () => void
  /** Vuelve filtros y orden a los defectos (no toca los paneles abiertos o cerrados). */
  resetFilters: () => void
  reset: () => void
}

const initialFilters = () => ({
  activeStatuses: [...DEFAULT_ACTIVE_STATUSES],
  sortField: DEFAULT_SORT_FIELD,
  sortDirection: DEFAULT_SORT_DIRECTION,
})

export const useTicketViewStore = create<TicketViewState>((set) => ({
  ...initialFilters(),
  filtersOpen: false,
  actionsOpen: false,
  detailOpen: false,
  toggleStatus: (status) =>
    set((s) => ({
      activeStatuses: s.activeStatuses.includes(status)
        ? s.activeStatuses.filter((x) => x !== status)
        : [...s.activeStatuses, status],
    })),
  setStatuses: (statuses) => set({ activeStatuses: [...new Set(statuses)] }),
  clearStatuses: () => set({ activeStatuses: [] }),
  setSortField: (sortField) => set({ sortField }),
  setSortDirection: (sortDirection) => set({ sortDirection }),
  toggleFilters: () => set((s) => ({ filtersOpen: !s.filtersOpen })),
  toggleActions: () => set((s) => ({ actionsOpen: !s.actionsOpen })),
  toggleDetail: () => set((s) => ({ detailOpen: !s.detailOpen })),
  resetFilters: () => set(initialFilters()),
  reset: () => set({ ...initialFilters(), filtersOpen: false, actionsOpen: false, detailOpen: false }),
}))
