import { create } from 'zustand'
import { clampSearch, normalizeSearch } from '../lib/searchText.ts'
import { bumpViewChange } from '../lib/listTransition.ts'
import { DEFAULT_PAGE_SIZE, normalizePageSize, readStoredPageSize, storePageSize } from '../lib/pagination.ts'
import type { OrderStatus } from '../lib/orderDetails.ts'
import {
  DEFAULT_ASSIGNMENT_FILTER,
  DEFAULT_ORDER_SORT_DIRECTION,
  DEFAULT_ORDER_SORT_FIELD,
  DEFAULT_ORDER_STATUSES,
  DEFAULT_PRIORITY_FILTER,
  type AssignmentFilter,
  type OrderSortDirection,
  type OrderSortField,
  type PriorityFilter,
} from '../lib/orderView.ts'

// Vista de la lista de Ordenes (filtros, orden, pagina y panel abierto). Sobrevive a abrir un detalle y volver, y
// se reinicia al cerrar sesion. El tamano de pagina es preferencia del dispositivo (localStorage) y no se pierde.
interface OrderViewState {
  statuses: OrderStatus[]
  types: string[]
  priority: PriorityFilter
  assignment: AssignmentFilter
  sortField: OrderSortField
  sortDirection: OrderSortDirection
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
  /** Cambiar el tamano vuelve a la pagina 1. Invalido cae a 20. */
  setPageSize: (size: number) => void
  toggleStatus: (status: OrderStatus) => void
  toggleType: (type: string) => void
  setPriority: (priority: PriorityFilter) => void
  setAssignment: (assignment: AssignmentFilter) => void
  setSortField: (field: OrderSortField) => void
  setSortDirection: (direction: OrderSortDirection) => void
  /** Aplica la busqueda: vuelve a la pagina 1 y sube viewChange solo si el valor normalizado cambia. */
  setSearch: (value: string) => void
  toggleFilters: () => void
  /** Vuelve filtros, orden y busqueda a los defectos (no toca el panel abierto o cerrado). */
  resetFilters: () => void
  reset: () => void
}

const initialFilters = () => ({
  statuses: [...DEFAULT_ORDER_STATUSES],
  types: [] as string[],
  priority: DEFAULT_PRIORITY_FILTER,
  assignment: DEFAULT_ASSIGNMENT_FILTER,
  sortField: DEFAULT_ORDER_SORT_FIELD,
  sortDirection: DEFAULT_ORDER_SORT_DIRECTION,
})

const normPage = (page: number) => Math.max(1, Math.floor(page) || 1)

export const useOrderViewStore = create<OrderViewState>((set) => ({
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
  toggleStatus: (status) =>
    set((s) => ({
      statuses: s.statuses.includes(status) ? s.statuses.filter((x) => x !== status) : [...s.statuses, status],
      page: 1,
      viewChange: s.viewChange + 1,
    })),
  toggleType: (type) =>
    set((s) => ({
      types: s.types.includes(type) ? s.types.filter((x) => x !== type) : [...s.types, type],
      page: 1,
      viewChange: s.viewChange + 1,
    })),
  setPriority: (priority) =>
    set((s) => ({ priority, page: 1, viewChange: bumpViewChange(s.viewChange, priority !== s.priority) })),
  setAssignment: (assignment) =>
    set((s) => ({ assignment, page: 1, viewChange: bumpViewChange(s.viewChange, assignment !== s.assignment) })),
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
  resetFilters: () => set((s) => ({ ...initialFilters(), search: '', page: 1, viewChange: s.viewChange + 1 })),
  reset: () => set({
    ...initialFilters(),
    filtersOpen: false,
    search: '',
    page: 1,
    pageSize: readStoredPageSize(),
  }),
}))
