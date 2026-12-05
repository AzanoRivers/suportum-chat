// Moneda del chat y multi moneda (f29): lista cerrada con simbolo y decimales por moneda, lectura de /projects/currency, orden
// de saldos con la moneda por defecto primero, validacion de envio contra el saldo de ESA moneda y totales sin mezclar.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_CURRENCY,
  SUPPORTED_CURRENCIES,
  currencyDecimals,
  currencyInfo,
  currencyLabel,
  formatMinor,
  formatSigned,
  isSupportedCurrency,
  minorToDecimalString,
  numberToMinor,
  parseMajorToMinor,
} from '../src/lib/money.ts'
import {
  SUPPORTED_CURRENCY_CODES,
  currencyChoices,
  defaultFirst,
  initialCurrency,
  orderedBalances,
  parseDefaultCurrency,
  parseProjectCurrency,
} from '../src/lib/currency.ts'
import { buildTransfer } from '../src/lib/walletTransfer.ts'
import { balanceIn, parseWalletEntriesResponse, parseWalletResponse, type WalletBalance } from '../src/lib/walletQuery.ts'
import { formatAmount } from '../src/lib/orderDetails.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const CODES = ['USD', 'EUR', 'GBP', 'MXN', 'COP', 'CAD', 'AUD', 'BRL', 'ARS', 'CLP', 'PEN']

test('lista cerrada: las 11 monedas en el orden de la spec', () => {
  assert.deepEqual(SUPPORTED_CURRENCIES.map((c) => c.code), CODES)
  assert.deepEqual([...SUPPORTED_CURRENCY_CODES], CODES)
  assert.equal(DEFAULT_CURRENCY, 'USD')
  for (const c of SUPPORTED_CURRENCIES) assert.ok(c.symbol.length > 0, c.code)
})

test('decimales por moneda: CLP y COP sin decimales, el resto con 2', () => {
  for (const c of CODES) assert.equal(currencyDecimals(c), c === 'CLP' || c === 'COP' ? 0 : 2, c)
  assert.equal(currencyDecimals('JPY'), 0)
  assert.equal(currencyDecimals('KWD'), 3)
})

test('formato por moneda: simbolo y decimales', () => {
  assert.equal(formatMinor(123456, 'USD', 'en'), '$1,234.56')
  assert.equal(formatMinor(123456, 'EUR', 'en'), '€1,234.56')
  assert.equal(formatMinor(123456, 'GBP', 'en'), '£1,234.56')
  assert.equal(formatMinor(123456, 'MXN', 'en'), 'MX$1,234.56')
  assert.equal(formatMinor(123456, 'CAD', 'en'), 'CA$1,234.56')
  assert.equal(formatMinor(123456, 'AUD', 'en'), 'A$1,234.56')
  assert.equal(formatMinor(123456, 'BRL', 'en'), 'R$1,234.56')
  assert.equal(formatMinor(123456, 'ARS', 'en'), 'AR$1,234.56')
  assert.equal(formatMinor(123456, 'PEN', 'en'), 'S/1,234.56')
  // Sin decimales: la unidad menor es el peso
  assert.equal(formatMinor(150000, 'CLP', 'en'), 'CL$150,000')
  assert.equal(formatMinor(150000, 'COP', 'en'), 'COL$150,000')
  assert.equal(formatMinor(5, 'CLP', 'en'), 'CL$5')
  // En espanol cambia el separador de miles y decimal, no el simbolo
  assert.equal(formatMinor(1234567, 'MXN', 'es'), 'MX$12.345,67')
  // Negativos y movimientos con signo
  assert.equal(formatMinor(-2500, 'EUR', 'en'), '-€25.00')
  assert.equal(formatSigned('asset', 1000, 'COP', 'en'), '+COL$1,000')
  assert.equal(formatSigned('liability', 1000, 'EUR', 'en'), '-€10.00')
  // Una moneda fuera de la lista cae a Intl y nunca lanza
  assert.equal(formatMinor(1500, 'JPY', 'en').replace(/\s/g, ''), '¥1,500')
  assert.ok(!formatMinor(Number.NaN, 'CLP', 'en').includes('NaN'))
})

test('currencyInfo, isSupportedCurrency y etiqueta de selector', () => {
  assert.equal(currencyInfo('mxn')?.symbol, 'MX$')
  assert.equal(currencyInfo('JPY'), null)
  assert.equal(currencyInfo('???'), null)
  assert.equal(isSupportedCurrency('clp'), true)
  assert.equal(isSupportedCurrency('JPY'), false)
  assert.equal(isSupportedCurrency(null), false)
  assert.equal(currencyLabel('USD'), '$ USD')
  assert.equal(currencyLabel('MXN'), 'MX$ MXN')
  assert.equal(currencyLabel('JPY'), 'JPY')
})

test('conversion a unidades menores por moneda', () => {
  assert.deepEqual(parseMajorToMinor('1234.56', 'EUR'), { ok: true, minor: 123456 })
  assert.deepEqual(parseMajorToMinor('1500', 'CLP'), { ok: true, minor: 1500 })
  assert.deepEqual(parseMajorToMinor('1500', 'COP'), { ok: true, minor: 1500 })
  assert.deepEqual(parseMajorToMinor('1500.5', 'CLP'), { ok: false, error: 'tooManyDecimals' })
  assert.deepEqual(parseMajorToMinor('10.5', 'COP'), { ok: false, error: 'tooManyDecimals' })
  assert.deepEqual(parseMajorToMinor('10.5', 'PEN'), { ok: true, minor: 1050 })
  assert.equal(numberToMinor(49.99, 'BRL'), 4999)
  assert.equal(numberToMinor(1500, 'COP'), 1500)
  assert.equal(numberToMinor(1500.6, 'CLP'), 1501)
  assert.equal(minorToDecimalString(1500, 'COP'), '1500')
  assert.equal(minorToDecimalString(1050, 'PEN'), '10.50')
})

test('formatAmount de una orden usa simbolo y decimales de la lista cerrada', () => {
  assert.equal(formatAmount({ amount: 49.9, currency: 'EUR' }, 'en'), '€49.90')
  assert.equal(formatAmount({ amount: 1500, currency: 'COP' }, 'en'), 'COL$1,500')
  assert.equal(formatAmount({ amount: 49.9, currency: 'USD' }, 'en'), '$49.90')
  assert.equal(formatAmount({ amount: 12, currency: null }, 'en'), '12')
})

test('parseProjectCurrency: {default, supported} y descarta lo invalido', () => {
  assert.deepEqual(parseProjectCurrency({ default: 'eur', supported: ['USD', 'eur', 'EUR', 'x', 3] }), { default: 'EUR', supported: ['USD', 'EUR'] })
  for (const bad of [null, 'x', [], {}, { default: 'USD' }, { default: 'US', supported: ['USD'] }, { default: 'USD', supported: [] }, { default: 'USD', supported: 'USD' }]) {
    assert.equal(parseProjectCurrency(bad), null)
  }
  assert.equal(parseDefaultCurrency({ balances: [], default_currency: 'mxn' }), 'MXN')
  assert.equal(parseDefaultCurrency({ balances: [] }), null)
  assert.equal(parseDefaultCurrency(null), null)
})

const bal = (currency: string, balance: number): WalletBalance => ({ currency, balance, assets: Math.max(0, balance), liabilities: Math.max(0, -balance) })

test('orderedBalances: la por defecto primero, el resto en el orden del servidor, sin mezclar', () => {
  const list = [bal('EUR', 500), bal('USD', 100), bal('MXN', 900)]
  assert.deepEqual(orderedBalances(list, 'USD').map((b) => b.currency), ['USD', 'EUR', 'MXN'])
  assert.deepEqual(orderedBalances(list, 'MXN').map((b) => b.currency), ['MXN', 'EUR', 'USD'])
  assert.deepEqual(orderedBalances(list, null).map((b) => b.currency), ['EUR', 'USD', 'MXN'])
  // Cada moneda conserva su propio saldo
  assert.equal(orderedBalances(list, 'USD')[0]?.balance, 100)
  assert.equal(orderedBalances(list, 'USD')[1]?.balance, 500)
  // No toca la lista original
  assert.deepEqual(list.map((b) => b.currency), ['EUR', 'USD', 'MXN'])
})

test('orderedBalances: la moneda por defecto siempre aparece, con saldo cero si no hay movimientos', () => {
  assert.deepEqual(orderedBalances([], 'USD'), [{ currency: 'USD', balance: 0, assets: 0, liabilities: 0 }])
  const out = orderedBalances([bal('EUR', 300)], 'COP')
  assert.deepEqual(out.map((b) => b.currency), ['COP', 'EUR'])
  assert.equal(out[0]?.balance, 0)
  assert.deepEqual(orderedBalances([], null), [])
})

test('defaultFirst es estable', () => {
  const items = [{ currency: 'B', n: 1 }, { currency: 'A', n: 2 }, { currency: 'B', n: 3 }]
  assert.deepEqual(defaultFirst(items, 'B').map((i) => i.n), [1, 3, 2])
})

test('currencyChoices e initialCurrency', () => {
  assert.deepEqual(currencyChoices(['USD', 'EUR'], 'USD'), ['USD', 'EUR'])
  assert.deepEqual(currencyChoices(['USD', 'EUR'], 'JPY'), ['USD', 'EUR', 'JPY'])
  assert.deepEqual(currencyChoices([], null), CODES)
  assert.equal(initialCurrency('EUR', ['USD', 'EUR']), 'EUR')
  assert.equal(initialCurrency('JPY', ['USD', 'EUR']), 'USD')
  assert.equal(initialCurrency(null, []), 'USD')
})

test('saldos por moneda: el servidor manda uno por moneda y nunca se suman', () => {
  const parsed = parseWalletResponse({
    default_currency: 'USD',
    balances: [
      { currency: 'USD', balance: 1000, assets: 1500, liabilities: 500 },
      { currency: 'EUR', balance: 250, assets: 250, liabilities: 0 },
    ],
  })
  assert.equal(parsed?.length, 2)
  assert.equal(balanceIn(parsed ?? [], 'USD'), 1000)
  assert.equal(balanceIn(parsed ?? [], 'EUR'), 250)
  assert.equal(balanceIn(parsed ?? [], 'MXN'), 0)
})

test('totales del filtro: uno por moneda, sin mezclar', () => {
  const page = parseWalletEntriesResponse({
    entries: [],
    total: 0,
    totals: [
      { currency: 'USD', assets: 1000, liabilities: 200 },
      { currency: 'EUR', assets: 300, liabilities: 0 },
    ],
  })
  assert.deepEqual(page?.totals, [
    { currency: 'USD', assets: 1000, liabilities: 200 },
    { currency: 'EUR', assets: 300, liabilities: 0 },
  ])
})

test('buildTransfer: la moneda debe estar en la lista aceptada', () => {
  const ok = { operation: 'send' as const, userId: 'u1', amountText: '10', currencyText: 'eur', concept: 'Bono' }
  assert.deepEqual(buildTransfer(ok), { ok: true, request: { operation: 'send', user_id: 'u1', amount: 1000, currency: 'EUR', concept: 'Bono' } })
  assert.deepEqual(buildTransfer({ ...ok, currencyText: 'JPY' }), { ok: false, error: 'currencyNotSupported' })
  assert.deepEqual(buildTransfer({ ...ok, currencyText: 'EUR', supported: ['USD'] }), { ok: false, error: 'currencyNotSupported' })
  assert.equal(buildTransfer({ ...ok, currencyText: 'JPY', supported: ['JPY'] }).ok, true)
  // Los decimales son los de ESA moneda
  assert.deepEqual(buildTransfer({ ...ok, currencyText: 'CLP', amountText: '10.5' }), { ok: false, error: 'tooManyDecimals' })
  assert.deepEqual(buildTransfer({ ...ok, currencyText: 'CLP', amountText: '1500' }), { ok: true, request: { operation: 'send', user_id: 'u1', amount: 1500, currency: 'CLP', concept: 'Bono' } })
})

test('buildTransfer: retirar exige saldo suficiente de la cuenta en ESA moneda (tener USD no sirve para EUR)', () => {
  const balances = [bal('USD', 100000), bal('EUR', 500)]
  const base = { operation: 'withdraw' as const, userId: 'u1', concept: 'Ajuste', accountBalances: balances }
  assert.deepEqual(buildTransfer({ ...base, amountText: '10', currencyText: 'EUR' }), { ok: false, error: 'insufficientBalance' })
  assert.equal(buildTransfer({ ...base, amountText: '5', currencyText: 'EUR' }).ok, true)
  assert.equal(buildTransfer({ ...base, amountText: '10', currencyText: 'USD' }).ok, true)
  // Sin saldo en esa moneda
  assert.deepEqual(buildTransfer({ ...base, amountText: '1', currencyText: 'MXN' }), { ok: false, error: 'insufficientBalance' })
  // Recargar nunca exige saldo previo
  assert.equal(buildTransfer({ ...base, operation: 'topup', amountText: '10', currencyText: 'MXN' }).ok, true)
})

test('i18n: textos de moneda, saldo y errores de moneda en es y en', () => {
  for (const loc of [en, es]) {
    const l = loc as unknown as {
      settings: { screens: Record<string, string>; currency: Record<string, string> }
      wallet: { send: { balanceIn: string; errors: Record<string, string> } }
      money: { errors: Record<string, string> }
      orders: { payFlow: Record<string, string> }
      errors: Record<string, string>
    }
    assert.equal(typeof l.settings.screens.currency, 'string')
    for (const key of ['title', 'description', 'label', 'notice', 'example']) assert.equal(typeof l.settings.currency[key], 'string', key)
    assert.ok(l.settings.currency.example.includes('{amount}'))
    assert.ok(l.wallet.send.balanceIn.includes('{currency}') && l.wallet.send.balanceIn.includes('{amount}'))
    assert.equal(typeof l.wallet.send.errors.insufficientOwn, 'string')
    assert.equal(typeof l.wallet.send.errors.insufficientAccount, 'string')
    assert.equal(typeof l.money.errors.currencyNotSupported, 'string')
    assert.equal(typeof l.orders.payFlow.currencyLocked, 'string')
    // El mensaje de moneda no admitida nombra todas las aceptadas (la constante unica manda)
    for (const code of CODES) {
      assert.ok(l.errors.CURRENCY_NOT_SUPPORTED.includes(code), `CURRENCY_NOT_SUPPORTED ${code}`)
      assert.ok(l.money.errors.currencyNotSupported.includes(code), `currencyNotSupported ${code}`)
    }
    assert.equal(typeof l.errors.INSUFFICIENT_BALANCE, 'string')
  }
})
