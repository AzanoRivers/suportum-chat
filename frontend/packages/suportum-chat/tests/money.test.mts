import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_MINOR,
  currencyDecimals,
  formatMinor,
  formatSigned,
  minorToDecimalString,
  normalizeCurrency,
  numberToMinor,
  parseMajorToMinor,
} from '../src/lib/money.ts'

test('normalizeCurrency: 3 letras en mayusculas o null', () => {
  assert.equal(normalizeCurrency('usd'), 'USD')
  assert.equal(normalizeCurrency(' eur '), 'EUR')
  assert.equal(normalizeCurrency('US'), null)
  assert.equal(normalizeCurrency('US1'), null)
  assert.equal(normalizeCurrency(''), null)
  assert.equal(normalizeCurrency(null), null)
  assert.equal(normalizeCurrency(5), null)
})

test('currencyDecimals: 0, 2 y 3 decimales segun la moneda', () => {
  assert.equal(currencyDecimals('USD'), 2)
  assert.equal(currencyDecimals('EUR'), 2)
  assert.equal(currencyDecimals('JPY'), 0)
  assert.equal(currencyDecimals('CLP'), 0)
  assert.equal(currencyDecimals('KWD'), 3)
  assert.equal(currencyDecimals(null), 2)
  assert.equal(currencyDecimals('???'), 2)
})

test('parseMajorToMinor: decimales a unidades menores sin floats', () => {
  assert.deepEqual(parseMajorToMinor('25.50', 'USD'), { ok: true, minor: 2550 })
  assert.deepEqual(parseMajorToMinor('25,5', 'USD'), { ok: true, minor: 2550 })
  assert.deepEqual(parseMajorToMinor('25', 'USD'), { ok: true, minor: 2500 })
  assert.deepEqual(parseMajorToMinor('0.07', 'USD'), { ok: true, minor: 7 })
  assert.deepEqual(parseMajorToMinor('.5', 'USD'), { ok: true, minor: 50 })
  assert.deepEqual(parseMajorToMinor('  1 234.56 ', 'USD'), { ok: true, minor: 123456 })
  // Casos clasicos donde un float falla: 0.1 + 0.2, 1.005, 19.99 * 100
  assert.deepEqual(parseMajorToMinor('19.99', 'USD'), { ok: true, minor: 1999 })
  assert.deepEqual(parseMajorToMinor('1.005', 'KWD'), { ok: true, minor: 1005 })
  assert.deepEqual(parseMajorToMinor('0.29', 'USD'), { ok: true, minor: 29 })
})

test('parseMajorToMinor: separadores de miles y decimal', () => {
  assert.deepEqual(parseMajorToMinor('1,234.56', 'USD'), { ok: true, minor: 123456 })
  assert.deepEqual(parseMajorToMinor('1.234,56', 'USD'), { ok: true, minor: 123456 })
  assert.deepEqual(parseMajorToMinor('1,234,567.89', 'USD'), { ok: true, minor: 123456789 })
  // Un separador unico es decimal: "1,234" en USD tiene 3 decimales y se rechaza en vez de adivinar.
  assert.deepEqual(parseMajorToMinor('1,234', 'USD'), { ok: false, error: 'tooManyDecimals' })
  assert.deepEqual(parseMajorToMinor('1.234.567', 'USD'), { ok: false, error: 'invalid' })
  assert.deepEqual(parseMajorToMinor('1,2,3', 'USD'), { ok: false, error: 'invalid' })
})

test('parseMajorToMinor: monedas con 0 y 3 decimales', () => {
  assert.deepEqual(parseMajorToMinor('1500', 'JPY'), { ok: true, minor: 1500 })
  assert.deepEqual(parseMajorToMinor('1500.5', 'JPY'), { ok: false, error: 'tooManyDecimals' })
  assert.deepEqual(parseMajorToMinor('1.5', 'KWD'), { ok: true, minor: 1500 })
  assert.deepEqual(parseMajorToMinor('1.2345', 'KWD'), { ok: false, error: 'tooManyDecimals' })
})

test('parseMajorToMinor: errores', () => {
  assert.deepEqual(parseMajorToMinor('', 'USD'), { ok: false, error: 'empty' })
  assert.deepEqual(parseMajorToMinor('   ', 'USD'), { ok: false, error: 'empty' })
  assert.deepEqual(parseMajorToMinor('abc', 'USD'), { ok: false, error: 'invalid' })
  assert.deepEqual(parseMajorToMinor('-5', 'USD'), { ok: false, error: 'invalid' })
  assert.deepEqual(parseMajorToMinor('1e3', 'USD'), { ok: false, error: 'invalid' })
  assert.deepEqual(parseMajorToMinor('.', 'USD'), { ok: false, error: 'invalid' })
  assert.deepEqual(parseMajorToMinor('0', 'USD'), { ok: false, error: 'notPositive' })
  assert.deepEqual(parseMajorToMinor('0.00', 'USD'), { ok: false, error: 'notPositive' })
  assert.deepEqual(parseMajorToMinor('1.234', 'USD'), { ok: false, error: 'tooManyDecimals' })
})

test('parseMajorToMinor: tope de 10^12 unidades menores', () => {
  assert.deepEqual(parseMajorToMinor('10000000000', 'USD'), { ok: true, minor: MAX_MINOR })
  assert.deepEqual(parseMajorToMinor('10000000000.01', 'USD'), { ok: false, error: 'tooLarge' })
  assert.deepEqual(parseMajorToMinor('99999999999999999999', 'USD'), { ok: false, error: 'tooLarge' })
  assert.deepEqual(parseMajorToMinor('1000000000000', 'JPY'), { ok: true, minor: MAX_MINOR })
  assert.deepEqual(parseMajorToMinor('1000000000001', 'JPY'), { ok: false, error: 'tooLarge' })
})

test('numberToMinor: valores en notacion exponencial', () => {
  assert.equal(numberToMinor(1e-7, 'USD'), 0)
  assert.equal(numberToMinor(1.5e-3, 'USD'), 0)
  assert.equal(numberToMinor(5e-3, 'USD'), 1)
  assert.equal(numberToMinor(1e21, 'USD'), null)
  assert.equal(numberToMinor(1e10, 'USD'), 1e12)
  assert.equal(numberToMinor(1e11, 'USD'), null)
})

test('numberToMinor: redondea al entero mas cercano sin arrastrar el error binario', () => {
  assert.equal(numberToMinor(49.99, 'USD'), 4999)
  assert.equal(numberToMinor(19.99, 'USD'), 1999)
  assert.equal(numberToMinor(1.005, 'USD'), 101)
  assert.equal(numberToMinor(0.1 + 0.2, 'USD'), 30)
  assert.equal(numberToMinor(2.675, 'USD'), 268)
  assert.equal(numberToMinor(1500.4, 'JPY'), 1500)
  assert.equal(numberToMinor(1500.5, 'JPY'), 1501)
  assert.equal(numberToMinor(0, 'USD'), 0)
  assert.equal(numberToMinor(-1, 'USD'), null)
  assert.equal(numberToMinor(Number.NaN, 'USD'), null)
  assert.equal(numberToMinor(Number.POSITIVE_INFINITY, 'USD'), null)
  assert.equal(numberToMinor(1e20, 'USD'), null)
})

test('minorToDecimalString: ida y vuelta exacta', () => {
  assert.equal(minorToDecimalString(2550, 'USD'), '25.50')
  assert.equal(minorToDecimalString(7, 'USD'), '0.07')
  assert.equal(minorToDecimalString(0, 'USD'), '0.00')
  assert.equal(minorToDecimalString(1500, 'JPY'), '1500')
  assert.equal(minorToDecimalString(1005, 'KWD'), '1.005')
  assert.equal(minorToDecimalString(-250, 'USD'), '-2.50')
  for (const [text, cur] of [['25.50', 'USD'], ['0.07', 'USD'], ['1500', 'JPY'], ['1.005', 'KWD'], ['123456.78', 'EUR']] as const) {
    const parsed = parseMajorToMinor(text, cur)
    assert.equal(parsed.ok && minorToDecimalString(parsed.minor, cur), text)
  }
})

test('formatMinor y formatSigned: formato local con signo', () => {
  assert.equal(formatMinor(123456, 'USD', 'en'), '$1,234.56')
  assert.equal(formatMinor(1500, 'JPY', 'en').replace(/\s/g, ''), '¥1,500')
  assert.equal(formatSigned('asset', 1000, 'USD', 'en'), '+$10.00')
  assert.equal(formatSigned('liability', 1000, 'USD', 'en'), '-$10.00')
  // Sin moneda valida: numero con los decimales de respaldo, nunca "NaN" ni excepcion.
  assert.equal(formatMinor(1000, null, 'en'), '10.00')
  assert.ok(!formatMinor(Number.NaN, 'USD', 'en').includes('NaN'))
})
