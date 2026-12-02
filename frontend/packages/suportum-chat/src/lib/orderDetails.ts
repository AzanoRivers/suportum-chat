// Convencion de `details` de una orden (JSON libre del backend). Todas las claves reconocidas son opcionales y la UI
// nunca falla si faltan o traen otro tipo: lo inesperado se ignora. Logica pura, sin React ni stores, para probarla sola.
// Solo importa tipos del store, asi las pruebas de node la cargan sola.
import type { Order } from '../store/orderStore'
import { formatNumericDateTime } from './dateFormat.ts'

export type OrderStatus = Order['status']
export type OrderPriority = 'low' | 'normal' | 'high' | 'urgent'

export const ORDER_PRIORITIES: readonly OrderPriority[] = ['low', 'normal', 'high', 'urgent']

/** Estados de una orden en orden de avance (el cancelado queda fuera del camino feliz). */
export const ORDER_FLOW: readonly OrderStatus[] = ['pending', 'active', 'taken', 'completed']

/** Estados finales: una orden en ellos ya no se considera vencida. */
export function isFinalOrderStatus(status: OrderStatus): boolean {
  return status === 'completed' || status === 'cancelled'
}

/** Claves que la UI muestra con diseno propio: no se repiten en la lista de detalles. */
const KNOWN_KEYS: ReadonlySet<string> = new Set(['priority', 'amount', 'currency', 'reference', 'notes', 'due_at'])

const MAX_REFERENCE = 24
const MAX_TEXT = 300
const MAX_JSON = 120

type DetailsLike = Record<string, unknown> | null | undefined
type OrderLike = { id: string; details?: DetailsLike }

function asRecord(details: unknown): Record<string, unknown> {
  return details !== null && typeof details === 'object' && !Array.isArray(details)
    ? (details as Record<string, unknown>)
    : {}
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text === '') return null
  return text.length > max ? `${text.slice(0, max)}...` : text
}

/** Prioridad reconocida o null. Cualquier otro valor se ignora. */
export function readPriority(details: DetailsLike): OrderPriority | null {
  const value = asRecord(details).priority
  return typeof value === 'string' && (ORDER_PRIORITIES as readonly string[]).includes(value)
    ? (value as OrderPriority)
    : null
}

export interface OrderAmount {
  amount: number
  /** Codigo de moneda en mayusculas, o null si no hay (o no es un texto usable). */
  currency: string | null
}

/** Importe (numero finito) y su moneda. Sin importe valido devuelve null. */
export function readAmount(details: DetailsLike): OrderAmount | null {
  const record = asRecord(details)
  const raw = record.amount
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  const currency = cleanText(record.currency, 8)
  return { amount: raw, currency: currency === null ? null : currency.toUpperCase() }
}

/** Importe con formato local. Con un codigo de moneda invalido para Intl cae a "importe CODIGO". Nunca lanza. */
export function formatAmount(value: OrderAmount, locale: string): string {
  const tag = locale === 'es' ? 'es-ES' : 'en-US'
  try {
    if (value.currency) {
      return new Intl.NumberFormat(tag, { style: 'currency', currency: value.currency }).format(value.amount)
    }
    return new Intl.NumberFormat(tag, { maximumFractionDigits: 2 }).format(value.amount)
  } catch {
    const plain = String(value.amount)
    return value.currency ? `${plain} ${value.currency}` : plain
  }
}

/** Codigo corto visible: `details.reference` si es texto, si no los 6 primeros caracteres del id en mayusculas. */
export function readReference(order: OrderLike): string {
  const own = cleanText(asRecord(order.details).reference, MAX_REFERENCE)
  if (own !== null) return own
  return String(order.id ?? '').slice(0, 6).toUpperCase()
}

/** Notas de la orden (texto) o null. */
export function readNotes(details: DetailsLike): string | null {
  return cleanText(asRecord(details).notes, 2000)
}

/** Fecha limite como texto ISO original si es una fecha valida, si no null. */
export function readDueAt(details: DetailsLike): string | null {
  const value = asRecord(details).due_at
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text !== '' && !Number.isNaN(new Date(text).getTime()) ? text : null
}

/** Vencida: tiene fecha limite ya pasada y la orden no esta completed ni cancelled. `now` en milisegundos. */
export function isOverdue(order: { status: OrderStatus; details?: DetailsLike }, now: number): boolean {
  if (isFinalOrderStatus(order.status)) return false
  const due = readDueAt(order.details)
  return due !== null && new Date(due).getTime() < now
}

/** "device_model" y "warehouse-id" pasan a "Device model" y "Warehouse id". */
export function humanizeKey(key: string): string {
  const spaced = key.replace(/[_-]+/g, ' ').trim()
  return spaced === '' ? key : spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

function compactJson(value: unknown): string {
  let text: string
  try {
    text = JSON.stringify(value) ?? ''
  } catch {
    text = ''
  }
  return text.length > MAX_JSON ? `${text.slice(0, MAX_JSON)}...` : text
}

export interface DetailLabels {
  yes?: string
  no?: string
}

export interface ExtraDetail {
  key: string
  label: string
  value: string
}

/** Valor de un detalle como texto de React (nunca HTML). Vacio si no hay nada que mostrar. */
function formatValue(value: unknown, labels: DetailLabels): string {
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === '') return ''
    if (ISO_DATE.test(text) && !Number.isNaN(new Date(text).getTime())) return formatNumericDateTime(text)
    return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}...` : text
  }
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'boolean') return value ? (labels.yes ?? 'Yes') : (labels.no ?? 'No')
  if (value !== null && typeof value === 'object') return compactJson(value)
  return ''
}

/**
 * Pares etiqueta/valor para el detalle: todas las claves menos las reconocidas (que tienen diseno propio) y las que
 * empiezan por `_` (internas). Los valores vacios o nulos se omiten. Conserva el orden de las claves.
 */
export function extraDetails(details: DetailsLike, labels: DetailLabels = {}): ExtraDetail[] {
  const result: ExtraDetail[] = []
  for (const [key, raw] of Object.entries(asRecord(details))) {
    if (key.startsWith('_') || KNOWN_KEYS.has(key)) continue
    const value = formatValue(raw, labels)
    if (value === '') continue
    result.push({ key, label: humanizeKey(key), value })
  }
  return result
}

export type ProgressState = 'done' | 'current' | 'todo'

export interface ProgressStep {
  id: OrderStatus
  state: ProgressState
}

export interface OrderProgress {
  steps: ProgressStep[]
  /** La orden esta cancelada: se agrega un paso final "Cancelada". */
  cancelled: boolean
}

/**
 * Linea de progreso pending > active > taken > completed. Una completada tiene todos los pasos hechos.
 * Cancelada: no hay historial de estados, asi que el tramo recorrido se deduce: con agente asignado llego al menos
 * hasta "taken", sin agente solo consta "pending". Solo se listan los pasos recorridos, todos hechos, y el final es "Cancelada".
 */
export function orderProgress(status: OrderStatus, hasAgent: boolean): OrderProgress {
  const cancelled = status === 'cancelled'
  const lastDone = cancelled
    ? (hasAgent ? ORDER_FLOW.indexOf('taken') : ORDER_FLOW.indexOf('pending'))
    : ORDER_FLOW.indexOf(status)
  if (cancelled) {
    return { steps: ORDER_FLOW.slice(0, lastDone + 1).map((id): ProgressStep => ({ id, state: 'done' })), cancelled }
  }
  const steps = ORDER_FLOW.map((id, i): ProgressStep => {
    if (status === 'completed') return { id, state: 'done' }
    if (i < lastDone) return { id, state: 'done' }
    return { id, state: i === lastDone ? 'current' : 'todo' }
  })
  return { steps, cancelled }
}
