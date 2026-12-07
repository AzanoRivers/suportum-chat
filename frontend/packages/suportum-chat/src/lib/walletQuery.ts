// Wallet (f27): tipos, consulta de movimientos dirigida por el servidor y lectura defensiva de sus respuestas. Funciones puras,
// sin React ni stores. El dinero siempre llega como entero en unidades menores (ver money.ts).
import { normalizeCurrency } from './money.ts'

export type WalletKind = 'asset' | 'liability'
export type WalletKindFilter = 'all' | WalletKind
export type WalletSortField = 'created' | 'amount'
export type WalletSortDirection = 'desc' | 'asc'

export const WALLET_KIND_FILTERS: readonly WalletKindFilter[] = ['all', 'asset', 'liability']
export const WALLET_SORT_FIELDS: readonly WalletSortField[] = ['created', 'amount']
export const DEFAULT_WALLET_SORT_FIELD: WalletSortField = 'created'
export const DEFAULT_WALLET_SORT_DIRECTION: WalletSortDirection = 'desc'
/** Limites del contrato del servidor. */
export const WALLET_MAX_QUERY_CHARS = 100
export const WALLET_MAX_PAGE_SIZE = 100
/** Pausa antes de volver a pedir por un evento en vivo (varios eventos seguidos = una peticion). */
export const WALLET_REFETCH_DEBOUNCE_MS = 600

/** Valores de `operation` que el servidor pone en cada movimiento (b30). Un valor desconocido se lee como null. */
export type EntryOperation = 'topup' | 'send_out' | 'send_in' | 'withdraw_out' | 'withdraw_in'
export const ENTRY_OPERATIONS: readonly EntryOperation[] = ['topup', 'send_out', 'send_in', 'withdraw_out', 'withdraw_in']

/** La otra cuenta de un envio o retiro. `username` es null si la cuenta se borro o no tiene nombre. */
export interface WalletCounterparty {
  userId: string
  username: string | null
}

export interface WalletEntry {
  id: string
  kind: WalletKind
  /** Entero positivo en unidades menores. */
  amount: number
  currency: string
  concept: string
  source: 'order' | 'admin'
  orderId: string | null
  /** Referencia visible de la orden (`ORD-XXXXXXXX`) si el servidor la manda. */
  orderReference: string | null
  /** Es un contra-movimiento de otro. */
  reversalOf: string | null
  /** Ya fue revertido por un contra-movimiento. */
  reversed: boolean
  createdAt: string
  /** Operacion del admin (b30); null en movimientos viejos y de ordenes. */
  operation: EntryOperation | null
  /** Une los dos movimientos de un envio o retiro. */
  transferId: string | null
  counterparty: WalletCounterparty | null
}

/** Clave i18n (bajo `wallet.op.`) y nombre de la contraparte de un movimiento con operacion; null si no tiene. */
export function entryOperationLabel(entry: Pick<WalletEntry, 'operation' | 'counterparty'>): { key: string; name: string | null } | null {
  if (entry.operation === null) return null
  const name = entry.counterparty?.username ?? null
  // Recargar y los movimientos "salientes" de un retiro (la cuenta que pierde) no nombran a nadie: la contraparte es el admin
  // o la accion fue del admin.
  const named = entry.operation === 'send_out' || entry.operation === 'send_in' || entry.operation === 'withdraw_in'
  return { key: entry.operation, name: named ? name : null }
}

export interface WalletBalance {
  currency: string
  /** Saldo: activos menos pasivos (puede ser negativo). */
  balance: number
  assets: number
  liabilities: number
}

export interface WalletTotal {
  currency: string | null
  assets: number
  liabilities: number
}

export interface WalletView {
  kind: WalletKindFilter
  /** `all` o un codigo de moneda. */
  currency: string
  /** Fechas `YYYY-MM-DD` (vacio = sin limite). */
  from: string
  to: string
  search: string
  sortField: WalletSortField
  sortDirection: WalletSortDirection
  /** 1 basada. */
  page: number
  pageSize: number
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

function validDate(value: string): string {
  const text = value.trim()
  return DATE_ONLY.test(text) && !Number.isNaN(new Date(`${text}T00:00:00Z`).getTime()) ? text : ''
}

/** Moneda del filtro: un codigo valido, o null para "todas" (el valor `all` no es una moneda aunque tenga 3 letras). */
export function currencyFilter(value: string): string | null {
  return value.trim().toLowerCase() === 'all' ? null : normalizeCurrency(value)
}

/** Busqueda: espacios colapsados, recortada y acotada. */
export function cleanWalletSearch(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, WALLET_MAX_QUERY_CHARS)
}

/**
 * Parametros de `GET /wallet/entries`. Orden fijo y valores canonicos para que la misma vista siempre dé la misma cadena.
 * `userId` (solo admin): ver los movimientos de otra cuenta. Un rango con `from` posterior a `to` se intercambia.
 */
export function buildWalletQuery(view: WalletView, userId: string | null = null): URLSearchParams {
  const params = new URLSearchParams()
  const size = Math.min(WALLET_MAX_PAGE_SIZE, Math.max(1, Math.floor(view.pageSize) || 1))
  const page = Number.isFinite(view.page) ? Math.max(1, Math.floor(view.page)) : 1
  params.set('limit', String(size))
  params.set('offset', String((page - 1) * size))

  if (view.kind !== 'all') params.set('kind', view.kind)
  const currency = currencyFilter(view.currency)
  if (currency !== null) params.set('currency', currency)
  const q = cleanWalletSearch(view.search)
  if (q !== '') params.set('q', q)

  let from = validDate(view.from)
  let to = validDate(view.to)
  if (from !== '' && to !== '' && from > to) [from, to] = [to, from]
  if (from !== '') params.set('from', from)
  if (to !== '') params.set('to', to)

  params.set('sort', view.sortField)
  params.set('dir', view.sortDirection)
  if (userId !== null && userId !== '') params.set('user_id', userId)
  return params
}

export function walletQueryString(view: WalletView, userId: string | null = null): string {
  return buildWalletQuery(view, userId).toString()
}

/**
 * Cuenta cuyos movimientos se piden: solo el admin puede mirar otra (`accountId` distinto de la propia); para cualquier otro rol,
 * o sin cuenta elegida, es la propia (null). Lo usan la lista y la exportacion para pedir la misma cuenta.
 */
export function otherAccountId(role: string | null, accountId: string | null, ownId: string | null): string | null {
  return role === 'admin' && accountId !== null && accountId !== ownId ? accountId : null
}

/**
 * Parametros de `GET /wallet/entries/export` (f41): los filtros y el orden de la lista (se arma con `buildWalletQuery`) sin
 * `limit` ni `offset`: el servidor exporta todos los movimientos que coinciden. `userId` (solo admin) elige otra cuenta.
 */
export function walletExportParams(view: Omit<WalletView, 'page' | 'pageSize'>, userId: string | null = null): URLSearchParams {
  const params = buildWalletQuery({ ...view, page: 1, pageSize: 1 }, userId)
  params.delete('limit')
  params.delete('offset')
  return params
}

/** Cuantos grupos de filtro restringen la lista (tipo, moneda, fechas, busqueda). El orden no cuenta. */
export function appliedWalletFilterCount(view: Pick<WalletView, 'kind' | 'currency' | 'from' | 'to' | 'search'>): number {
  return (
    (view.kind !== 'all' ? 1 : 0) +
    (currencyFilter(view.currency) !== null ? 1 : 0) +
    (validDate(view.from) !== '' || validDate(view.to) !== '' ? 1 : 0) +
    (cleanWalletSearch(view.search) !== '' ? 1 : 0)
  )
}

// ── Lectura defensiva de respuestas ──────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function wholeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) ? value : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** Un movimiento de la API, o null si no es usable (sin id, tipo, monto entero positivo o fecha). */
export function parseWalletEntry(raw: unknown): WalletEntry | null {
  if (!isRecord(raw)) return null
  const id = text(raw.id)
  const amount = wholeNumber(raw.amount)
  const createdAt = text(raw.created_at)
  const currency = normalizeCurrency(raw.currency)
  if (id === null || amount === null || amount <= 0 || createdAt === null || currency === null) return null
  if (raw.kind !== 'asset' && raw.kind !== 'liability') return null
  return {
    id,
    kind: raw.kind,
    amount,
    currency,
    concept: typeof raw.concept === 'string' ? raw.concept : '',
    source: raw.source === 'admin' ? 'admin' : 'order',
    orderId: text(raw.order_id),
    orderReference: text(raw.order_reference) ?? text(raw.reference),
    reversalOf: text(raw.reversal_of),
    reversed: raw.reversed === true,
    createdAt,
    operation: parseOperation(raw.operation),
    transferId: text(raw.transfer_id),
    counterparty: parseCounterparty(raw.counterparty),
  }
}

function parseOperation(value: unknown): EntryOperation | null {
  return typeof value === 'string' && (ENTRY_OPERATIONS as readonly string[]).includes(value) ? (value as EntryOperation) : null
}

function parseCounterparty(raw: unknown): WalletCounterparty | null {
  if (!isRecord(raw)) return null
  const userId = text(raw.user_id)
  return userId === null ? null : { userId, username: text(raw.username) }
}

/** Un saldo de la API, o null si no es usable. */
export function parseWalletBalance(raw: unknown): WalletBalance | null {
  if (!isRecord(raw)) return null
  const currency = normalizeCurrency(raw.currency)
  const assets = wholeNumber(raw.assets)
  const liabilities = wholeNumber(raw.liabilities)
  const balance = wholeNumber(raw.balance) ?? (assets !== null && liabilities !== null ? assets - liabilities : null)
  if (currency === null || balance === null) return null
  return { currency, balance, assets: assets ?? Math.max(0, balance), liabilities: liabilities ?? Math.max(0, -balance) }
}

export function parseWalletBalances(raw: unknown): WalletBalance[] {
  if (!Array.isArray(raw)) return []
  return raw.map(parseWalletBalance).filter((b): b is WalletBalance => b !== null)
}

/** `GET /wallet`: `{ balances }`. Sin `balances` como arreglo devuelve null (cuenta como fallo). */
export function parseWalletResponse(raw: unknown): WalletBalance[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.balances)) return null
  return parseWalletBalances(raw.balances)
}

function parseTotal(raw: unknown): WalletTotal | null {
  if (!isRecord(raw)) return null
  const assets = wholeNumber(raw.assets)
  const liabilities = wholeNumber(raw.liabilities)
  if (assets === null && liabilities === null) return null
  return { currency: normalizeCurrency(raw.currency), assets: Math.max(0, assets ?? 0), liabilities: Math.max(0, liabilities ?? 0) }
}

export interface WalletEntriesPage {
  entries: WalletEntry[]
  /** Movimientos que cumplen todos los filtros (no solo la pagina). */
  total: number
  /** Totales con los mismos filtros (uno por moneda, o uno solo si el servidor no separa por moneda). */
  totals: WalletTotal[]
}

/**
 * `GET /wallet/entries`: `{ entries, total, totals }`. Sin `entries` como arreglo devuelve null. `total` cae al largo de la
 * pagina y `totals` a vacio si faltan. `totals` puede ser una lista (por moneda) o un solo objeto.
 */
export function parseWalletEntriesResponse(raw: unknown): WalletEntriesPage | null {
  if (!isRecord(raw) || !Array.isArray(raw.entries)) return null
  const entries = raw.entries.map(parseWalletEntry).filter((e): e is WalletEntry => e !== null)
  const total = wholeNumber(raw.total)
  const rawTotals = Array.isArray(raw.totals) ? raw.totals : raw.totals !== undefined ? [raw.totals] : []
  const totals = rawTotals.map(parseTotal).filter((t): t is WalletTotal => t !== null)
  return { entries, total: total !== null && total >= 0 ? total : entries.length, totals }
}

export interface WalletAccount {
  id: string
  name: string
  role: 'admin' | 'agent' | 'client'
  balances: WalletBalance[]
}

export type AccountRoleFilter = 'all' | 'admin' | 'agent' | 'client'
export const ACCOUNT_ROLE_FILTERS: readonly AccountRoleFilter[] = ['all', 'admin', 'agent', 'client']

function parseAccount(raw: unknown): WalletAccount | null {
  if (!isRecord(raw)) return null
  const id = text(raw.id) ?? text(raw.user_id)
  const name = text(raw.username) ?? text(raw.name)
  if (id === null || name === null) return null
  const role = raw.role === 'admin' || raw.role === 'agent' ? raw.role : 'client'
  return { id, name, role, balances: parseWalletBalances(raw.balances) }
}

/** `GET /wallet/accounts`: `{ accounts }`. Sin arreglo devuelve null. */
export function parseAccountsResponse(raw: unknown): WalletAccount[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.accounts)) return null
  return raw.accounts.map(parseAccount).filter((a): a is WalletAccount => a !== null)
}

/**
 * Copia de la cuenta mirada puesta al dia con una lista de cuentas: si la lista la trae (mismo id) se usa esa; si no (otra
 * busqueda, mas de 100 cuentas) se conserva la copia. Devuelve el mismo objeto si nada cambio.
 */
export function freshViewedAccount(current: WalletAccount | null, accounts: readonly WalletAccount[]): WalletAccount | null {
  if (current === null) return null
  const found = accounts.find((a) => a.id === current.id)
  if (!found) return current
  const same = found.name === current.name
    && found.role === current.role
    && found.balances.length === current.balances.length
    && found.balances.every((b, i) => {
      const c = current.balances[i]
      return c !== undefined && b.currency === c.currency && b.balance === c.balance && b.assets === c.assets && b.liabilities === c.liabilities
    })
  return same ? current : found
}

/** Consulta de `GET /wallet/accounts` (filtro por rol y busqueda; el maximo de cuentas por peticion del servidor). */
export function buildAccountsQuery(role: AccountRoleFilter, search: string): string {
  const params = new URLSearchParams()
  params.set('limit', String(WALLET_MAX_PAGE_SIZE))
  if (role !== 'all') params.set('role', role)
  const q = cleanWalletSearch(search)
  if (q !== '') params.set('q', q)
  return params.toString()
}

/** Parametros de `GET /wallet/accounts/export` (f41): los filtros de la lista de cuentas (rol y busqueda) sin `limit`. */
export function accountsExportParams(role: AccountRoleFilter, search: string): URLSearchParams {
  const params = new URLSearchParams(buildAccountsQuery(role, search))
  params.delete('limit')
  return params
}

/** La lista sin la cuenta indicada (el admin no se ofrece como contraparte de si mismo). Misma lista si no hay nada que quitar. */
export function withoutAccount(accounts: readonly WalletAccount[], excludeId: string | null): readonly WalletAccount[] {
  if (excludeId === null || excludeId === '') return accounts
  return accounts.some((a) => a.id === excludeId) ? accounts.filter((a) => a.id !== excludeId) : accounts
}

/** Suma de los saldos de una cuenta en una moneda (0 si no tiene). */
export function balanceIn(balances: readonly WalletBalance[], currency: string): number {
  return balances.find((b) => b.currency === currency)?.balance ?? 0
}

/** Monedas presentes en los saldos (para el filtro de moneda), sin repetir y en orden alfabetico. */
export function currenciesOf(balances: readonly WalletBalance[], selected: string): string[] {
  const set = new Set(balances.map((b) => b.currency))
  const chosen = currencyFilter(selected)
  if (chosen !== null) set.add(chosen)
  return [...set].sort()
}

/** Evento `wallet:updated`: `{ user_id, balances }`. Devuelve null si no es usable. */
export function parseWalletEvent(raw: unknown): { userId: string; balances: WalletBalance[] } | null {
  if (!isRecord(raw)) return null
  const userId = text(raw.user_id)
  if (userId === null) return null
  return { userId, balances: parseWalletBalances(raw.balances) }
}
