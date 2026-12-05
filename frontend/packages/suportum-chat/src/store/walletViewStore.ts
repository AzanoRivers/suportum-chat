import { create } from 'zustand'
import { clampSearch, normalizeSearch } from '../lib/searchText.ts'
import { bumpViewChange } from '../lib/listTransition.ts'
import { DEFAULT_PAGE_SIZE, normalizePageSize } from '../lib/pagination.ts'
import {
  DEFAULT_WALLET_SORT_DIRECTION,
  DEFAULT_WALLET_SORT_FIELD,
  freshViewedAccount,
  type WalletAccount,
  type WalletKindFilter,
  type WalletSortDirection,
  type WalletSortField,
} from '../lib/walletQuery.ts'

// Vista de los movimientos del wallet (filtros, orden, pagina y panel abierto) y cuenta que se mira (solo admin). Sobrevive a
// abrir una pantalla interna y volver, y se reinicia al cerrar sesion. Solo memoria: el tamano de pagina no se persiste.
interface WalletViewState {
  kind: WalletKindFilter
  /** `all` o un codigo de moneda. */
  currency: string
  /** Fechas `YYYY-MM-DD` ('' = sin limite). */
  from: string
  to: string
  search: string
  sortField: WalletSortField
  sortDirection: WalletSortDirection
  page: number
  pageSize: number
  filtersOpen: boolean
  /** Contador que sube solo cuando el USUARIO cambia filtros, orden, tamano o pagina: dispara la transicion de la grilla. */
  viewChange: number
  /** Cuenta que se mira: null = la propia. Solo el admin puede fijar otra. */
  accountId: string | null
  /** Copia de la cuenta elegida (nombre, rol y saldos): la lista compartida de cuentas cambia con busquedas y no es fuente fiable. */
  viewedAccount: WalletAccount | null
  setKind: (kind: WalletKindFilter) => void
  setCurrency: (currency: string) => void
  setRange: (from: string, to: string) => void
  setSearch: (value: string) => void
  setSortField: (field: WalletSortField) => void
  setSortDirection: (direction: WalletSortDirection) => void
  setPage: (page: number) => void
  changePage: (page: number) => void
  setPageSize: (size: number) => void
  toggleFilters: () => void
  resetFilters: () => void
  /** Cambia de cuenta: vuelve a la pagina 1 y limpia los filtros (otra cuenta, otro libro). */
  setAccount: (account: WalletAccount | null) => void
  /** Pone al dia saldos y nombre de la cuenta mirada si aparece en una lista recien cargada; si no aparece, deja la copia. */
  refreshViewedAccount: (accounts: readonly WalletAccount[]) => void
  reset: () => void
}

const initialFilters = () => ({
  kind: 'all' as WalletKindFilter,
  currency: 'all',
  from: '',
  to: '',
  search: '',
  sortField: DEFAULT_WALLET_SORT_FIELD,
  sortDirection: DEFAULT_WALLET_SORT_DIRECTION,
})

const normPage = (page: number) => Math.max(1, Math.floor(page) || 1)

export const useWalletViewStore = create<WalletViewState>((set) => ({
  ...initialFilters(),
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  filtersOpen: false,
  viewChange: 0,
  accountId: null,
  viewedAccount: null,
  setKind: (kind) => set((s) => ({ kind, page: 1, viewChange: bumpViewChange(s.viewChange, kind !== s.kind) })),
  setCurrency: (currency) => set((s) => ({ currency, page: 1, viewChange: bumpViewChange(s.viewChange, currency !== s.currency) })),
  setRange: (from, to) =>
    set((s) => ({ from, to, page: 1, viewChange: bumpViewChange(s.viewChange, from !== s.from || to !== s.to) })),
  setSearch: (value) =>
    set((s) => {
      const search = clampSearch(value)
      const changed = normalizeSearch(search) !== normalizeSearch(s.search)
      return { search, page: changed ? 1 : s.page, viewChange: bumpViewChange(s.viewChange, changed) }
    }),
  setSortField: (sortField) =>
    set((s) => ({ sortField, page: 1, viewChange: bumpViewChange(s.viewChange, sortField !== s.sortField) })),
  setSortDirection: (sortDirection) =>
    set((s) => ({ sortDirection, page: 1, viewChange: bumpViewChange(s.viewChange, sortDirection !== s.sortDirection) })),
  setPage: (page) => set({ page: normPage(page) }),
  changePage: (page) => set((s) => ({ page: normPage(page), viewChange: bumpViewChange(s.viewChange, normPage(page) !== s.page) })),
  setPageSize: (size) =>
    set((s) => {
      const pageSize = normalizePageSize(size)
      return { pageSize, page: 1, viewChange: bumpViewChange(s.viewChange, pageSize !== s.pageSize) }
    }),
  toggleFilters: () => set((s) => ({ filtersOpen: !s.filtersOpen })),
  resetFilters: () => set((s) => ({ ...initialFilters(), page: 1, viewChange: s.viewChange + 1 })),
  setAccount: (account) =>
    set((s) => {
      const accountId = account === null ? null : account.id
      // La misma cuenta: solo se pone al dia la copia (sin tocar filtros ni pagina).
      if (accountId === s.accountId) return account === null ? s : { viewedAccount: account }
      return { ...initialFilters(), accountId, viewedAccount: account, page: 1, viewChange: s.viewChange + 1 }
    }),
  refreshViewedAccount: (accounts) =>
    set((s) => {
      const next = freshViewedAccount(s.viewedAccount, accounts)
      return next === s.viewedAccount ? s : { viewedAccount: next }
    }),
  reset: () => set({ ...initialFilters(), page: 1, pageSize: DEFAULT_PAGE_SIZE, filtersOpen: false, accountId: null, viewedAccount: null }),
}))
