import { create } from 'zustand'
import { clampSearch, normalizeSearch } from '../lib/searchText.ts'
import { bumpViewChange } from '../lib/listTransition.ts'
import { DEFAULT_PAGE_SIZE, normalizePageSize, readStoredPageSize, storePageSize } from '../lib/pagination.ts'
import { DEFAULT_USER_FILTERS, type RoleFilter, type StatusFilter } from '../lib/userView.ts'

// Vista de la lista de Usuarios (filtros, pagina y panel abierto). Sobrevive a abrir un detalle y volver, y se
// reinicia al cerrar sesion. El tamano de pagina es preferencia del dispositivo (localStorage) y no se pierde.
interface UserViewState {
  roleFilter: RoleFilter
  statusFilter: StatusFilter
  onlyBanned: boolean
  filtersOpen: boolean
  /** Busqueda aplicada (ya estabilizada por el campo). Aparte de los filtros: no cuenta en su badge. */
  search: string
  /** Pagina actual (1 basada). Cambiar filtros la devuelve a 1; la lista la re-acota si se achica. */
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
  setRoleFilter: (role: RoleFilter) => void
  setStatusFilter: (status: StatusFilter) => void
  toggleOnlyBanned: () => void
  /** Aplica la busqueda: vuelve a la pagina 1 y sube viewChange solo si el valor normalizado cambia. */
  setSearch: (value: string) => void
  toggleFilters: () => void
  /** Vuelve los filtros a los defectos (no toca el panel abierto o cerrado). */
  resetFilters: () => void
  reset: () => void
}

const initialFilters = () => ({
  roleFilter: DEFAULT_USER_FILTERS.role,
  statusFilter: DEFAULT_USER_FILTERS.status,
  onlyBanned: DEFAULT_USER_FILTERS.onlyBanned,
})

const normPage = (page: number) => Math.max(1, Math.floor(page) || 1)

export const useUserViewStore = create<UserViewState>((set) => ({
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
  setRoleFilter: (roleFilter) =>
    set((s) => ({ roleFilter, page: 1, viewChange: bumpViewChange(s.viewChange, roleFilter !== s.roleFilter) })),
  setStatusFilter: (statusFilter) =>
    set((s) => ({ statusFilter, page: 1, viewChange: bumpViewChange(s.viewChange, statusFilter !== s.statusFilter) })),
  toggleOnlyBanned: () => set((s) => ({ onlyBanned: !s.onlyBanned, page: 1, viewChange: s.viewChange + 1 })),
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
