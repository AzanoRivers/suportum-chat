// Vista de la lista de Ordenes: opciones, defectos y reglas que sigue usando la interfaz. Filtrar, buscar, ordenar y paginar
// ocurre en el servidor (ver orderQuery.ts). Sin React ni stores, para probarla sola.
import type { OrderPriority, OrderStatus } from './orderDetails.ts'

export type PriorityFilter = 'all' | OrderPriority
export type AssignmentFilter = 'all' | 'mine' | 'unassigned'
export type SourceFilter = 'all' | 'chat' | 'api'
export type OrderSortField = 'activity' | 'created' | 'amount' | 'priority' | 'estimated'
export type OrderSortDirection = 'desc' | 'asc'

export const ALL_ORDER_STATUSES: readonly OrderStatus[] = ['pending', 'active', 'taken', 'completed', 'settled', 'cancelled']
/** Estados no finales: lo que se lista por defecto. */
export const DEFAULT_ORDER_STATUSES: readonly OrderStatus[] = ['pending', 'active', 'taken']
/** De mayor a menor urgencia, para las pildoras. */
export const PRIORITY_FILTERS: readonly PriorityFilter[] = ['all', 'urgent', 'high', 'normal', 'low']
export const ASSIGNMENT_FILTERS: readonly AssignmentFilter[] = ['all', 'mine', 'unassigned']
/** Origen de la orden (solo staff): todas, creadas en el chat o enviadas por el sitio (Web). */
export const SOURCE_FILTERS: readonly SourceFilter[] = ['all', 'chat', 'api']
export const ORDER_SORT_FIELDS: readonly OrderSortField[] = ['activity', 'created', 'amount', 'priority', 'estimated']

export const DEFAULT_ORDER_SORT_FIELD: OrderSortField = 'activity'
export const DEFAULT_ORDER_SORT_DIRECTION: OrderSortDirection = 'desc'
export const DEFAULT_PRIORITY_FILTER: PriorityFilter = 'all'
export const DEFAULT_ASSIGNMENT_FILTER: AssignmentFilter = 'all'
export const DEFAULT_SOURCE_FILTER: SourceFilter = 'all'

export interface OrderFilterState {
  /** Vacio = todos los estados. */
  statuses: readonly OrderStatus[]
  /** Vacio = todos los tipos. */
  types: readonly string[]
  priority: PriorityFilter
  assignment: AssignmentFilter
  /** Ausente = todos los origenes. */
  source?: SourceFilter
  /** Estados de pago elegidos (solo staff). Ausente o vacio = sin filtro. */
  paymentStates?: readonly string[]
}

/**
 * Cuantos grupos de filtro restringen la lista (estado, tipo, prioridad, asignacion, origen). Estado vacio o con todos los
 * estados no restringe. `showAssignment` en false (cliente) ignora la asignacion y el origen. El orden no cuenta.
 */
export function appliedOrderFilterCount(filters: OrderFilterState, showAssignment = true): number {
  const statuses = new Set(filters.statuses.filter((s) => ALL_ORDER_STATUSES.includes(s)))
  const statusRestricts = statuses.size > 0 && statuses.size < ALL_ORDER_STATUSES.length
  return (
    (statusRestricts ? 1 : 0) +
    (filters.types.length > 0 ? 1 : 0) +
    (filters.priority !== 'all' ? 1 : 0) +
    (showAssignment && filters.assignment !== 'all' ? 1 : 0) +
    (showAssignment && filters.source !== undefined && filters.source !== 'all' ? 1 : 0) +
    (showAssignment && (filters.paymentStates?.length ?? 0) > 0 ? 1 : 0)
  )
}

/** Atajo "Asignadas a mi" de la barra (f41): activo alterna a todas; cualquier otro valor pasa a las propias. */
export function toggleMineAssignment(current: AssignmentFilter): AssignmentFilter {
  return current === 'mine' ? 'all' : 'mine'
}

/** Estado vacio de la lista: hay ordenes, no hay ninguna en el proyecto, o hay pero ninguna pasa los filtros. */
export type ListEmptyKind = 'none' | 'empty' | 'noMatch'

/** Hay algun filtro distinto del de estado (tipo, prioridad, asignacion, origen o busqueda). */
export function hasNonStatusFilters(
  view: {
    types: readonly string[]
    priority: PriorityFilter
    assignment: AssignmentFilter
    source: SourceFilter
    search: string
    paymentStates?: readonly string[]
  },
  staff: boolean,
): boolean {
  return (
    view.types.length > 0 ||
    view.priority !== 'all' ||
    view.search.trim() !== '' ||
    (staff && (view.assignment !== 'all' || view.source !== 'all' || (view.paymentStates?.length ?? 0) > 0))
  )
}

/**
 * Que mostrar cuando la pagina viene vacia. `total` cuenta lo que pasa todos los filtros; `statusTotal` lo que pasa todos salvo
 * el de estado (suma de `counts`). Sin filtros distintos del de estado y sin nada en ningun estado, el proyecto no tiene ordenes.
 */
export function listEmptyKind(total: number, statusTotal: number, nonStatusFilters: boolean): ListEmptyKind {
  if (total > 0) return 'none'
  return !nonStatusFilters && statusTotal === 0 ? 'empty' : 'noMatch'
}

/**
 * Accion del estado "ninguna coincide": con filtros de tipo, prioridad, asignacion, origen o busqueda, limpiarlos; si solo
 * restringe el estado, "Ver todas" (estados vacios = todos), que tambien muestra las finales.
 */
export function noMatchAction(nonStatusFilters: boolean): 'clear' | 'showAll' {
  return nonStatusFilters ? 'clear' : 'showAll'
}
