import { create } from 'zustand'
import { clampSearch, normalizeSearch } from '../lib/searchText.ts'
import { bumpViewChange } from '../lib/listTransition.ts'
import { DEFAULT_PAGE_SIZE, normalizePageSize } from '../lib/pagination.ts'
import {
  COLOR_ALL,
  DEFAULT_NOTE_SORT,
  isNoteSort,
  normalizeColorFilter,
  type NoteColorFilter,
  type NoteSort,
} from '../lib/noteView.ts'

// Vista de la lista de Notas (busqueda, color, orden, pagina y panel abierto). Sobrevive a abrir el editor y volver, y se
// reinicia al cerrar sesion o cambiar de dueno (sessionReset). Solo memoria: nada se persiste.
interface NoteViewState {
  search: string
  color: NoteColorFilter
  sort: NoteSort
  page: number
  pageSize: number
  filtersOpen: boolean
  /** Sube solo cuando el USUARIO cambia filtros, orden, tamano o pagina: dispara la transicion de la grilla. */
  viewChange: number
  setSearch: (value: string) => void
  setColor: (color: NoteColorFilter) => void
  setSort: (sort: NoteSort) => void
  setPage: (page: number) => void
  changePage: (page: number) => void
  setPageSize: (size: number) => void
  toggleFilters: () => void
  /** Limpia busqueda, color y orden (vuelve a mi orden) y a la pagina 1. */
  resetFilters: () => void
  reset: () => void
}

const initialFilters = () => ({ search: '', color: COLOR_ALL as NoteColorFilter, sort: DEFAULT_NOTE_SORT })

const normPage = (page: number) => Math.max(1, Math.floor(page) || 1)

export const useNoteViewStore = create<NoteViewState>((set) => ({
  ...initialFilters(),
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  filtersOpen: false,
  viewChange: 0,
  setSearch: (value) =>
    set((s) => {
      const search = clampSearch(value)
      const changed = normalizeSearch(search) !== normalizeSearch(s.search)
      return { search, page: changed ? 1 : s.page, viewChange: bumpViewChange(s.viewChange, changed) }
    }),
  setColor: (value) =>
    set((s) => {
      const color = normalizeColorFilter(value)
      return { color, page: 1, viewChange: bumpViewChange(s.viewChange, color !== s.color) }
    }),
  setSort: (sort) =>
    set((s) => (isNoteSort(sort)
      ? { sort, page: 1, viewChange: bumpViewChange(s.viewChange, sort !== s.sort) }
      : s)),
  setPage: (page) => set({ page: normPage(page) }),
  changePage: (page) => set((s) => ({ page: normPage(page), viewChange: bumpViewChange(s.viewChange, normPage(page) !== s.page) })),
  setPageSize: (size) =>
    set((s) => {
      const pageSize = normalizePageSize(size)
      return { pageSize, page: 1, viewChange: bumpViewChange(s.viewChange, pageSize !== s.pageSize) }
    }),
  toggleFilters: () => set((s) => ({ filtersOpen: !s.filtersOpen })),
  resetFilters: () => set((s) => ({ ...initialFilters(), page: 1, viewChange: s.viewChange + 1 })),
  reset: () => set({ ...initialFilters(), page: 1, pageSize: DEFAULT_PAGE_SIZE, filtersOpen: false }),
}))
