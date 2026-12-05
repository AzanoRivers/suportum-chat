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

const decimalsCache = new Map<string, number>()

/**
 * Decimales de la moneda (0 para JPY o CLP, 2 para USD, 3 para KWD...). Se lee de Intl, que conoce el estandar ISO 4217;
 * si Intl no reconoce el codigo cae a 2.
 */
export function currencyDecimals(currency: string | null): number {
  const code = normalizeCurrency(currency)
  if (code === null) return 2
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

/** Unidades menores con formato local y simbolo ("$1,234.50"). Un codigo que Intl no conoce cae a "1234.50 CODIGO". */
export function formatMinor(minor: number, currency: string | null, locale: string): string {
  const tag = locale === 'es' ? 'es-ES' : 'en-US'
  const code = normalizeCurrency(currency)
  const decimals = currencyDecimals(code)
  const value = Number(minorToDecimalString(minor, code))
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
