// Logica pura de la lista de Ordenes: filtrar, ordenar, buscar y contar. Sin React ni stores, para probarla sola.
// Solo importa tipos del store, asi las pruebas de node la cargan sola. Nada muta los arreglos recibidos.
import type { Order } from '../store/orderStore'
import { ORDER_PRIORITIES, readAmount, readPriority, readReference, type OrderPriority, type OrderStatus } from './orderDetails.ts'
import { buildSearchText, filterBySearchIndex } from './searchText.ts'

export type PriorityFilter = 'all' | OrderPriority
export type AssignmentFilter = 'all' | 'mine' | 'unassigned'
export type OrderSortField = 'activity' | 'created' | 'amount' | 'priority'
export type OrderSortDirection = 'desc' | 'asc'

export const ALL_ORDER_STATUSES: readonly OrderStatus[] = ['pending', 'active', 'taken', 'completed', 'cancelled']
/** Estados no finales: lo que se lista por defecto. */
export const DEFAULT_ORDER_STATUSES: readonly OrderStatus[] = ['pending', 'active', 'taken']
/** De mayor a menor urgencia, para las pildoras. */
export const PRIORITY_FILTERS: readonly PriorityFilter[] = ['all', 'urgent', 'high', 'normal', 'low']
export const ASSIGNMENT_FILTERS: readonly AssignmentFilter[] = ['all', 'mine', 'unassigned']
export const ORDER_SORT_FIELDS: readonly OrderSortField[] = ['activity', 'created', 'amount', 'priority']

export const DEFAULT_ORDER_SORT_FIELD: OrderSortField = 'activity'
export const DEFAULT_ORDER_SORT_DIRECTION: OrderSortDirection = 'desc'
export const DEFAULT_PRIORITY_FILTER: PriorityFilter = 'all'
export const DEFAULT_ASSIGNMENT_FILTER: AssignmentFilter = 'all'

export interface OrderFilterState {
  /** Vacio = todos los estados. */
  statuses: readonly OrderStatus[]
  /** Vacio = todos los tipos. */
  types: readonly string[]
  priority: PriorityFilter
  assignment: AssignmentFilter
}

type FilterableOrder = Pick<Order, 'status' | 'type' | 'details' | 'agent_id'>
type SortableOrder = Pick<Order, 'id' | 'details' | 'created_at' | 'updated_at'>

/** Prioridad efectiva: una orden sin prioridad declarada cuenta como `normal`. */
export function effectivePriority(order: Pick<Order, 'details'>): OrderPriority {
  return readPriority(order.details) ?? 'normal'
}

/**
 * Aplica estado, tipo, prioridad y asignacion a la vez. `userId` es la persona que mira (para "Mias").
 * Sin `userId`, "Mias" no coincide con nada.
 */
export function filterOrders<T extends FilterableOrder>(
  orders: readonly T[],
  filters: OrderFilterState,
  userId: string | null,
): T[] {
  return orders.filter((o) => {
    if (filters.statuses.length > 0 && !filters.statuses.includes(o.status)) return false
    if (filters.types.length > 0 && !filters.types.includes(o.type)) return false
    if (filters.priority !== 'all' && effectivePriority(o) !== filters.priority) return false
    if (filters.assignment === 'unassigned' && o.agent_id) return false
    if (filters.assignment === 'mine' && (userId === null || o.agent_id !== userId)) return false
    return true
  })
}

function timeOf(order: SortableOrder, field: 'activity' | 'created'): number {
  return new Date(field === 'activity' ? order.updated_at : order.created_at).getTime()
}

function priorityRank(order: Pick<Order, 'details'>): number {
  return ORDER_PRIORITIES.indexOf(effectivePriority(order))
}

function compareIds(a: SortableOrder, b: SortableOrder): number {
  if (a.id === b.id) return 0
  return a.id < b.id ? -1 : 1
}

/**
 * Ordena por actividad (updated_at), creacion, importe o prioridad. Estable y determinista: ante empate desempata por
 * id ascendente sin importar el sentido. Lo que no tiene valor (fecha invalida, sin importe) va siempre al final.
 * No muta el arreglo.
 */
export function sortOrders<T extends SortableOrder>(
  orders: readonly T[],
  field: OrderSortField,
  direction: OrderSortDirection,
): T[] {
  const sign = direction === 'desc' ? -1 : 1
  const value = (o: T): number => {
    if (field === 'amount') return readAmount(o.details)?.amount ?? Number.NaN
    if (field === 'priority') return priorityRank(o)
    return timeOf(o, field)
  }
  return [...orders].sort((a, b) => {
    const va = value(a)
    const vb = value(b)
    const aBad = Number.isNaN(va)
    const bBad = Number.isNaN(vb)
    if (aBad !== bBad) return aBad ? 1 : -1
    if (!aBad && va !== vb) return (va - vb) * sign
    return compareIds(a, b)
  })
}

/** Texto buscable de una orden: titulo, referencia, tipo, cliente y agente. */
export function orderSearchText(order: Pick<Order, 'id' | 'title' | 'type' | 'client_name' | 'agent_name' | 'details'>): string {
  return buildSearchText([order.title, readReference(order), order.type, order.client_name, order.agent_name])
}

type SearchableOrder = Parameters<typeof orderSearchText>[0]

/** Indice paralelo a la lista: un texto buscable por orden. Se recalcula solo cuando cambia la lista. */
export function buildOrderSearchIndex(orders: readonly SearchableOrder[]): string[] {
  return orders.map(orderSearchText)
}

/** Busqueda por todas las palabras (AND) sobre un indice ya calculado. Cadena vacia = sin filtro. */
export function searchOrders<T>(orders: readonly T[], index: readonly string[], query: unknown): readonly T[] {
  return filterBySearchIndex(orders, index, query)
}

/** Cuantas ordenes hay por estado (todos los estados presentes, con 0 si no hay). */
export function countByStatus(orders: readonly Pick<Order, 'status'>[]): Record<OrderStatus, number> {
  const counts: Record<OrderStatus, number> = { pending: 0, active: 0, taken: 0, completed: 0, cancelled: 0 }
  for (const o of orders) {
    if (o.status in counts) counts[o.status] += 1
  }
  return counts
}

/** Tipos presentes en los datos, sin repetir y en orden alfabetico (sin distinguir mayusculas). */
export function typesOf(orders: readonly Pick<Order, 'type'>[]): string[] {
  const unique = new Set<string>()
  for (const o of orders) {
    if (typeof o.type === 'string' && o.type !== '') unique.add(o.type)
  }
  return [...unique].sort((a, b) => {
    const x = a.toLowerCase()
    const y = b.toLowerCase()
    if (x !== y) return x < y ? -1 : 1
    return a < b ? -1 : a > b ? 1 : 0
  })
}

/**
 * Cuantos grupos de filtro restringen la lista (estado, tipo, prioridad, asignacion). Estado vacio o con todos los
 * estados no restringe. `showAssignment` en false (cliente) ignora la asignacion. El orden no cuenta.
 */
export function appliedOrderFilterCount(filters: OrderFilterState, showAssignment = true): number {
  const statuses = new Set(filters.statuses.filter((s) => ALL_ORDER_STATUSES.includes(s)))
  const statusRestricts = statuses.size > 0 && statuses.size < ALL_ORDER_STATUSES.length
  return (
    (statusRestricts ? 1 : 0) +
    (filters.types.length > 0 ? 1 : 0) +
    (filters.priority !== 'all' ? 1 : 0) +
    (showAssignment && filters.assignment !== 'all' ? 1 : 0)
  )
}
