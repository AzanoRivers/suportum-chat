import { create } from 'zustand'
import { apiClient } from '../lib/api'
import { beginLoad, loadFailed, loadSucceeded } from '../lib/listLoad'
import { createPageLoader } from '../lib/pageLoader'
import { createFetchGate } from '../lib/requestSeq'
import { parseDefaultCurrency } from '../lib/currency'
import { useCurrencyStore } from './currencyStore'
import {
  parseAccountsResponse,
  parseWalletEntriesResponse,
  parseWalletResponse,
  type WalletAccount,
  type WalletBalance,
  type WalletEntriesPage,
  type WalletEntry,
  type WalletTotal,
} from '../lib/walletQuery'

// Wallet en memoria (los movimientos son datos de dinero: nunca a almacenamiento). `entries` es solo la pagina visible: el
// servidor filtra, ordena y pagina. `balances` son los de la cuenta propia. `accounts` es la lista del admin (con saldos).
interface WalletState {
  balances: WalletBalance[]
  balancesLoaded: boolean
  entries: WalletEntry[]
  total: number
  totals: WalletTotal[]
  /** Consulta de lo que muestra `entries`; null antes de la primera carga. */
  shownQuery: string | null
  /** Ultima consulta pedida: la que se repite al refrescar. */
  query: string | null
  isLoading: boolean
  refreshing: boolean
  hasLoaded: boolean
  failed: boolean
  accounts: WalletAccount[]
  accountsLoaded: boolean
  accountsFailed: boolean
  fetchBalances: () => Promise<boolean>
  setBalances: (balances: WalletBalance[]) => void
  fetchPage: (query: string, force?: boolean) => Promise<boolean>
  refetch: (force?: boolean) => Promise<boolean>
  fetchAccounts: (query: string) => Promise<boolean>
  reset: () => void
}

const balancesGate = createFetchGate()
const accountsGate = createFetchGate()

const initialData = () => ({
  balances: [] as WalletBalance[],
  balancesLoaded: false,
  entries: [] as WalletEntry[],
  total: 0,
  totals: [] as WalletTotal[],
  shownQuery: null as string | null,
  query: null as string | null,
  accounts: [] as WalletAccount[],
  accountsLoaded: false,
  accountsFailed: false,
})

export const useWalletStore = create<WalletState>((set, get) => {
  // Una sola peticion en vuelo; una consulta distinta o una sesion anterior (reset) descarta la respuesta vieja.
  const loader = createPageLoader<WalletEntriesPage>({
    fetchPage: async (query) => parseWalletEntriesResponse(await apiClient.get<unknown>(`/api/v1/wallet/entries?${query}`)),
    onStart: () => set((s) => ({ ...beginLoad(s), refreshing: s.hasLoaded })),
    onApplied: (page, query) => set({ ...page, shownQuery: query, refreshing: false, ...loadSucceeded() }),
    onFailed: () => set({ refreshing: false, ...loadFailed() }),
  })

  return {
    ...initialData(),
    isLoading: false,
    refreshing: false,
    hasLoaded: false,
    failed: false,

    fetchBalances: () =>
      balancesGate.run(async (isCurrent) => {
        try {
          const raw = await apiClient.get<unknown>('/api/v1/wallet')
          const balances = parseWalletResponse(raw)
          if (!isCurrent() || balances === null) return false
          // `default_currency` viaja con el wallet: la moneda por defecto del chat se actualiza sin otra peticion.
          useCurrencyStore.getState().setDefault(parseDefaultCurrency(raw))
          set({ balances, balancesLoaded: true })
          return true
        } catch {
          return false
        }
      }),

    setBalances: (balances) => set({ balances, balancesLoaded: true }),

    fetchPage: (query, force = false) => {
      set({ query })
      return loader.load(query, force)
    },

    refetch: (force = true) => {
      const { query } = get()
      return query === null ? Promise.resolve(false) : get().fetchPage(query, force)
    },

    fetchAccounts: (query) => {
      // Otra busqueda o filtro descarta lo que esta en vuelo (la gate reutilizaria la peticion anterior).
      accountsGate.invalidate()
      return accountsGate.run(async (isCurrent) => {
        try {
          const accounts = parseAccountsResponse(await apiClient.get<unknown>(`/api/v1/wallet/accounts${query ? `?${query}` : ''}`))
          if (!isCurrent()) return false
          if (accounts === null) {
            set({ accountsFailed: true })
            return false
          }
          set({ accounts, accountsLoaded: true, accountsFailed: false })
          return true
        } catch {
          if (!isCurrent()) return false
          set({ accountsFailed: true })
          return false
        }
      })
    },

    reset: () => {
      loader.invalidate()
      balancesGate.invalidate()
      accountsGate.invalidate()
      set({ ...initialData(), isLoading: false, refreshing: false, hasLoaded: false, failed: false })
    },
  }
})
