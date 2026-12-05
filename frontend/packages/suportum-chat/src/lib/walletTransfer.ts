// "Ajustar saldo" del admin (f27): validacion del formulario y armado de `POST /wallet/transfer`. Funciones puras. El monto se
// convierte a unidades menores sin floats (money.ts).
import { DEFAULT_CURRENCY, isSupportedCurrency, normalizeCurrency, parseMajorToMinor, type MoneyParseError } from './money.ts'
import { balanceIn, type WalletBalance, type WalletKind } from './walletQuery.ts'

export const TRANSFER_CONCEPT_MAX = 200
export const DEFAULT_WALLET_CURRENCY = DEFAULT_CURRENCY

export interface TransferInput {
  userId: string | null
  kind: WalletKind
  amountText: string
  currencyText: string
  concept: string
  /** Monedas que acepta el servidor. Sin ella se usa la lista cerrada local (lib/money.ts). */
  supported?: readonly string[]
  /** Saldos de la cuenta destino. Con ellos, quitar saldo (pasivo) se valida contra el saldo de ESA moneda. */
  balances?: readonly WalletBalance[]
}

export type TransferError =
  | MoneyParseError
  | 'accountRequired'
  | 'currencyInvalid'
  | 'currencyNotSupported'
  | 'insufficientBalance'
  | 'conceptRequired'
  | 'conceptTooLong'

export interface TransferRequest {
  user_id: string
  kind: WalletKind
  amount: number
  currency: string
  concept: string
}

export type TransferBuild = { ok: true; request: TransferRequest } | { ok: false; error: TransferError }

/**
 * Valida el formulario y arma el cuerpo. El primer error corta (cuenta, moneda, monto, saldo, concepto en ese orden). La moneda
 * debe estar en la lista aceptada y un movimiento nunca mezcla monedas: quitar saldo exige que el saldo de la moneda elegida
 * alcance (tener USD no sirve para retirar EUR). El servidor decide igual (`INSUFFICIENT_BALANCE`): esto evita el viaje.
 */
export function buildTransfer(input: TransferInput): TransferBuild {
  if (input.userId === null || input.userId === '') return { ok: false, error: 'accountRequired' }
  const currency = normalizeCurrency(input.currencyText)
  if (currency === null) return { ok: false, error: 'currencyInvalid' }
  const accepted = input.supported !== undefined ? input.supported.includes(currency) : isSupportedCurrency(currency)
  if (!accepted) return { ok: false, error: 'currencyNotSupported' }
  const amount = parseMajorToMinor(input.amountText, currency)
  if (!amount.ok) return { ok: false, error: amount.error }
  if (input.kind === 'liability' && input.balances !== undefined && amount.minor > balanceIn(input.balances, currency)) {
    return { ok: false, error: 'insufficientBalance' }
  }
  const concept = input.concept.trim()
  if (concept === '') return { ok: false, error: 'conceptRequired' }
  if (concept.length > TRANSFER_CONCEPT_MAX) return { ok: false, error: 'conceptTooLong' }
  return { ok: true, request: { user_id: input.userId, kind: input.kind, amount: amount.minor, currency, concept } }
}

/** Moneda inicial del formulario: la primera que la cuenta ya use, si no la de respaldo. */
export function defaultTransferCurrency(currencies: readonly string[]): string {
  return currencies.map(normalizeCurrency).find((c): c is string => c !== null) ?? DEFAULT_WALLET_CURRENCY
}
