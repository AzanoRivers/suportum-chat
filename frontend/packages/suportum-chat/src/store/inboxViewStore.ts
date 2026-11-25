import { create } from 'zustand'
import { clampSearch, normalizeSearch } from '../lib/searchText.ts'
import { bumpViewChange } from '../lib/listTransition.ts'
import { DEFAULT_PAGE_SIZE, normalizePageSize, readStoredPageSize, storePageSize } from '../lib/pagination.ts'
import { DEFAULT_INBOX_FILTERS, type InboxStatusFilter } from '../lib/inboxView.ts'

// Vista de la lista del Buzon (filtros, busqueda, pagina y panel abierto). Misma forma que userViewStore: sobrevive a
// abrir un chat y volver, y se reinicia al cerrar sesion. El tamano de pagina es preferencia del dispositivo.
interface InboxViewState {
  statusFilter: InboxStatusFilter
  onlyUnread: boolean
  filtersOpen: boolean
  /** Busqueda aplicada (ya estabilizada por el campo). Aparte de los filtros: no cuenta en su badge. */
  search: string
  /** Pagina actual (1 basada). Cambiar filtros la devuelve a 1; la lista la re-acota si se achica. */
  page: number
  pageSize: number
  /** Sube solo cuando el USUARIO cambia filtros, tamano, pagina o busqueda: dispara la transicion de la grilla. */
  viewChange: number
  /** Fija la pagina sin disparar transicion (la usa la lista para re-acotar). */
  setPage: (page: number) => void
  /** Pagina elegida por el usuario (paginador): igual que setPage pero con transicion. */
  changePage: (page: number) => void
  /** Cambiar el tamano vuelve a la pagina 1. Invalido cae a 20. */
  setPageSize: (size: number) => void
  setStatusFilter: (status: InboxStatusFilter) => void
  toggleOnlyUnread: () => void
  /** Aplica la busqueda: vuelve a la pagina 1 y sube viewChange solo si el valor normalizado cambia. */
  setSearch: (value: string) => void
  toggleFilters: () => void
  /** Vuelve filtros y busqueda a los defectos (no toca el panel abierto o cerrado). */
  resetFilters: () => void
  reset: () => void
}

const initialFilters = () => ({
  statusFilter: DEFAULT_INBOX_FILTERS.status,
  onlyUnread: DEFAULT_INBOX_FILTERS.onlyUnread,
})

const normPage = (page: number) => Math.max(1, Math.floor(page) || 1)

export const useInboxViewStore = create<InboxViewState>((set) => ({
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
  setStatusFilter: (statusFilter) =>
    set((s) => ({ statusFilter, page: 1, viewChange: bumpViewChange(s.viewChange, statusFilter !== s.statusFilter) })),
  toggleOnlyUnread: () => set((s) => ({ onlyUnread: !s.onlyUnread, page: 1, viewChange: s.viewChange + 1 })),
  setSearch: (value) =>
    set((s) => {
      const search = clampSearch(value)
      const changed = normalizeSearch(search) !== normalizeSearch(s.search)
      return { search, page: changed ? 1 : s.page, viewChange: bumpViewChange(s.viewChange, changed) }
    }),
  toggleFilters: () => set((s) => ({ filtersOpen: !s.filtersOpen })),
  resetFilters: () => set((s) => ({ ...initialFilters(), search: '', page: 1, viewChange: s.viewChange + 1 })),
  reset: () => set({ ...initialFilters(), filtersOpen: false, search: '', page: 1, pageSize: readStoredPageSize() }),
}))
