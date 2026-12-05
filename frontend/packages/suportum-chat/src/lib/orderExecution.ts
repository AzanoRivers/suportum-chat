// Ejecucion de la orden (f26): entrega estimada, estado de pago interno y detalles adicionales. Funciones puras, sin React ni
// stores, para probarlas solas. Toda lectura es defensiva: un campo ausente o con otro tipo cae a un valor neutro.
import { isFinalOrderStatus, type OrderStatus } from './orderDetails.ts'

// ── Entrega estimada ─────────────────────────────────────────────

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Atajos del editor de entrega estimada. */
export type EstimateShortcutId = 'h2' | 'd1' | 'd3' | 'w1'
export const ESTIMATE_SHORTCUTS: readonly { id: EstimateShortcutId; ms: number }[] = [
  { id: 'h2', ms: 2 * HOUR },
  { id: 'd1', ms: DAY },
  { id: 'd3', ms: 3 * DAY },
  { id: 'w1', ms: 7 * DAY },
]

/** Limites que acepta el servidor: no antes de hace 1 dia ni despues de 2 anos. */
export const ESTIMATE_MIN_PAST_MS = DAY
export const ESTIMATE_MAX_FUTURE_MS = 2 * 365 * DAY

/** Fecha ISO (UTC) del atajo contado desde `now`. */
export function shortcutEstimate(id: EstimateShortcutId, now: number): string {
  const found = ESTIMATE_SHORTCUTS.find((s) => s.id === id)
  return new Date(now + (found?.ms ?? 0)).toISOString()
}

/** Entrega estimada de la orden como texto ISO original si es una fecha valida, si no null. */
export function readEstimatedAt(order: { estimated_at?: unknown }): string | null {
  const value = order.estimated_at
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text !== '' && !Number.isNaN(new Date(text).getTime()) ? text : null
}

/** El instante (ms) esta dentro de lo que acepta el servidor. */
export function estimateInRange(ms: number, now: number): boolean {
  return Number.isFinite(ms) && ms >= now - ESTIMATE_MIN_PAST_MS && ms <= now + ESTIMATE_MAX_FUTURE_MS
}

/**
 * Retrasada: tiene entrega estimada ya pasada y la orden no esta completada ni cancelada. Es distinta de "vencida", que mira
 * la fecha limite del comercio (`details.due_at`).
 */
export function isLate(order: { status: OrderStatus; estimated_at?: unknown }, now: number): boolean {
  if (isFinalOrderStatus(order.status)) return false
  const iso = readEstimatedAt(order)
  return iso !== null && new Date(iso).getTime() < now
}

export type EstimateUnit = 'now' | 'minutes' | 'hours' | 'days'
export interface EstimateRemaining {
  /** La fecha ya paso. */
  past: boolean
  unit: EstimateUnit
  n: number
}

/** Tiempo restante (o transcurrido) hasta la entrega estimada, en la unidad mas grande que quepa. Fecha invalida: null. */
export function estimateRemaining(iso: string, now: number): EstimateRemaining | null {
  const time = new Date(iso).getTime()
  if (Number.isNaN(time)) return null
  const diff = time - now
  const abs = Math.abs(diff)
  const past = diff < 0
  if (abs < MINUTE) return { past, unit: 'now', n: 0 }
  if (abs < HOUR) return { past, unit: 'minutes', n: Math.floor(abs / MINUTE) }
  if (abs < DAY) return { past, unit: 'hours', n: Math.floor(abs / HOUR) }
  return { past, unit: 'days', n: Math.floor(abs / DAY) }
}

/** Texto del tiempo restante: "En 3 h", "Hace 2 d" o "Ahora". Los textos salen de orders.estimate.*. */
export function estimateText(iso: string, now: number, t: (key: string) => string): string {
  const rem = estimateRemaining(iso, now)
  if (rem === null) return ''
  if (rem.unit === 'now') return t('orders.estimate.now')
  return t(`orders.estimate.${rem.past ? 'ago' : 'in'}.${rem.unit}`).replace('{n}', String(rem.n))
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** ISO a valor de `<input type="datetime-local">` (hora local, sin zona). Invalido: cadena vacia. */
export function toLocalInput(iso: string | null): string {
  if (iso === null) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const LOCAL_INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

/** Valor de `datetime-local` (hora local) a ISO UTC. Vacio o mal formado: null. */
export function fromLocalInput(value: string): string | null {
  const m = LOCAL_INPUT.exec(value.trim())
  if (m === null) return null
  const [y, mo, day, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map(Number)
  const d = new Date(y, mo - 1, day, h, mi)
  // Un componente fuera de rango (mes 13, hora 99) desborda a otra fecha: se rechaza en vez de corregirlo en silencio.
  const exact = d.getFullYear() === y && d.getMonth() === mo - 1 && d.getDate() === day && d.getHours() === h && d.getMinutes() === mi
  return exact ? d.toISOString() : null
}

// ── Estado de pago interno (solo staff) ──────────────────────────

export type PaymentState = 'paid' | 'partial' | 'voided' | 'underpaid' | 'overpaid' | 'held'
export const PAYMENT_STATES: readonly PaymentState[] = ['paid', 'partial', 'voided', 'underpaid', 'overpaid', 'held']

/** Valor del filtro "Pago": un estado o `none` (sin estado). */
export type PaymentFilterValue = PaymentState | 'none'
export const PAYMENT_FILTER_VALUES: readonly PaymentFilterValue[] = [...PAYMENT_STATES, 'none']

/** Estado de pago reconocido o null (cualquier otro valor se ignora). */
export function readPaymentState(order: { payment_state?: unknown }): PaymentState | null {
  const value = order.payment_state
  return typeof value === 'string' && (PAYMENT_STATES as readonly string[]).includes(value) ? (value as PaymentState) : null
}

/**
 * Valor del parametro `payment_state`: lista separada por comas en orden canonico (sin repetidos ni desconocidos). Vacio = sin
 * filtro (cadena vacia).
 */
export function paymentStateParam(values: readonly string[]): string {
  return PAYMENT_FILTER_VALUES.filter((v) => values.includes(v)).join(',')
}

// ── Detalles adicionales ─────────────────────────────────────────

export const EXTRA_LABEL_MAX = 60
export const EXTRA_VALUE_MAX = 500
export const EXTRA_MAX_ITEMS = 20
export interface ExtraDetailItem {
  label: string
  value: string
}

/**
 * Lee `extra_details` sin confiar en su forma: solo arreglos; cada elemento debe ser un objeto con `label` de texto no vacio
 * (el valor puede ser vacio). Lo demas se ignora. Recorta al maximo de elementos y de largo. Nunca lanza.
 */
export function readExtraDetails(raw: unknown): ExtraDetailItem[] {
  if (!Array.isArray(raw)) return []
  const items: ExtraDetailItem[] = []
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const record = entry as Record<string, unknown>
    if (typeof record.label !== 'string') continue
    const label = record.label.trim()
    if (label === '') continue
    const value = typeof record.value === 'string' ? record.value : ''
    items.push({ label: label.slice(0, EXTRA_LABEL_MAX), value: value.slice(0, EXTRA_VALUE_MAX) })
    if (items.length >= EXTRA_MAX_ITEMS) break
  }
  return items
}

/** Fila del editor: lleva una llave estable para React (no es el contenido, que puede repetirse). */
export interface ExtraDraftRow {
  key: number
  label: string
  value: string
}

/** Filas del editor a partir de la lista guardada. Las llaves empiezan en `startKey`. */
export function draftFromItems(items: readonly ExtraDetailItem[], startKey = 1): ExtraDraftRow[] {
  return items.map((item, i) => ({ key: startKey + i, label: item.label, value: item.value }))
}

export type ExtraDraftError = 'labelRequired' | 'labelTooLong' | 'valueTooLong' | 'tooMany'
export type ExtraDraftResult = { ok: true; items: ExtraDetailItem[] } | { ok: false; error: ExtraDraftError; row: number }

/**
 * Valida el borrador (etiqueta y valor recortados, como hace el servidor). Una fila totalmente vacia se descarta; una con valor y sin etiqueta es error. Devuelve la lista limpia
 * (etiqueta recortada) lista para enviar, o el primer error con el indice de la fila (0 basado, en las filas originales).
 */
export function validateExtraDraft(rows: readonly { label: string; value: string }[]): ExtraDraftResult {
  const items: ExtraDetailItem[] = []
  for (let i = 0; i < rows.length; i += 1) {
    const label = rows[i].label.trim()
    // El servidor recorta etiqueta y valor: se envia ya recortado para que lo guardado coincida con lo escrito.
    const value = rows[i].value.trim()
    if (label === '' && value === '') continue
    if (label === '') return { ok: false, error: 'labelRequired', row: i }
    if (label.length > EXTRA_LABEL_MAX) return { ok: false, error: 'labelTooLong', row: i }
    if (value.length > EXTRA_VALUE_MAX) return { ok: false, error: 'valueTooLong', row: i }
    items.push({ label, value })
  }
  if (items.length > EXTRA_MAX_ITEMS) return { ok: false, error: 'tooMany', row: EXTRA_MAX_ITEMS }
  return { ok: true, items }
}

/** Dos listas iguales (mismo orden, etiqueta y valor). */
export function sameExtraDetails(a: readonly ExtraDetailItem[], b: readonly ExtraDetailItem[]): boolean {
  return a.length === b.length && a.every((item, i) => item.label === b[i].label && item.value === b[i].value)
}

/** Se puede agregar otra fila. */
export function canAddRow(count: number): boolean {
  return count < EXTRA_MAX_ITEMS
}
