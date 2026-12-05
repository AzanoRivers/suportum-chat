// "Gestionar saldo" del admin (f31): validacion del formulario y armado de `POST /wallet/transfer`. Tres operaciones: recargar
// (suma a la propia cuenta), enviar (del admin a otra cuenta) y retirar (de otra cuenta al admin). Funciones puras. El monto se
// convierte a unidades menores sin floats (money.ts).
import { DEFAULT_CURRENCY, isSupportedCurrency, normalizeCurrency, parseMajorToMinor, type MoneyParseError } from './money.ts'
import { balanceIn, type WalletBalance } from './walletQuery.ts'

export const TRANSFER_CONCEPT_MAX = 200
export const DEFAULT_WALLET_CURRENCY = DEFAULT_CURRENCY

export type TransferOperation = 'topup' | 'send' | 'withdraw'
export const TRANSFER_OPERATIONS: readonly TransferOperation[] = ['topup', 'send', 'withdraw']

/** Enviar y retirar necesitan cuenta contraparte; recargar no. */
export function operationNeedsAccount(operation: TransferOperation): boolean {
  return operation !== 'topup'
}

export interface TransferInput {
  operation: TransferOperation
  /** Cuenta contraparte (enviar y retirar). Ignorada al recargar. */
  userId: string | null
  /** Id del propio admin: la contraparte nunca puede ser el. */
  adminId?: string | null
  amountText: string
  currencyText: string
  concept: string
  /** Monedas que acepta el servidor. Sin ella se usa la lista cerrada local (lib/money.ts). */
  supported?: readonly string[]
  /** Saldos del propio admin: enviar se valida contra el saldo de ESA moneda. */
  ownBalances?: readonly WalletBalance[]
  /** Saldos de la cuenta contraparte: retirar se valida contra el saldo de ESA moneda. */
  accountBalances?: readonly WalletBalance[]
}

export type TransferError =
  | MoneyParseError
  | 'accountRequired'
  | 'selfAccount'
  | 'currencyInvalid'
  | 'currencyNotSupported'
  | 'insufficientBalance'
  | 'conceptRequired'
  | 'conceptTooLong'

export interface TransferRequest {
  operation: TransferOperation
  /** Ausente al recargar. */
  user_id?: string
  amount: number
  currency: string
  concept: string
}

export type TransferBuild = { ok: true; request: TransferRequest } | { ok: false; error: TransferError }

/**
 * Saldos contra los que se valida la operacion: enviar usa los del admin, retirar los de la cuenta, recargar ninguno (sin tope).
 * Undefined si todavia no se conocen (no se bloquea: el servidor decide igual).
 */
export function sourceBalances(
  operation: TransferOperation,
  ownBalances: readonly WalletBalance[] | undefined,
  accountBalances: readonly WalletBalance[] | undefined,
): readonly WalletBalance[] | undefined {
  if (operation === 'send') return ownBalances
  if (operation === 'withdraw') return accountBalances
  return undefined
}

/**
 * Valida el formulario y arma el cuerpo. El primer error corta (cuenta, moneda, monto, saldo, concepto en ese orden). La moneda
 * debe estar en la lista aceptada y un movimiento nunca mezcla monedas: enviar y retirar exigen que el saldo de la moneda elegida
 * alcance (tener USD no sirve para mover EUR). El servidor decide igual (`INSUFFICIENT_BALANCE`): esto evita el viaje.
 */
export function buildTransfer(input: TransferInput): TransferBuild {
  const needsAccount = operationNeedsAccount(input.operation)
  if (needsAccount) {
    if (input.userId === null || input.userId === '') return { ok: false, error: 'accountRequired' }
    if (input.adminId !== undefined && input.adminId !== null && input.userId === input.adminId) {
      return { ok: false, error: 'selfAccount' }
    }
  }
  const currency = normalizeCurrency(input.currencyText)
  if (currency === null) return { ok: false, error: 'currencyInvalid' }
  const accepted = input.supported !== undefined ? input.supported.includes(currency) : isSupportedCurrency(currency)
  if (!accepted) return { ok: false, error: 'currencyNotSupported' }
  const amount = parseMajorToMinor(input.amountText, currency)
  if (!amount.ok) return { ok: false, error: amount.error }
  const source = sourceBalances(input.operation, input.ownBalances, input.accountBalances)
  if (source !== undefined && amount.minor > balanceIn(source, currency)) return { ok: false, error: 'insufficientBalance' }
  const concept = input.concept.trim()
  if (concept === '') return { ok: false, error: 'conceptRequired' }
  if (concept.length > TRANSFER_CONCEPT_MAX) return { ok: false, error: 'conceptTooLong' }
  const base = { operation: input.operation, amount: amount.minor, currency, concept }
  return { ok: true, request: needsAccount && input.userId !== null ? { ...base, user_id: input.userId } : base }
}

/** Moneda inicial del formulario: la primera que la cuenta ya use, si no la de respaldo. */
export function defaultTransferCurrency(currencies: readonly string[]): string {
  return currencies.map(normalizeCurrency).find((c): c is string => c !== null) ?? DEFAULT_WALLET_CURRENCY
}

/** Clave i18n completa de un error de validacion local. */
export function transferValidationKey(error: TransferError, operation: TransferOperation): string {
  if (error === 'insufficientBalance') return `wallet.send.errors.${operation === 'withdraw' ? 'insufficientAccount' : 'insufficientOwn'}`
  if (error === 'accountRequired' || error === 'selfAccount' || error === 'conceptRequired' || error === 'conceptTooLong') {
    return `wallet.send.errors.${error}`
  }
  return `money.errors.${error}`
}

/**
 * Clave i18n (bajo `wallet.send.errors.`) del codigo de error del servidor. Los codigos desconocidos caen en el generico.
 * Catalogo del contrato b30: 409 INSUFFICIENT_BALANCE e IDEMPOTENCY_CONFLICT, 404 NOT_FOUND, 429 RATE_LIMITED.
 */
export function transferErrorKey(code: string | null, operation: TransferOperation = 'send'): string {
  switch (code) {
    // Enviar descuenta al admin (saldo propio); retirar descuenta a la otra cuenta.
    case 'INSUFFICIENT_BALANCE': return operation === 'withdraw' ? 'insufficientAccount' : 'insufficientOwn'
    case 'IDEMPOTENCY_CONFLICT': return 'idempotencyConflict'
    case 'NOT_FOUND': return 'notFound'
    case 'RATE_LIMITED': return 'rateLimited'
    default: return 'generic'
  }
}
