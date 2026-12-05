// Convencion de `details` de una orden (JSON libre del backend). Todas las claves reconocidas son opcionales y la UI
// nunca falla si faltan o traen otro tipo: lo inesperado se ignora. Logica pura, sin React ni stores, para probarla sola.
// Solo importa tipos del store, asi las pruebas de node la cargan sola.
import type { Order } from '../store/orderStore'
import { formatNumericDateTime } from './dateFormat.ts'
import { formatMinor, isSupportedCurrency, numberToMinor } from './money.ts'

export type OrderStatus = Order['status']
export type OrderPriority = 'low' | 'normal' | 'high' | 'urgent'

export const ORDER_PRIORITIES: readonly OrderPriority[] = ['low', 'normal', 'high', 'urgent']

/** Estados de una orden en orden de avance (el cancelado queda fuera del camino feliz). */
export const ORDER_FLOW: readonly OrderStatus[] = ['pending', 'active', 'taken', 'completed', 'settled']

/**
 * Estados en los que la orden ya no se considera vencida ni retrasada: el trabajo termino (`completed`, aunque aun pueda pasar a
 * `settled` por el pago) o la orden se cerro (`settled`, `cancelled`).
 */
export function isFinalOrderStatus(status: OrderStatus): boolean {
  return status === 'completed' || status === 'settled' || status === 'cancelled'
}

/** Claves que la UI muestra con diseno propio: no se repiten en la lista de detalles. */
const KNOWN_KEYS: ReadonlySet<string> = new Set(['priority', 'amount', 'currency', 'reference', 'notes', 'due_at'])

const MAX_REFERENCE = 24
const MAX_TEXT = 300
const MAX_JSON = 120

type DetailsLike = Record<string, unknown> | null | undefined
type OrderLike = { id: string; reference?: unknown; details?: DetailsLike }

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
  // Moneda de la lista cerrada: simbolo y decimales propios (CLP y COP sin decimales), igual que el resto del wallet.
  if (value.currency && isSupportedCurrency(value.currency)) {
    const minor = numberToMinor(value.amount, value.currency)
    if (minor !== null) return formatMinor(minor, value.currency, locale)
  }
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

/** Codigo corto visible: `order.reference` (ORD-...), si no `details.reference`, si no los 6 primeros caracteres del id en mayusculas. */
export function readReference(order: OrderLike): string {
  const own = cleanText(order.reference, MAX_REFERENCE) ?? cleanText(asRecord(order.details).reference, MAX_REFERENCE)
  if (own !== null) return own
  return String(order.id ?? '').slice(0, 6).toUpperCase()
}

export interface OrderPayment {
  provider: string | null
  /** Id de pago del comercio (texto libre, no unico). */
  id: string | null
  /** Estado tal como lo informo el comercio ("paid", ...). */
  status: string | null
}

/**
 * Pago de una orden que llego por la API de ingreso (`details.payment`). Cada campo se lee por separado: un tipo
 * inesperado se ignora (queda en null) y sin ningun campo usable devuelve null. Nunca lanza.
 */
export function readPayment(details: DetailsLike): OrderPayment | null {
  const raw = asRecord(details).payment
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const payment: OrderPayment = {
    provider: cleanText(record.provider, 40),
    id: cleanText(record.id, 200),
    status: cleanText(record.status, 40),
  }
  return payment.provider === null && payment.id === null && payment.status === null ? null : payment
}

/** La orden trae un pago confirmado (`payment.status === "paid"`). */
export function isPaid(details: DetailsLike): boolean {
  return readPayment(details)?.status?.toLowerCase() === 'paid'
}

export interface OrderItem {
  sku: string | null
  name: string | null
  /** Cantidad (numero finito) o null si no vino como numero. */
  quantity: number | null
  /** Importe unitario (numero finito) o null. */
  unitAmount: number | null
}

const MAX_ITEMS = 50

/**
 * Articulos de una orden (`details.items`). Se ignora lo que no sea un arreglo y cada elemento que no sea un objeto o que
 * no tenga ni `sku` ni `name` utilizables. Los campos con otro tipo quedan en null. Maximo 50. Nunca lanza.
 */
export function readItems(details: DetailsLike): OrderItem[] {
  const raw = asRecord(details).items
  if (!Array.isArray(raw)) return []
  const items: OrderItem[] = []
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const record = entry as Record<string, unknown>
    const sku = cleanText(record.sku, 60)
    const name = cleanText(record.name, 120)
    if (sku === null && name === null) continue
    const quantity = typeof record.quantity === 'number' && Number.isFinite(record.quantity) ? record.quantity : null
    const unitAmount = typeof record.unit_amount === 'number' && Number.isFinite(record.unit_amount) ? record.unit_amount : null
    items.push({ sku, name, quantity, unitAmount })
    if (items.length >= MAX_ITEMS) break
  }
  return items
}

/** Origen de la orden: `api` solo si el servidor lo dice; cualquier otro valor (o su ausencia) es `chat`. */
export function readSource(order: { source?: unknown }): 'chat' | 'api' {
  return order.source === 'api' ? 'api' : 'chat'
}

/** Comprador sin cuenta en el chat: el servidor manda `client_id` nulo. Si el campo falta no se asume invitado. */
export function isGuestOrder(order: { client_id?: string | null }): boolean {
  return order.client_id === null
}

/** Texto de un campo externo opcional (correo, referencia) o null. Recorta y limita el largo. */
export function readExternalText(value: unknown, max = 254): string | null {
  return cleanText(value, max)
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
  return due !== null && dueEndMs(due) < now
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Instante limite de una fecha limite. Una fecha sin hora (YYYY-MM-DD) vence al final de ESE dia en hora local (no a las
 * 00:00 UTC, que adelantaria o atrasaria el vencimiento segun la zona). Con hora se usa tal cual.
 */
export function dueEndMs(due: string): number {
  const match = DATE_ONLY.exec(due.trim())
  if (match === null) return new Date(due).getTime()
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999).getTime()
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
  // `payment` e `items` tienen seccion propia solo si su contenido es usable; si no, caen en los detalles como cualquier clave.
  const hasPayment = readPayment(details) !== null
  const hasItems = readItems(details).length > 0
  for (const [key, raw] of Object.entries(asRecord(details))) {
    if (key.startsWith('_') || KNOWN_KEYS.has(key)) continue
    if ((key === 'payment' && hasPayment) || (key === 'items' && hasItems)) continue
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
 * Linea de progreso pending > active > taken > completed > settled. Completada: llega hasta su paso y "Completada y pagada" queda
 * pendiente; solo `settled` tiene todos los pasos hechos.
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
    if (status === 'settled') return { id, state: 'done' }
    if (status === 'completed' && i <= lastDone) return { id, state: 'done' }
    if (i < lastDone) return { id, state: 'done' }
    return { id, state: i === lastDone ? 'current' : 'todo' }
  })
  return { steps, cancelled }
}
