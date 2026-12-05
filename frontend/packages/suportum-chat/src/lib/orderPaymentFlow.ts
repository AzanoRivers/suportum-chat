// Flujo de pago de la orden (f27), solo admin: que opciones ofrece el panel segun la orden, como se arma la peticion de
// `POST /orders/{id}/payment`, el resumen de quien recibe y quien paga, y el avance de lo pagado. Funciones puras, sin React ni
// stores. Todo importe va como entero en unidades menores (money.ts).
import { MAX_MINOR, normalizeCurrency, numberToMinor, parseMajorToMinor, type MoneyParseError } from './money.ts'
import type { OrderStatus } from './orderDetails.ts'

/** Opciones del panel. `settled` = "Completada y pagada" (completa la orden si hace falta y registra un pago `paid`). */
export type PayChoice = 'settled' | 'paid' | 'partial' | 'underpaid' | 'overpaid' | 'voided' | 'held'

/** Las que mueven dinero (piden monto y agente asignado). */
export const MONEY_CHOICES: readonly PayChoice[] = ['settled', 'paid', 'partial', 'underpaid', 'overpaid']
/** Las que solo piden confirmacion. */
export const CONFIRM_ONLY_CHOICES: readonly PayChoice[] = ['voided', 'held']
export const ALL_PAY_CHOICES: readonly PayChoice[] = [...MONEY_CHOICES, ...CONFIRM_ONLY_CHOICES]

/** Largo maximo de la nota del pago que acepta el servidor. */
export const PAYMENT_NOTE_MAX = 500

export function isMoneyChoice(choice: PayChoice): boolean {
  return MONEY_CHOICES.includes(choice)
}

/** Estados de orden en los que ya no se puede registrar nada. */
export function isPaymentClosed(status: OrderStatus): boolean {
  return status === 'cancelled' || status === 'settled'
}

/** El panel se ofrece solo al admin y mientras la orden no este cancelada ni pagada del todo. */
export function showPaymentPanel(role: string, status: OrderStatus): boolean {
  return role === 'admin' && !isPaymentClosed(status)
}

/**
 * Por que una opcion no se puede usar ahora (o null si se puede). `settled` solo desde "Tomada" o "Completada" (de "Tomada" la
 * orden se completa en el mismo paso); las que mueven dinero necesitan agente asignado porque el activo va a su cuenta.
 */
export type PayBlock = 'noAgent' | 'needsTaken' | null
export function choiceBlock(choice: PayChoice, order: { status: OrderStatus; hasAgent: boolean }): PayBlock {
  if (isMoneyChoice(choice) && !order.hasAgent) return 'noAgent'
  if (choice === 'settled' && order.status !== 'taken' && order.status !== 'completed') return 'needsTaken'
  return null
}

export interface PayRequest {
  /** Estado que se envia al servidor (`settled` se envia como `paid`). */
  state: 'paid' | 'partial' | 'underpaid' | 'overpaid' | 'voided' | 'held'
  amount?: number
  currency?: string
  note?: string
}

export type PayBuild =
  | { ok: true; request: PayRequest; completeFirst: boolean }
  | { ok: false; error: MoneyParseError | 'currencyInvalid' | 'noteTooLong' }

/**
 * Peticion del pago. Las opciones que mueven dinero exigen un monto valido (texto a unidades menores sin floats); voided y held
 * no llevan monto. La moneda es opcional (vacia = la de la orden o la del proyecto, la decide el servidor); si se escribe debe
 * ser un codigo de 3 letras. `completeFirst`: `settled` desde "Tomada" pide pasar la orden a "Completada" antes de pagar.
 */
export function buildPayRequest(
  choice: PayChoice,
  input: { amountText: string; currencyText: string; note: string },
  orderStatus: OrderStatus,
): PayBuild {
  const note = input.note.trim()
  if (note.length > PAYMENT_NOTE_MAX) return { ok: false, error: 'noteTooLong' }
  const currencyText = input.currencyText.trim()
  const currency = currencyText === '' ? null : normalizeCurrency(currencyText)
  if (currencyText !== '' && currency === null) return { ok: false, error: 'currencyInvalid' }

  if (!isMoneyChoice(choice)) {
    const state = choice === 'voided' ? 'voided' : 'held'
    return { ok: true, request: { state, ...(note !== '' ? { note } : {}) }, completeFirst: false }
  }

  const parsed = parseMajorToMinor(input.amountText, currency)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const state = choice === 'settled' ? 'paid' : (choice as 'paid' | 'partial' | 'underpaid' | 'overpaid')
  return {
    ok: true,
    request: { state, amount: parsed.minor, ...(currency !== null ? { currency } : {}), ...(note !== '' ? { note } : {}) },
    completeFirst: choice === 'settled' && orderStatus === 'taken',
  }
}

/** Monto de la orden en unidades menores (`details.amount` es un numero en unidades mayores), o null si no hay. */
export function orderAmountMinor(amount: { amount: number; currency: string | null } | null): number | null {
  return amount === null ? null : numberToMinor(amount.amount, amount.currency)
}

/**
 * Monto con el que se prefija el campo al elegir una opcion: las que pagan todo ("Pagado", "Completada y pagada") usan lo que
 * falta por pagar (monto de la orden menos lo ya pagado) o, si ya no falta nada, el monto de la orden; las demas lo dejan vacio.
 * Devuelve unidades menores o null (sin prefijo).
 */
export function payPrefill(choice: PayChoice, orderMinor: number | null, paidSoFar: number): number | null {
  if (choice !== 'paid' && choice !== 'settled') return null
  if (orderMinor === null) return null
  const remaining = Math.max(0, orderMinor - paidSoFar)
  return remaining > 0 ? remaining : orderMinor
}

export interface PaySummary {
  /** Nombre del agente que recibe (el activo va a su cuenta), o null si no hay agente. */
  receiver: string | null
  /** Nombre de quien paga (el pasivo sale de su cuenta), o null si el comprador no tiene cuenta (invitado). */
  payer: string | null
}

export function paySummary(order: { agent_name?: string | null; agent_id?: string | null; client_id: string | null; client_name: string }): PaySummary {
  const agent = typeof order.agent_name === 'string' && order.agent_name.trim() !== '' ? order.agent_name : null
  return {
    receiver: order.agent_id ? (agent ?? '') : null,
    payer: order.client_id === null ? null : order.client_name,
  }
}

// ── Lista de pagos de la orden ───────────────────────────────────

export interface OrderPayment {
  id: string
  state: string
  /** Unidades menores; null en `voided` y `held` (sin monto). */
  amount: number | null
  currency: string | null
  note: string | null
  createdAt: string
}

export interface OrderPayments {
  payments: OrderPayment[]
  /** Total pagado hasta ahora en unidades menores. */
  total: number
  /** Moneda de los pagos (la del ultimo que movio dinero, o la de la orden). */
  currency: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parsePayment(raw: unknown): OrderPayment | null {
  if (!isRecord(raw)) return null
  if (typeof raw.id !== 'string' || typeof raw.state !== 'string' || typeof raw.created_at !== 'string') return null
  const amount = typeof raw.amount === 'number' && Number.isInteger(raw.amount) && raw.amount >= 0 && raw.amount <= MAX_MINOR ? raw.amount : null
  return {
    id: raw.id,
    state: raw.state,
    amount,
    currency: normalizeCurrency(raw.currency),
    note: typeof raw.note === 'string' && raw.note.trim() !== '' ? raw.note : null,
    createdAt: raw.created_at,
  }
}

/** `GET /orders/{id}/payments`: `{ payments, total_paid, currency }`. Sin `payments` como arreglo devuelve null. El total cae a la suma. */
export function parseOrderPayments(raw: unknown): OrderPayments | null {
  if (!isRecord(raw) || !Array.isArray(raw.payments)) return null
  const payments = raw.payments.map(parsePayment).filter((p): p is OrderPayment => p !== null)
  const reported = typeof raw.total_paid === 'number' ? raw.total_paid : raw.total
  const total = typeof reported === 'number' && Number.isInteger(reported) && reported >= 0
    ? reported
    : payments.reduce((sum, p) => sum + (isMoneyState(p.state) ? (p.amount ?? 0) : 0), 0)
  return { payments, total, currency: normalizeCurrency(raw.currency) }
}

function isMoneyState(state: string): boolean {
  return state === 'paid' || state === 'partial' || state === 'underpaid' || state === 'overpaid'
}

export interface PaidProgress {
  /** Fraccion pagada de 0 a 1 (acotada para la barra). */
  ratio: number
  /** Lo que falta (0 si ya se cubrio). */
  remaining: number
  /** Se pago de mas. */
  over: boolean
}

/** Avance de lo pagado frente al monto de la orden. Sin monto de orden positivo: ratio 0 y sin faltante. */
export function paidProgress(paid: number, orderAmount: number | null): PaidProgress {
  if (orderAmount === null || orderAmount <= 0) return { ratio: 0, remaining: 0, over: false }
  const safePaid = Math.max(0, paid)
  return {
    ratio: Math.min(1, safePaid / orderAmount),
    remaining: Math.max(0, orderAmount - safePaid),
    over: safePaid > orderAmount,
  }
}

/**
 * Clave `Idempotency-Key` unica por intento de envio: el mismo envio reintentado reutiliza la suya, otro envio distinto genera
 * otra. Usa `crypto.randomUUID` si existe; si no, un respaldo con reloj y azar (`random` y `now` se pueden inyectar en pruebas).
 */
export function newIdempotencyKey(random?: () => number, now: () => number = Date.now): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (random === undefined && c && typeof c.randomUUID === 'function') return c.randomUUID()
  const rnd = random ?? Math.random
  const part = (): string => Math.floor(rnd() * 0x100000000).toString(16).padStart(8, '0')
  return `sup-${now().toString(36)}-${part()}${part()}`
}
