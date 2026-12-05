// Dinero con enteros (f27). Toda cantidad que viaja al servidor es un entero en unidades menores (centavos); nunca un float.
// Los numeros decimales solo se usan para MOSTRAR. Funciones puras, sin React ni stores. Nunca lanzan.

/** Tope que acepta el servidor: 10^12 unidades menores. */
export const MAX_MINOR = 1_000_000_000_000

/** Codigo de moneda de 3 letras en mayusculas, o null (vacio o invalido). */
export function normalizeCurrency(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const code = value.trim().toUpperCase()
  return /^[A-Z]{3}$/.test(code) ? code : null
}

export interface CurrencyInfo {
  /** Codigo ISO 4217 en mayusculas. */
  code: string
  /** Simbolo que se antepone al importe. Las monedas que comparten "$" llevan un prefijo para distinguirlas. */
  symbol: string
  /** Decimales de la unidad menor (0 = sin centavos). */
  decimals: number
}

/**
 * Lista cerrada de monedas del chat (f29). UNICA fuente de verdad en el frontend, alineada con la constante del backend
 * (`GET /projects/currency` devuelve `supported` con estos mismos codigos): simbolo y decimales por moneda. CLP y COP no tienen
 * decimales. Al agregar o quitar una moneda hay que cambiar tambien el backend (ver backend/features/28-feature-multi-currency.md).
 */
export const SUPPORTED_CURRENCIES: readonly CurrencyInfo[] = [
  { code: 'USD', symbol: '$', decimals: 2 },
  { code: 'EUR', symbol: '€', decimals: 2 },
  { code: 'GBP', symbol: '£', decimals: 2 },
  { code: 'MXN', symbol: 'MX$', decimals: 2 },
  { code: 'COP', symbol: 'COL$', decimals: 0 },
  { code: 'CAD', symbol: 'CA$', decimals: 2 },
  { code: 'AUD', symbol: 'A$', decimals: 2 },
  { code: 'BRL', symbol: 'R$', decimals: 2 },
  { code: 'ARS', symbol: 'AR$', decimals: 2 },
  { code: 'CLP', symbol: 'CL$', decimals: 0 },
  { code: 'PEN', symbol: 'S/', decimals: 2 },
]

/** Moneda por defecto del proyecto mientras el admin no elija otra. */
export const DEFAULT_CURRENCY = 'USD'

const BY_CODE: ReadonlyMap<string, CurrencyInfo> = new Map(SUPPORTED_CURRENCIES.map((c) => [c.code, c]))

/** Datos de una moneda de la lista cerrada, o null si el codigo no esta (o no es un codigo valido). */
export function currencyInfo(currency: unknown): CurrencyInfo | null {
  const code = normalizeCurrency(currency)
  return code === null ? null : (BY_CODE.get(code) ?? null)
}

export function isSupportedCurrency(currency: unknown): boolean {
  return currencyInfo(currency) !== null
}

/** Etiqueta para selectores: "$ USD", "MX$ MXN". Un codigo fuera de la lista se muestra solo. */
export function currencyLabel(currency: string): string {
  const info = currencyInfo(currency)
  return info ? `${info.symbol} ${info.code}` : currency
}

const decimalsCache = new Map<string, number>()

/**
 * Decimales de la moneda. Para la lista cerrada manda la tabla propia (CLP y COP sin decimales, igual que el backend); para el
 * resto se lee de Intl (0 para JPY, 3 para KWD...) y si Intl no reconoce el codigo cae a 2.
 */
export function currencyDecimals(currency: string | null): number {
  const code = normalizeCurrency(currency)
  if (code === null) return 2
  const known = BY_CODE.get(code)
  if (known) return known.decimals
  const cached = decimalsCache.get(code)
  if (cached !== undefined) return cached
  let digits = 2
  try {
    digits = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    digits = 2
  }
  decimalsCache.set(code, digits)
  return digits
}

export type MoneyParseError = 'empty' | 'invalid' | 'tooManyDecimals' | 'notPositive' | 'tooLarge'
export type MoneyParse = { ok: true; minor: number } | { ok: false; error: MoneyParseError }

/**
 * Texto escrito por el usuario a unidades menores, sin pasar por floats. Acepta coma o punto como separador decimal y espacios;
 * si aparecen los dos, el ultimo es el decimal y el otro es de miles. Un separador unico se toma como decimal. Mas decimales de
 * los que admite la moneda se rechazan (no se redondea lo que el usuario escribio). Debe ser mayor que cero y no pasar de MAX_MINOR.
 */
export function parseMajorToMinor(text: string, currency: string | null): MoneyParse {
  const raw = text.replace(/\s+/g, '')
  if (raw === '') return { ok: false, error: 'empty' }
  if (!/^[0-9.,]+$/.test(raw)) return { ok: false, error: 'invalid' }

  const lastDot = raw.lastIndexOf('.')
  const lastComma = raw.lastIndexOf(',')
  const sepIndex = Math.max(lastDot, lastComma)
  let intPart = raw
  let fracPart = ''
  if (sepIndex >= 0) {
    intPart = raw.slice(0, sepIndex)
    fracPart = raw.slice(sepIndex + 1)
    // El separador decimal solo aparece una vez; el otro tipo, antes del decimal, es de miles.
    if (intPart.includes(raw[sepIndex])) return { ok: false, error: 'invalid' }
    intPart = intPart.split('.').join('').split(',').join('')
  }
  if (intPart === '' && fracPart === '') return { ok: false, error: 'invalid' }
  if (!/^[0-9]*$/.test(intPart) || !/^[0-9]*$/.test(fracPart)) return { ok: false, error: 'invalid' }

  const decimals = currencyDecimals(currency)
  if (fracPart.length > decimals) return { ok: false, error: 'tooManyDecimals' }
  const intDigits = intPart.replace(/^0+(?=\d)/, '') || '0'
  // Mas de 13 cifras enteras ya pasan de 10^12 en cualquier moneda: se corta antes de convertir a numero.
  if (intDigits.length > 13) return { ok: false, error: 'tooLarge' }
  const minor = Number(intDigits) * 10 ** decimals + Number(fracPart.padEnd(decimals, '0') || '0')
  if (!Number.isSafeInteger(minor)) return { ok: false, error: 'tooLarge' }
  if (minor <= 0) return { ok: false, error: 'notPositive' }
  if (minor > MAX_MINOR) return { ok: false, error: 'tooLarge' }
  return { ok: true, minor }
}

/**
 * Numero (importe en unidades mayores, como `details.amount` de una orden) a unidades menores, redondeando al entero mas cercano
 * (mitades hacia arriba). Usa la notacion exponencial para no arrastrar el error binario (1.005 con 2 decimales da 101).
 * No finito o negativo: null.
 */
export function numberToMinor(value: number, currency: string | null): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  const decimals = currencyDecimals(currency)
  // `String(value)` puede ya traer exponente ("1e-7", "1.5e+21"): se suma el desplazamiento al exponente existente.
  const [mantissa = '0', exponent = '0'] = String(value).toLowerCase().split('e')
  const shifted = Math.round(Number(`${mantissa}e${Number(exponent) + decimals}`))
  return Number.isSafeInteger(shifted) && shifted <= MAX_MINOR ? shifted : null
}

/** Unidades menores a texto exacto con los decimales de la moneda ("1234.50", "1500"), para prefijar un campo. */
export function minorToDecimalString(minor: number, currency: string | null): string {
  const decimals = currencyDecimals(currency)
  const negative = minor < 0
  const abs = String(Math.abs(Math.trunc(Number.isFinite(minor) ? minor : 0)))
  let text: string
  if (decimals === 0) {
    text = abs
  } else {
    const padded = abs.padStart(decimals + 1, '0')
    text = `${padded.slice(0, padded.length - decimals)}.${padded.slice(padded.length - decimals)}`
  }
  return negative ? `-${text}` : text
}

/**
 * Unidades menores con formato local y simbolo ("$1,234.50", "CL$1.500"). Las monedas de la lista cerrada usan su simbolo y sus
 * decimales; las demas pasan por Intl, y un codigo que Intl no conoce cae a "1234.50 CODIGO".
 */
export function formatMinor(minor: number, currency: string | null, locale: string): string {
  const tag = locale === 'es' ? 'es-ES' : 'en-US'
  const code = normalizeCurrency(currency)
  const decimals = currencyDecimals(code)
  const value = Number(minorToDecimalString(minor, code))
  const info = currencyInfo(code)
  if (info !== null) {
    const digits = new Intl.NumberFormat(tag, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(Math.abs(value))
    return `${value < 0 ? '-' : ''}${info.symbol}${digits}`
  }
  try {
    if (code !== null) return new Intl.NumberFormat(tag, { style: 'currency', currency: code }).format(value)
    return new Intl.NumberFormat(tag, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value)
  } catch {
    const plain = minorToDecimalString(minor, code)
    return code ? `${plain} ${code}` : plain
  }
}

/** Movimiento con signo: los activos suman ("+$10.00") y los pasivos restan ("-$10.00"). */
export function formatSigned(kind: 'asset' | 'liability', minor: number, currency: string | null, locale: string): string {
  return `${kind === 'asset' ? '+' : '-'}${formatMinor(minor, currency, locale)}`
}
