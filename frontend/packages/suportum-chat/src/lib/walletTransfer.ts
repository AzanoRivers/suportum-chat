// "Enviar dinero" del admin (f27): validacion del formulario y armado de `POST /wallet/transfer`. Funciones puras. El monto se
// convierte a unidades menores sin floats (money.ts).
import { normalizeCurrency, parseMajorToMinor, type MoneyParseError } from './money.ts'
import type { WalletKind } from './walletQuery.ts'

export const TRANSFER_CONCEPT_MAX = 200
export const DEFAULT_WALLET_CURRENCY = 'USD'

export interface TransferInput {
  userId: string | null
  kind: WalletKind
  amountText: string
  currencyText: string
  concept: string
}

export type TransferError = MoneyParseError | 'accountRequired' | 'currencyInvalid' | 'conceptRequired' | 'conceptTooLong'

export interface TransferRequest {
  user_id: string
  kind: WalletKind
  amount: number
  currency: string
  concept: string
}

export type TransferBuild = { ok: true; request: TransferRequest } | { ok: false; error: TransferError }

/** Valida el formulario y arma el cuerpo. El primer error corta (cuenta, moneda, monto, concepto en ese orden). */
export function buildTransfer(input: TransferInput): TransferBuild {
  if (input.userId === null || input.userId === '') return { ok: false, error: 'accountRequired' }
  const currency = normalizeCurrency(input.currencyText)
  if (currency === null) return { ok: false, error: 'currencyInvalid' }
  const amount = parseMajorToMinor(input.amountText, currency)
  if (!amount.ok) return { ok: false, error: amount.error }
  const concept = input.concept.trim()
  if (concept === '') return { ok: false, error: 'conceptRequired' }
  if (concept.length > TRANSFER_CONCEPT_MAX) return { ok: false, error: 'conceptTooLong' }
  return { ok: true, request: { user_id: input.userId, kind: input.kind, amount: amount.minor, currency, concept } }
}

/** Moneda inicial del formulario: la primera que la cuenta ya use, si no la de respaldo. */
export function defaultTransferCurrency(currencies: readonly string[]): string {
  return currencies.map(normalizeCurrency).find((c): c is string => c !== null) ?? DEFAULT_WALLET_CURRENCY
}
