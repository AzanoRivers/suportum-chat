import { create } from 'zustand'
import type { TicketStatus } from './ticketStore'
import { clampSearch, normalizeSearch } from '../lib/searchText.ts'
import { bumpViewChange, sameIds } from '../lib/listTransition.ts'
import { DEFAULT_PAGE_SIZE, normalizePageSize, readStoredPageSize, storePageSize } from '../lib/pagination.ts'
import {
  DEFAULT_ACTIVE_STATUSES,
  DEFAULT_SORT_DIRECTION,
  DEFAULT_SORT_FIELD,
  type SortDirection,
  type TicketSortField,
} from '../lib/ticketView.ts'

// Vista de la lista de Tickets (filtros, orden, pagina y panel abierto). Sobrevive a abrir un ticket y volver, y
// se reinicia al cerrar sesion. El tamano de pagina es preferencia del dispositivo (localStorage) y no se pierde.
interface TicketViewState {
  activeStatuses: TicketStatus[]
  sortField: TicketSortField
  sortDirection: SortDirection
  filtersOpen: boolean
  /** Busqueda aplicada (ya estabilizada por el campo). Aparte de los filtros: no cuenta en su badge. */
  search: string
  /** Pagina actual (1 basada). Cambiar filtros u orden la devuelve a 1; la lista la re-acota si se achica. */
  page: number
  pageSize: number
  /** Contador que sube solo cuando el USUARIO cambia filtros, orden, tamano o pagina: dispara la transicion de la grilla. */
  viewChange: number
  /** Fija la pagina sin disparar transicion (la usa la lista para re-acotar). */
  setPage: (page: number) => void
  /** Pagina elegida por el usuario (paginador): igual que setPage pero con transicion. */
  changePage: (page: number) => void
  /** Cambiar el tamano vuelve a la pagina 1 (lo mas simple y predecible). Invalido cae a 20. */
  setPageSize: (size: number) => void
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
  /** Aplica la busqueda: vuelve a la pagina 1 y sube viewChange solo si el valor normalizado cambia. */
  setSearch: (value: string) => void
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

const normPage = (page: number) => Math.max(1, Math.floor(page) || 1)

export const useTicketViewStore = create<TicketViewState>((set) => ({
  ...initialFilters(),
  filtersOpen: false,
  search: '',
  page: 1,
  // El valor guardado se aplica al montar el widget (hydratePageSizes), no al importar el modulo.
  pageSize: DEFAULT_PAGE_SIZE,
  viewChange: 0,
  setPage: (page) => set({ page: normPage(page) }),
  changePage: (page) =>
    set((s) => {
      const next = normPage(page)
      return { page: next, viewChange: bumpViewChange(s.viewChange, next !== s.page) }
    }),
  setPageSize: (size) => {
    const pageSize = normalizePageSize(size)
    storePageSize(pageSize)
    set((s) => ({ pageSize, page: 1, viewChange: bumpViewChange(s.viewChange, pageSize !== s.pageSize) }))
  },
  actionsOpen: false,
  detailOpen: false,
  toggleStatus: (status) =>
    set((s) => ({
      activeStatuses: s.activeStatuses.includes(status)
        ? s.activeStatuses.filter((x) => x !== status)
        : [...s.activeStatuses, status],
      page: 1,
      viewChange: s.viewChange + 1,
    })),
  setStatuses: (statuses) =>
    set((s) => {
      const next = [...new Set(statuses)]
      return { activeStatuses: next, page: 1, viewChange: bumpViewChange(s.viewChange, !sameIds(next, s.activeStatuses)) }
    }),
  clearStatuses: () =>
    set((s) => ({ activeStatuses: [], page: 1, viewChange: bumpViewChange(s.viewChange, s.activeStatuses.length > 0) })),
  setSortField: (sortField) =>
    set((s) => ({ sortField, page: 1, viewChange: bumpViewChange(s.viewChange, sortField !== s.sortField) })),
  setSortDirection: (sortDirection) =>
    set((s) => ({ sortDirection, page: 1, viewChange: bumpViewChange(s.viewChange, sortDirection !== s.sortDirection) })),
  setSearch: (value) =>
    set((s) => {
      const search = clampSearch(value)
      const changed = normalizeSearch(search) !== normalizeSearch(s.search)
      return { search, page: changed ? 1 : s.page, viewChange: bumpViewChange(s.viewChange, changed) }
    }),
  toggleFilters: () => set((s) => ({ filtersOpen: !s.filtersOpen })),
  toggleActions: () => set((s) => ({ actionsOpen: !s.actionsOpen })),
  toggleDetail: () => set((s) => ({ detailOpen: !s.detailOpen })),
  resetFilters: () => set((s) => ({ ...initialFilters(), search: '', page: 1, viewChange: s.viewChange + 1 })),
  reset: () => set({
    ...initialFilters(),
    filtersOpen: false,
    search: '',
    actionsOpen: false,
    detailOpen: false,
    page: 1,
    pageSize: readStoredPageSize(),
  }),
}))
