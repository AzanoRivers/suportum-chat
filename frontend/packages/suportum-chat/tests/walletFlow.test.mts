import test from 'node:test'
import assert from 'node:assert/strict'
import {
  appliedWalletFilterCount,
  balanceIn,
  buildAccountsQuery,
  buildWalletQuery,
  currenciesOf,
  entryOperationLabel,
  freshViewedAccount,
  parseAccountsResponse,
  parseWalletBalance,
  parseWalletEntriesResponse,
  parseWalletEntry,
  parseWalletEvent,
  parseWalletResponse,
  withoutAccount,
  type WalletView,
} from '../src/lib/walletQuery.ts'
import {
  buildPayRequest,
  choiceBlock,
  isMoneyChoice,
  newIdempotencyKey,
  orderAmountMinor,
  paidProgress,
  parseOrderPayments,
  payPrefill,
  paySummary,
  showPaymentPanel,
} from '../src/lib/orderPaymentFlow.ts'
import { buildTransfer, defaultTransferCurrency, sourceBalances, transferErrorKey, transferValidationKey } from '../src/lib/walletTransfer.ts'
import { orderLinkState, readOrderLinkId } from '../src/lib/orderLink.ts'

const baseView: WalletView = {
  kind: 'all',
  currency: 'all',
  from: '',
  to: '',
  search: '',
  sortField: 'created',
  sortDirection: 'desc',
  page: 1,
  pageSize: 20,
}
const query = (over: Partial<WalletView> = {}, userId: string | null = null) => Object.fromEntries(buildWalletQuery({ ...baseView, ...over }, userId))

test('walletQuery: defectos y paginacion', () => {
  assert.deepEqual(query(), { limit: '20', offset: '0', sort: 'created', dir: 'desc' })
  assert.deepEqual([query({ page: 3, pageSize: 40 }).limit, query({ page: 3, pageSize: 40 }).offset], ['40', '80'])
  assert.equal(query({ page: 0 }).offset, '0')
  assert.equal(query({ page: Number.NaN }).offset, '0')
  assert.equal(query({ pageSize: 500 }).limit, '100')
})

test('walletQuery: filtros canonicos, fechas validas y usuario', () => {
  assert.equal(query({ kind: 'asset' }).kind, 'asset')
  assert.equal('kind' in query({ kind: 'all' }), false)
  assert.equal(query({ currency: 'usd' }).currency, 'USD')
  assert.equal('currency' in query({ currency: 'all' }), false)
  assert.equal(query({ search: '  pago   uno ' }).q, 'pago uno')
  assert.equal(query({ search: 'x'.repeat(300) }).q?.length, 100)
  assert.equal(query({ from: '2026-12-01', to: '2026-12-31' }).from, '2026-12-01')
  assert.equal('from' in query({ from: '2026-13-45' }), false)
  assert.equal('to' in query({ to: 'manana' }), false)
  // Rango invertido: se intercambia.
  assert.deepEqual([query({ from: '2026-12-31', to: '2026-12-01' }).from, query({ from: '2026-12-31', to: '2026-12-01' }).to], ['2026-12-01', '2026-12-31'])
  assert.equal(query({}, 'u1').user_id, 'u1')
  assert.equal('user_id' in query({}, null), false)
  assert.equal('user_id' in query({}, ''), false)
  assert.equal(query({ sortField: 'amount', sortDirection: 'asc' }).sort, 'amount')
})

test('appliedWalletFilterCount: tipo, moneda, fechas y busqueda cuentan como un grupo cada uno', () => {
  const none = { kind: 'all' as const, currency: 'all', from: '', to: '', search: '' }
  assert.equal(appliedWalletFilterCount(none), 0)
  assert.equal(appliedWalletFilterCount({ ...none, kind: 'asset' }), 1)
  assert.equal(appliedWalletFilterCount({ ...none, currency: 'USD' }), 1)
  assert.equal(appliedWalletFilterCount({ ...none, from: '2026-12-01', to: '2026-12-02' }), 1)
  assert.equal(appliedWalletFilterCount({ ...none, search: 'a', kind: 'liability', currency: 'EUR', to: '2026-12-02' }), 4)
  assert.equal(appliedWalletFilterCount({ ...none, search: '   ' }), 0)
})

test('parseWalletEntry: lectura defensiva', () => {
  const ok = parseWalletEntry({
    id: 'e1', kind: 'asset', amount: 2550, currency: 'usd', concept: 'Pago', source: 'order',
    order_id: 'o1', order_reference: 'ORD-1A2B3C4D', reversal_of: null, created_at: '2026-12-04T10:00:00Z',
  })
  assert.deepEqual(ok, {
    id: 'e1', kind: 'asset', amount: 2550, currency: 'USD', concept: 'Pago', source: 'order',
    orderId: 'o1', orderReference: 'ORD-1A2B3C4D', reversalOf: null, reversed: false, createdAt: '2026-12-04T10:00:00Z',
    operation: null, transferId: null, counterparty: null,
  })
  const base = { id: 'e', kind: 'liability', amount: 5, currency: 'USD', created_at: 'x' }
  assert.equal(parseWalletEntry({ ...base, kind: 'other' }), null)
  assert.equal(parseWalletEntry({ ...base, amount: 0 }), null)
  assert.equal(parseWalletEntry({ ...base, amount: 1.5 }), null)
  assert.equal(parseWalletEntry({ ...base, amount: '5' }), null)
  assert.equal(parseWalletEntry({ ...base, currency: 'dollars' }), null)
  assert.equal(parseWalletEntry({ ...base, id: '' }), null)
  assert.equal(parseWalletEntry(null), null)
  assert.equal(parseWalletEntry([]), null)
  const sparse = parseWalletEntry(base)
  assert.equal(sparse?.concept, '')
  assert.equal(sparse?.orderId, null)
  assert.equal(sparse?.source, 'order')
})

test('parseWalletEntriesResponse: pagina, total y totales', () => {
  const entry = { id: 'e1', kind: 'asset', amount: 100, currency: 'USD', concept: 'a', created_at: 't' }
  const page = parseWalletEntriesResponse({
    entries: [entry, { nope: true }, { ...entry, id: 'e2', kind: 'liability' }],
    total: 57,
    totals: [{ currency: 'usd', assets: 5000, liabilities: 1500 }],
  })
  assert.ok(page)
  assert.deepEqual(page.entries.map((e) => e.id), ['e1', 'e2'])
  assert.equal(page.total, 57)
  assert.deepEqual(page.totals, [{ currency: 'USD', assets: 5000, liabilities: 1500 }])
  // Totales como un solo objeto (sin separar por moneda).
  assert.deepEqual(parseWalletEntriesResponse({ entries: [], totals: { assets: 10, liabilities: 0 } })?.totals, [{ currency: null, assets: 10, liabilities: 0 }])
  // Faltantes: total al largo de la pagina, totales vacios.
  const sparse = parseWalletEntriesResponse({ entries: [entry] })
  assert.equal(sparse?.total, 1)
  assert.deepEqual(sparse?.totals, [])
  assert.equal(parseWalletEntriesResponse({ entries: 'x' }), null)
  assert.equal(parseWalletEntriesResponse(null), null)
})

test('saldos: lectura, derivacion y consultas de cuentas', () => {
  assert.deepEqual(parseWalletBalance({ currency: 'usd', balance: 700, assets: 1000, liabilities: 300 }), {
    currency: 'USD', balance: 700, assets: 1000, liabilities: 300,
  })
  assert.deepEqual(parseWalletBalance({ currency: 'USD', assets: 1000, liabilities: 300 })?.balance, 700)
  assert.equal(parseWalletBalance({ currency: 'US', balance: 1 }), null)
  assert.equal(parseWalletBalance({ currency: 'USD', balance: 1.5 }), null)
  assert.deepEqual(parseWalletResponse({ balances: [{ currency: 'USD', balance: 5, assets: 5, liabilities: 0 }, null] })?.length, 1)
  assert.equal(parseWalletResponse({}), null)
  const balances = [{ currency: 'USD', balance: 5, assets: 5, liabilities: 0 }, { currency: 'EUR', balance: -2, assets: 0, liabilities: 2 }]
  assert.equal(balanceIn(balances, 'EUR'), -2)
  assert.equal(balanceIn(balances, 'JPY'), 0)
  assert.deepEqual(currenciesOf(balances, 'all'), ['EUR', 'USD'])
  assert.deepEqual(currenciesOf(balances, 'jpy'), ['EUR', 'JPY', 'USD'])
  assert.equal(buildAccountsQuery('all', ''), 'limit=100')
  assert.equal(buildAccountsQuery('agent', ' ana  '), 'limit=100&role=agent&q=ana')
})

test('parseAccountsResponse y parseWalletEvent', () => {
  const accounts = parseAccountsResponse({
    accounts: [
      { id: 'u1', username: 'ana', role: 'agent', balances: [{ currency: 'USD', balance: 5, assets: 5, liabilities: 0 }] },
      { user_id: 'u2', name: 'beto', role: 'weird' },
      { id: 'u3' },
    ],
  })
  assert.deepEqual(accounts?.map((a) => [a.id, a.name, a.role, a.balances.length]), [['u1', 'ana', 'agent', 1], ['u2', 'beto', 'client', 0]])
  assert.equal(parseAccountsResponse({ accounts: 5 }), null)
  assert.deepEqual(parseWalletEvent({ user_id: 'u1', balances: [{ currency: 'USD', balance: 5, assets: 5, liabilities: 0 }] })?.userId, 'u1')
  assert.deepEqual(parseWalletEvent({ user_id: 'u1' })?.balances, [])
  assert.equal(parseWalletEvent({ balances: [] }), null)
  assert.equal(parseWalletEvent('x'), null)
})

// ── Flujo de pago de la orden ────────────────────────────────────

test('showPaymentPanel: solo admin y orden abierta', () => {
  assert.equal(showPaymentPanel('admin', 'taken'), true)
  assert.equal(showPaymentPanel('admin', 'completed'), true)
  assert.equal(showPaymentPanel('admin', 'settled'), false)
  assert.equal(showPaymentPanel('admin', 'cancelled'), false)
  assert.equal(showPaymentPanel('agent', 'taken'), false)
  assert.equal(showPaymentPanel('client', 'taken'), false)
})

test('choiceBlock: dinero pide agente; settled pide orden tomada o completada', () => {
  assert.equal(choiceBlock('paid', { status: 'taken', hasAgent: false }), 'noAgent')
  assert.equal(choiceBlock('partial', { status: 'pending', hasAgent: false }), 'noAgent')
  assert.equal(choiceBlock('voided', { status: 'pending', hasAgent: false }), null)
  assert.equal(choiceBlock('held', { status: 'active', hasAgent: false }), null)
  assert.equal(choiceBlock('paid', { status: 'active', hasAgent: true }), null)
  assert.equal(choiceBlock('settled', { status: 'active', hasAgent: true }), 'needsTaken')
  assert.equal(choiceBlock('settled', { status: 'taken', hasAgent: true }), null)
  assert.equal(choiceBlock('settled', { status: 'completed', hasAgent: true }), null)
  assert.equal(isMoneyChoice('settled'), true)
  assert.equal(isMoneyChoice('voided'), false)
})

test('buildPayRequest: monto en unidades menores, moneda opcional y nota', () => {
  const input = { amountText: '49,99', currencyText: '', note: '  gracias ' }
  assert.deepEqual(buildPayRequest('paid', input, 'taken'), {
    ok: true, request: { state: 'paid', amount: 4999, note: 'gracias' }, completeFirst: false,
  })
  assert.deepEqual(buildPayRequest('partial', { ...input, currencyText: 'eur', note: '' }, 'taken'), {
    ok: true, request: { state: 'partial', amount: 4999, currency: 'EUR' }, completeFirst: false,
  })
  // settled se envia como paid y completa primero solo desde Tomada.
  assert.deepEqual(buildPayRequest('settled', input, 'taken'), {
    ok: true, request: { state: 'paid', amount: 4999, note: 'gracias' }, completeFirst: true,
  })
  const done = buildPayRequest('settled', input, 'completed')
  assert.equal(done.ok && done.completeFirst, false)
  // La moneda decide los decimales.
  assert.deepEqual(buildPayRequest('paid', { amountText: '1500', currencyText: 'JPY', note: '' }, 'taken').ok, true)
  assert.deepEqual(buildPayRequest('paid', { amountText: '1500.5', currencyText: 'JPY', note: '' }, 'taken'), { ok: false, error: 'tooManyDecimals' })
})

test('buildPayRequest: anulado y retenido no llevan monto; errores', () => {
  const blank = { amountText: '', currencyText: '', note: '' }
  assert.deepEqual(buildPayRequest('voided', blank, 'taken'), { ok: true, request: { state: 'voided' }, completeFirst: false })
  assert.deepEqual(buildPayRequest('held', { ...blank, note: 'revisar' }, 'taken'), { ok: true, request: { state: 'held', note: 'revisar' }, completeFirst: false })
  assert.deepEqual(buildPayRequest('paid', blank, 'taken'), { ok: false, error: 'empty' })
  assert.deepEqual(buildPayRequest('paid', { ...blank, amountText: '0' }, 'taken'), { ok: false, error: 'notPositive' })
  assert.deepEqual(buildPayRequest('paid', { ...blank, amountText: '5', currencyText: 'dolar' }, 'taken'), { ok: false, error: 'currencyInvalid' })
  assert.deepEqual(buildPayRequest('paid', { ...blank, amountText: '5', note: 'x'.repeat(501) }, 'taken'), { ok: false, error: 'noteTooLong' })
})

test('orderAmountMinor y paySummary', () => {
  assert.equal(orderAmountMinor({ amount: 49.99, currency: 'USD' }), 4999)
  assert.equal(orderAmountMinor({ amount: 1500, currency: 'JPY' }), 1500)
  assert.equal(orderAmountMinor(null), null)
  assert.deepEqual(paySummary({ agent_id: 'a1', agent_name: 'Ana', client_id: 'c1', client_name: 'Beto' }), { receiver: 'Ana', payer: 'Beto' })
  assert.deepEqual(paySummary({ agent_id: null, agent_name: null, client_id: null, client_name: 'x@y.com' }), { receiver: null, payer: null })
  assert.deepEqual(paySummary({ agent_id: 'a1', agent_name: null, client_id: 'c1', client_name: 'Beto' }).receiver, '')
})

test('paidProgress: avance, faltante y exceso', () => {
  assert.deepEqual(paidProgress(2500, 10000), { ratio: 0.25, remaining: 7500, over: false })
  assert.deepEqual(paidProgress(10000, 10000), { ratio: 1, remaining: 0, over: false })
  assert.deepEqual(paidProgress(12000, 10000), { ratio: 1, remaining: 0, over: true })
  assert.deepEqual(paidProgress(500, null), { ratio: 0, remaining: 0, over: false })
  assert.deepEqual(paidProgress(500, 0), { ratio: 0, remaining: 0, over: false })
  assert.deepEqual(paidProgress(-5, 100), { ratio: 0, remaining: 100, over: false })
})

test('parseOrderPayments: lectura defensiva y total', () => {
  const data = parseOrderPayments({
    payments: [
      { id: 'p1', state: 'partial', amount: 2500, currency: 'usd', note: 'primero', created_at: 't1' },
      { id: 'p2', state: 'held', created_at: 't2' },
      { state: 'paid' },
      { id: 'p3', state: 'paid', amount: 1.5, created_at: 't3' },
    ],
    total_paid: 2500,
    currency: 'usd',
  })
  assert.ok(data)
  assert.deepEqual(data.payments.map((p) => [p.id, p.amount, p.currency, p.note]), [['p1', 2500, 'USD', 'primero'], ['p2', null, null, null], ['p3', null, null, null]])
  assert.equal(data.total, 2500)
  assert.equal(data.currency, 'USD')
  // Sin total: suma de los pagos que mueven dinero.
  assert.equal(parseOrderPayments({ payments: [{ id: 'a', state: 'paid', amount: 100, created_at: 't' }, { id: 'b', state: 'voided', amount: 50, created_at: 't' }] })?.total, 100)
  assert.equal(parseOrderPayments({ payments: 'x' }), null)
  assert.equal(parseOrderPayments(undefined), null)
})

test('newIdempotencyKey: unica por envio y estable en el formato', () => {
  const a = newIdempotencyKey()
  const b = newIdempotencyKey()
  assert.notEqual(a, b)
  assert.ok(a.length >= 16 && a.length <= 64)
  let n = 0
  const seq = () => (n += 0.123) % 1
  assert.match(newIdempotencyKey(seq, () => 1234), /^sup-[0-9a-z]+-[0-9a-f]{16}$/)
})

// ── Gestionar saldo ──────────────────────────────────────────────

const usd = (balance: number) => [{ currency: 'USD', balance, assets: Math.max(0, balance), liabilities: 0 }]

test('buildTransfer: valida en orden y arma el cuerpo por operacion en unidades menores', () => {
  const ok = { operation: 'send' as const, userId: 'u1', adminId: 'a1', amountText: '10,50', currencyText: 'usd', concept: '  Bono  ' }
  assert.deepEqual(buildTransfer(ok), { ok: true, request: { operation: 'send', user_id: 'u1', amount: 1050, currency: 'USD', concept: 'Bono' } })
  assert.deepEqual(buildTransfer({ ...ok, operation: 'withdraw' }), { ok: true, request: { operation: 'withdraw', user_id: 'u1', amount: 1050, currency: 'USD', concept: 'Bono' } })
  // Recargar no lleva cuenta (aunque se pase) y no valida saldo.
  assert.deepEqual(buildTransfer({ ...ok, operation: 'topup', ownBalances: [], accountBalances: [] }), { ok: true, request: { operation: 'topup', amount: 1050, currency: 'USD', concept: 'Bono' } })
  assert.deepEqual(buildTransfer({ ...ok, operation: 'topup', userId: null }).ok, true)
  assert.equal('kind' in (buildTransfer(ok).ok ? (buildTransfer(ok) as { request: object }).request : {}), false)
  assert.deepEqual(buildTransfer({ ...ok, userId: null }), { ok: false, error: 'accountRequired' })
  assert.deepEqual(buildTransfer({ ...ok, operation: 'withdraw', userId: '' }), { ok: false, error: 'accountRequired' })
  assert.deepEqual(buildTransfer({ ...ok, currencyText: 'US' }), { ok: false, error: 'currencyInvalid' })
  assert.deepEqual(buildTransfer({ ...ok, amountText: '' }), { ok: false, error: 'empty' })
  assert.deepEqual(buildTransfer({ ...ok, amountText: '0' }), { ok: false, error: 'notPositive' })
  assert.deepEqual(buildTransfer({ ...ok, amountText: '1.234' }), { ok: false, error: 'tooManyDecimals' })
  assert.deepEqual(buildTransfer({ ...ok, amountText: '10000000001' }), { ok: false, error: 'tooLarge' })
  assert.deepEqual(buildTransfer({ ...ok, concept: '   ' }), { ok: false, error: 'conceptRequired' })
  assert.deepEqual(buildTransfer({ ...ok, concept: 'x'.repeat(201) }), { ok: false, error: 'conceptTooLong' })
  assert.equal(buildTransfer({ ...ok, concept: 'x'.repeat(200) }).ok, true)
})

test('buildTransfer: el propio admin no es contraparte, salvo al recargar', () => {
  const base = { userId: 'a1', adminId: 'a1', amountText: '5', currencyText: 'USD', concept: 'x' }
  assert.deepEqual(buildTransfer({ ...base, operation: 'send' }), { ok: false, error: 'selfAccount' })
  assert.deepEqual(buildTransfer({ ...base, operation: 'withdraw' }), { ok: false, error: 'selfAccount' })
  assert.equal(buildTransfer({ ...base, operation: 'topup' }).ok, true)
})

test('buildTransfer: enviar valida el saldo propio y retirar el de la cuenta, siempre en esa moneda', () => {
  const base = { userId: 'u1', adminId: 'a1', amountText: '10', currencyText: 'USD', concept: 'x' }
  // Enviar: saldo del admin (1000 alcanza justo, 999 no). El saldo de la cuenta no cuenta.
  assert.equal(buildTransfer({ ...base, operation: 'send', ownBalances: usd(1000), accountBalances: usd(0) }).ok, true)
  assert.deepEqual(buildTransfer({ ...base, operation: 'send', ownBalances: usd(999), accountBalances: usd(99999) }), { ok: false, error: 'insufficientBalance' })
  // Otra moneda no compensa.
  assert.deepEqual(buildTransfer({ ...base, operation: 'send', currencyText: 'EUR', ownBalances: usd(99999) }), { ok: false, error: 'insufficientBalance' })
  // Retirar: saldo de la cuenta. El del admin no cuenta.
  assert.equal(buildTransfer({ ...base, operation: 'withdraw', ownBalances: usd(0), accountBalances: usd(1000) }).ok, true)
  assert.deepEqual(buildTransfer({ ...base, operation: 'withdraw', ownBalances: usd(99999), accountBalances: usd(999) }), { ok: false, error: 'insufficientBalance' })
  // Saldos aun no conocidos: no se bloquea (decide el servidor).
  assert.equal(buildTransfer({ ...base, operation: 'send' }).ok, true)
  assert.equal(buildTransfer({ ...base, operation: 'withdraw' }).ok, true)
})

test('sourceBalances y claves de error', () => {
  const own = usd(1)
  const acc = usd(2)
  assert.equal(sourceBalances('send', own, acc), own)
  assert.equal(sourceBalances('withdraw', own, acc), acc)
  assert.equal(sourceBalances('topup', own, acc), undefined)
  assert.equal(transferValidationKey('insufficientBalance', 'send'), 'wallet.send.errors.insufficientOwn')
  assert.equal(transferValidationKey('insufficientBalance', 'withdraw'), 'wallet.send.errors.insufficientAccount')
  assert.equal(transferValidationKey('selfAccount', 'send'), 'wallet.send.errors.selfAccount')
  assert.equal(transferValidationKey('tooLarge', 'send'), 'money.errors.tooLarge')
  assert.equal(transferErrorKey('INSUFFICIENT_BALANCE', 'send'), 'insufficientOwn')
  assert.equal(transferErrorKey('INSUFFICIENT_BALANCE', 'withdraw'), 'insufficientAccount')
  assert.equal(transferErrorKey('IDEMPOTENCY_CONFLICT'), 'idempotencyConflict')
  assert.equal(transferErrorKey('NOT_FOUND'), 'notFound')
  assert.equal(transferErrorKey('RATE_LIMITED'), 'rateLimited')
  assert.equal(transferErrorKey('INTERNAL_ERROR'), 'generic')
  assert.equal(transferErrorKey(null), 'generic')
})

test('withoutAccount: el admin no se ofrece como contraparte', () => {
  const mk = (id: string) => ({ id, name: id, role: 'agent' as const, balances: [] })
  const list = [mk('a1'), mk('u1'), mk('u2')]
  assert.deepEqual(withoutAccount(list, 'a1').map((a) => a.id), ['u1', 'u2'])
  assert.equal(withoutAccount(list, null), list)
  assert.equal(withoutAccount(list, 'zzz'), list)
})

test('parseWalletEntry: operacion, transferencia y contraparte', () => {
  const base = { id: 'e', kind: 'liability', amount: 5, currency: 'USD', created_at: 't' }
  const sent = parseWalletEntry({ ...base, operation: 'send_out', transfer_id: 'tr1', counterparty: { user_id: 'u2', username: 'ana' } })
  assert.equal(sent?.operation, 'send_out')
  assert.equal(sent?.transferId, 'tr1')
  assert.deepEqual(sent?.counterparty, { userId: 'u2', username: 'ana' })
  // Viejos y de ordenes: todo null. Valores raros tambien.
  const old = parseWalletEntry({ ...base, operation: null, transfer_id: null, counterparty: null })
  assert.deepEqual([old?.operation, old?.transferId, old?.counterparty], [null, null, null])
  assert.equal(parseWalletEntry({ ...base, operation: 'hack' })?.operation, null)
  assert.equal(parseWalletEntry({ ...base })?.operation, null)
  assert.equal(parseWalletEntry({ ...base, counterparty: { user_id: '' } })?.counterparty, null)
  assert.deepEqual(parseWalletEntry({ ...base, counterparty: { user_id: 'u9', username: null } })?.counterparty, { userId: 'u9', username: null })
})

test('entryOperationLabel: etiqueta segun operacion y cuenta que la ve', () => {
  const cp = { userId: 'u2', username: 'ana' }
  assert.equal(entryOperationLabel({ operation: null, counterparty: cp }), null)
  assert.deepEqual(entryOperationLabel({ operation: 'topup', counterparty: { userId: 'a1', username: 'root' } }), { key: 'topup', name: null })
  assert.deepEqual(entryOperationLabel({ operation: 'send_out', counterparty: cp }), { key: 'send_out', name: 'ana' })
  assert.deepEqual(entryOperationLabel({ operation: 'send_in', counterparty: cp }), { key: 'send_in', name: 'ana' })
  // La cuenta retirada no nombra a nadie ("Retiro por admin"); el admin ve de quien retiro.
  assert.deepEqual(entryOperationLabel({ operation: 'withdraw_out', counterparty: { userId: 'a1', username: 'root' } }), { key: 'withdraw_out', name: null })
  assert.deepEqual(entryOperationLabel({ operation: 'withdraw_in', counterparty: cp }), { key: 'withdraw_in', name: 'ana' })
  // Cuenta borrada: sin nombre.
  assert.deepEqual(entryOperationLabel({ operation: 'send_in', counterparty: null }), { key: 'send_in', name: null })
})

test('defaultTransferCurrency: la primera que la cuenta use, si no USD', () => {
  assert.equal(defaultTransferCurrency(['eur', 'USD']), 'EUR')
  assert.equal(defaultTransferCurrency(['??', 'JPY']), 'JPY')
  assert.equal(defaultTransferCurrency([]), 'USD')
})

// ── Enlace a una orden ───────────────────────────────────────────

test('orderLink: el id viaja en el estado inicial y se lee con defensa', () => {
  assert.deepEqual(orderLinkState('o1'), { orderId: 'o1' })
  assert.equal(readOrderLinkId({ orderId: 'o1' }), 'o1')
  assert.equal(readOrderLinkId({ orderId: '' }), null)
  assert.equal(readOrderLinkId({ orderId: 5 }), null)
  assert.equal(readOrderLinkId({ orderId: 'x'.repeat(65) }), null)
  assert.equal(readOrderLinkId(null), null)
  assert.equal(readOrderLinkId('o1'), null)
  assert.equal(readOrderLinkId([]), null)
  assert.equal(readOrderLinkId(undefined), null)
})

test('payPrefill: lo que falta, con y sin pagos previos', () => {
  assert.equal(payPrefill('paid', 10000, 0), 10000)
  assert.equal(payPrefill('settled', 10000, 4000), 6000)
  assert.equal(payPrefill('paid', 10000, 10000), 10000)
  assert.equal(payPrefill('paid', 10000, 12000), 10000)
  assert.equal(payPrefill('paid', null, 0), null)
  assert.equal(payPrefill('partial', 10000, 0), null)
  assert.equal(payPrefill('voided', 10000, 0), null)
})

test('freshViewedAccount: la copia sobrevive a listas que no la traen y se pone al dia si aparece', () => {
  const bal = (balance: number) => [{ currency: 'USD', balance, assets: balance, liabilities: 0 }]
  const mine = { id: 'u1', name: 'Ana', role: 'agent' as const, balances: bal(500) }
  assert.equal(freshViewedAccount(null, [mine]), null)
  assert.equal(freshViewedAccount(mine, []), mine)
  assert.equal(freshViewedAccount(mine, [{ id: 'u2', name: 'Otro', role: 'client' as const, balances: [] }]), mine)
  assert.equal(freshViewedAccount(mine, [{ ...mine, balances: bal(500) }]), mine)
  const updated = { ...mine, balances: bal(900) }
  assert.equal(freshViewedAccount(mine, [updated]), updated)
})

test('walletViewStore: la cuenta mirada guarda su copia y no depende de la lista compartida', async () => {
  const { useWalletViewStore } = await import('../src/store/walletViewStore.ts')
  const acc = { id: 'u9', name: 'Bruno', role: 'client' as const, balances: [{ currency: 'USD', balance: 100, assets: 100, liabilities: 0 }] }
  useWalletViewStore.getState().setAccount(acc)
  assert.equal(useWalletViewStore.getState().accountId, 'u9')
  assert.equal(useWalletViewStore.getState().viewedAccount?.name, 'Bruno')
  // Una lista con otras cuentas (busqueda) no la borra.
  useWalletViewStore.getState().refreshViewedAccount([])
  assert.equal(useWalletViewStore.getState().viewedAccount?.balances[0]?.balance, 100)
  // Una lista que la trae con saldo nuevo la pone al dia.
  useWalletViewStore.getState().refreshViewedAccount([{ ...acc, balances: [{ currency: 'USD', balance: 250, assets: 250, liabilities: 0 }] }])
  assert.equal(useWalletViewStore.getState().viewedAccount?.balances[0]?.balance, 250)
  useWalletViewStore.getState().setAccount(null)
  assert.equal(useWalletViewStore.getState().accountId, null)
  assert.equal(useWalletViewStore.getState().viewedAccount, null)
})
