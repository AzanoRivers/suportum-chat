// Consulta de la lista de Ordenes dirigida por el servidor. Funciones puras, sin React ni stores: convierten la vista
// (orderViewStore) en los parametros de `GET /api/v1/orders` y leen su respuesta de forma defensiva. La vista sigue siendo
// la fuente de verdad; la cadena canonica sirve tambien para comparar dos consultas (misma cadena = misma consulta).
import type { Order } from '../store/orderStore'
import type { OrderStatus } from './orderDetails.ts'
import { paymentStateParam } from './orderExecution.ts'
import {
  ALL_ORDER_STATUSES,
  type AssignmentFilter,
  type OrderSortDirection,
  type OrderSortField,
  type PriorityFilter,
  type SourceFilter,
} from './orderView.ts'

/** La busqueda se aplica tras esta pausa de escritura (los demas cambios piden de inmediato). */
export const ORDER_SEARCH_DEBOUNCE_MS = 300
/** Pausa antes de volver a pedir la lista por un evento en vivo (varios eventos seguidos = una peticion). */
export const ORDER_REFETCH_DEBOUNCE_MS = 600
/** Limites del contrato del servidor. */
export const MAX_QUERY_CHARS = 100
export const MAX_TYPE_FILTERS = 20
export const MAX_LISTED_TYPES = 50
/** Ordenes que se piden para buscar repeticiones de un id de pago (la propia cuenta como una). */
export const PAYMENT_LOOKUP_LIMIT = 10

export interface OrderQueryView {
  statuses: readonly OrderStatus[]
  types: readonly string[]
  priority: PriorityFilter
  assignment: AssignmentFilter
  source: SourceFilter
  /** Estados de pago elegidos (`none` = sin estado). Solo staff; ausente o vacio = sin filtro. */
  paymentStates?: readonly string[]
  search: string
  sortField: OrderSortField
  sortDirection: OrderSortDirection
  /** 1 basada. */
  page: number
  pageSize: number
}

function safePage(page: number): number {
  return Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1
}

/**
 * Parametros de la peticion. Orden fijo y valores canonicos (estados en su orden natural, vacio o todos = sin filtro) para que
 * la misma vista siempre produzca la misma cadena. Asignacion y origen son solo del staff: un cliente no los manda.
 */
export function buildOrderQuery(view: OrderQueryView, staff: boolean): URLSearchParams {
  const params = new URLSearchParams()
  const size = Math.max(1, Math.floor(view.pageSize) || 1)
  params.set('limit', String(size))
  params.set('offset', String((safePage(view.page) - 1) * size))

  const statuses = ALL_ORDER_STATUSES.filter((s) => view.statuses.includes(s))
  if (statuses.length > 0 && statuses.length < ALL_ORDER_STATUSES.length) params.set('status', statuses.join(','))

  const types = view.types.filter((t) => typeof t === 'string' && t !== '' && !t.includes(',')).slice(0, MAX_TYPE_FILTERS)
  if (types.length > 0) params.set('type', types.join(','))

  if (view.priority !== 'all') params.set('priority', view.priority)
  if (staff && view.assignment !== 'all') params.set('assignment', view.assignment)
  if (staff && view.source !== 'all') params.set('source', view.source)

  const payment = staff ? paymentStateParam(view.paymentStates ?? []) : ''
  if (payment !== '') params.set('payment_state', payment)

  const q = view.search.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_CHARS)
  if (q !== '') params.set('q', q)

  params.set('sort', view.sortField)
  params.set('dir', view.sortDirection)
  return params
}

/** Cadena canonica de la consulta: es la llave de comparacion y lo que se pide al servidor. */
export function orderQueryString(view: OrderQueryView, staff: boolean): string {
  return buildOrderQuery(view, staff).toString()
}

/**
 * Parametros de `GET /orders/export` (f41): exactamente los filtros y el orden de la consulta de la lista (se arma con
 * `buildOrderQuery`, sin duplicar la logica) pero sin `limit` ni `offset`: el servidor exporta todas las filas que coinciden.
 */
export function orderExportParams(view: Omit<OrderQueryView, 'page' | 'pageSize'>, staff: boolean): URLSearchParams {
  const params = buildOrderQuery({ ...view, page: 1, pageSize: 1 }, staff)
  params.delete('limit')
  params.delete('offset')
  return params
}

/**
 * La vista muestra lo mas nuevo arriba: pagina 1, orden por actividad o creacion descendente y sin busqueda. Una orden creada
 * en vivo entra ahi, asi que basta con volver a pedir la lista para mostrarla.
 */
export function isNewestFirstPage(view: Pick<OrderQueryView, 'page' | 'sortField' | 'sortDirection' | 'search'>): boolean {
  return (
    safePage(view.page) === 1 &&
    view.sortDirection === 'desc' &&
    (view.sortField === 'activity' || view.sortField === 'created') &&
    view.search.trim() === ''
  )
}

/** Consulta para buscar otras ordenes con el mismo id de pago (la busqueda del servidor cubre `payment_id`). */
export function paymentLookupQuery(paymentId: string): string {
  const params = new URLSearchParams()
  params.set('q', paymentId.trim().slice(0, MAX_QUERY_CHARS))
  params.set('limit', String(PAYMENT_LOOKUP_LIMIT))
  return params.toString()
}

export interface OrderListPage {
  /** Solo la pagina pedida. */
  orders: Order[]
  /** Cuantas cumplen todos los filtros (no solo la pagina). */
  total: number
  /** Ordenes por estado con todos los filtros MENOS el de estado. */
  counts: Record<OrderStatus, number>
  /** Tipos presentes con todos los filtros MENOS el de tipo (alfabeticos). */
  types: string[]
}

export function emptyStatusCounts(): Record<OrderStatus, number> {
  return { pending: 0, active: 0, taken: 0, completed: 0, settled: 0, cancelled: 0 }
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

/**
 * Lee la respuesta del listado sin confiar en su forma. Sin `orders` como arreglo devuelve null (cuenta como fallo). Los campos
 * aditivos que falten caen a valores neutros: `total` al largo de la pagina, `counts` a ceros y `types` a vacio.
 */
export function parseOrderListResponse(raw: unknown): OrderListPage | null {
  if (typeof raw !== 'object' || raw === null) return null
  const data = raw as Record<string, unknown>
  if (!Array.isArray(data.orders)) return null
  const orders = data.orders.filter(
    (o): o is Order => typeof o === 'object' && o !== null && typeof (o as { id?: unknown }).id === 'string',
  )

  const counts = emptyStatusCounts()
  const rawCounts = typeof data.counts === 'object' && data.counts !== null ? (data.counts as Record<string, unknown>) : {}
  for (const status of ALL_ORDER_STATUSES) counts[status] = count(rawCounts[status])

  const rawTypes = Array.isArray(data.types) ? data.types : []
  const types = rawTypes.filter((t): t is string => typeof t === 'string' && t !== '').slice(0, MAX_LISTED_TYPES)

  return { orders, total: typeof data.total === 'number' ? count(data.total) : orders.length, counts, types }
}

/**
 * Tipos para las pildoras: los del servidor mas los seleccionados que ya no aparezcan (un tipo elegido sin resultados sigue
 * visible y se puede quitar del filtro). Sin repetir y en orden alfabetico sin distinguir mayusculas.
 */
export function typesWithSelected(types: readonly string[], selected: readonly string[]): string[] {
  const unique = new Set<string>()
  for (const type of [...types, ...selected]) {
    if (typeof type === 'string' && type !== '') unique.add(type)
  }
  return [...unique].sort((a, b) => {
    const x = a.toLowerCase()
    const y = b.toLowerCase()
    if (x !== y) return x < y ? -1 : 1
    return a < b ? -1 : a > b ? 1 : 0
  })
}

/** Suma de los contadores: ordenes que pasan todos los filtros salvo el de estado. */
export function sumCounts(counts: Record<OrderStatus, number>): number {
  return ALL_ORDER_STATUSES.reduce((sum, status) => sum + counts[status], 0)
}
