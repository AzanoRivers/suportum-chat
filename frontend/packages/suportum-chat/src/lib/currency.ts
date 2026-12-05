// Moneda del chat (f29). Lectura defensiva de `GET /projects/currency`, orden de los saldos con la moneda por defecto primero y
// pistas de saldo por moneda. Funciones puras, sin React ni stores. Contrato: backend/features/28-feature-multi-currency.md.
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES, normalizeCurrency } from './money.ts'

/** Codigos de la lista cerrada, en el orden de la constante unica de money.ts. */
export const SUPPORTED_CURRENCY_CODES: readonly string[] = SUPPORTED_CURRENCIES.map((c) => c.code)

export interface ProjectCurrency {
  default: string
  supported: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** `GET /projects/currency`: `{ default, supported }`. Sin moneda por defecto valida o sin lista usable devuelve null. */
export function parseProjectCurrency(raw: unknown): ProjectCurrency | null {
  if (!isRecord(raw)) return null
  const def = normalizeCurrency(raw.default)
  if (def === null || !Array.isArray(raw.supported)) return null
  const supported = [...new Set(raw.supported.map(normalizeCurrency).filter((c): c is string => c !== null))]
  return supported.length > 0 ? { default: def, supported } : null
}

/** `default_currency` de `GET /wallet`, o null si no vino o no es valido. */
export function parseDefaultCurrency(raw: unknown): string | null {
  return isRecord(raw) ? normalizeCurrency(raw.default_currency) : null
}

interface HasCurrency {
  currency: string
}

/** Pone la moneda por defecto primero y conserva el orden del resto (el que dio el backend). Devuelve una copia. */
export function defaultFirst<T extends HasCurrency>(items: readonly T[], defaultCurrency: string | null): T[] {
  if (defaultCurrency === null) return [...items]
  return [...items.filter((i) => i.currency === defaultCurrency), ...items.filter((i) => i.currency !== defaultCurrency)]
}

export interface BalanceLine {
  currency: string
  balance: number
  assets: number
  liabilities: number
}

/**
 * Saldos para mostrar: la moneda por defecto siempre aparece primero (con saldo cero si la cuenta no tiene), igual que en el
 * backend. Las demas, en su orden, nunca sumadas entre si.
 */
export function orderedBalances(balances: readonly BalanceLine[], defaultCurrency: string | null): BalanceLine[] {
  const sorted = defaultFirst(balances, defaultCurrency)
  if (defaultCurrency !== null && !sorted.some((b) => b.currency === defaultCurrency)) {
    sorted.unshift({ currency: defaultCurrency, balance: 0, assets: 0, liabilities: 0 })
  }
  return sorted
}

/** Monedas a ofrecer en un selector: la lista del servidor, o la cerrada local si aun no cargo. La actual siempre esta. */
export function currencyChoices(supported: readonly string[], current: string | null): string[] {
  const base = supported.length > 0 ? [...supported] : [...SUPPORTED_CURRENCY_CODES]
  const code = normalizeCurrency(current)
  if (code !== null && !base.includes(code)) base.push(code)
  return base
}

/** Moneda inicial de un formulario: la del proyecto si esta en la lista, si no la de respaldo. */
export function initialCurrency(defaultCurrency: string | null, supported: readonly string[]): string {
  const code = normalizeCurrency(defaultCurrency)
  if (code !== null && (supported.length === 0 || supported.includes(code))) return code
  return DEFAULT_CURRENCY
}
