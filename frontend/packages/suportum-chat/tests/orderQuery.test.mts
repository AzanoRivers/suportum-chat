// Pruebas de la consulta de la lista de Ordenes dirigida por el servidor (lib/orderQuery): de la vista a los parametros,
// lectura defensiva de la respuesta, vista "lo mas nuevo arriba" y tipos con los seleccionados.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildOrderQuery,
  isNewestFirstPage,
  MAX_LISTED_TYPES,
  MAX_QUERY_CHARS,
  MAX_TYPE_FILTERS,
  orderQueryString,
  paymentLookupQuery,
  parseOrderListResponse,
  sumCounts,
  typesWithSelected,
  type OrderQueryView,
} from '../src/lib/orderQuery.ts'

const base: OrderQueryView = {
  statuses: ['pending', 'active', 'taken'],
  types: [],
  priority: 'all',
  assignment: 'all',
  source: 'all',
  search: '',
  sortField: 'activity',
  sortDirection: 'desc',
  page: 1,
  pageSize: 20,
}
const view = (over: Partial<OrderQueryView> = {}): OrderQueryView => ({ ...base, ...over })
const params = (over: Partial<OrderQueryView> = {}, staff = true) => Object.fromEntries(buildOrderQuery(view(over), staff))

test('vista por defecto: limite, desplazamiento, estados no finales y orden por actividad descendente', () => {
  assert.deepEqual(params(), {
    limit: '20',
    offset: '0',
    status: 'pending,active,taken',
    sort: 'activity',
    dir: 'desc',
  })
})

test('pagina y tamano se convierten en offset y limit', () => {
  assert.deepEqual([params({ page: 3, pageSize: 40 }).limit, params({ page: 3, pageSize: 40 }).offset], ['40', '80'])
  assert.equal(params({ page: 0 }).offset, '0')
  assert.equal(params({ page: Number.NaN }).offset, '0')
  assert.equal(params({ page: 2.9, pageSize: 20 }).offset, '20')
})

test('estados: vacio o todos no mandan filtro y el orden es el natural', () => {
  assert.equal('status' in params({ statuses: [] }), false)
  assert.equal('status' in params({ statuses: ['pending', 'active', 'taken', 'completed', 'settled', 'cancelled'] }), false)
  assert.equal(params({ statuses: ['cancelled', 'pending'] }).status, 'pending,cancelled')
})

test('tipos: csv, sin vacios ni con coma, y con tope de 20', () => {
  assert.equal(params({ types: ['repair', 'delivery'] }).type, 'repair,delivery')
  assert.equal('type' in params({ types: ['', 'a,b'] }), false)
  const many = Array.from({ length: 30 }, (_, i) => `t${i}`)
  assert.equal(params({ types: many }).type?.split(',').length, MAX_TYPE_FILTERS)
})

test('prioridad, asignacion y origen: todos no manda nada y el cliente no manda asignacion ni origen', () => {
  const filters = { priority: 'urgent', assignment: 'mine', source: 'api' } as const
  assert.deepEqual(
    [params(filters).priority, params(filters).assignment, params(filters).source],
    ['urgent', 'mine', 'api'],
  )
  const asClient = params(filters, false)
  assert.equal(asClient.priority, 'urgent')
  assert.equal('assignment' in asClient, false)
  assert.equal('source' in asClient, false)
  const clean = params({})
  assert.equal('priority' in clean || 'assignment' in clean || 'source' in clean, false)
})

test('busqueda: recortada, espacios colapsados, tope de 100 y vacia no manda q', () => {
  assert.equal(params({ search: '  ana   perez ' }).q, 'ana perez')
  assert.equal('q' in params({ search: '   ' }), false)
  assert.equal(params({ search: 'x'.repeat(300) }).q?.length, MAX_QUERY_CHARS)
})

test('caracteres especiales de la busqueda viajan codificados, no rompen la cadena', () => {
  const qs = orderQueryString(view({ search: 'a&b=c%20#d' }), true)
  assert.equal(new URLSearchParams(qs).get('q'), 'a&b=c%20#d')
  assert.equal(new URLSearchParams(qs).get('sort'), 'activity')
})

test('orden: campo y sentido', () => {
  const p = params({ sortField: 'amount', sortDirection: 'asc' })
  assert.deepEqual([p.sort, p.dir], ['amount', 'asc'])
})

test('la cadena es canonica: la misma vista da la misma cadena y cualquier cambio la distingue', () => {
  const a = orderQueryString(view(), true)
  assert.equal(orderQueryString(view({ statuses: ['taken', 'pending', 'active'] }), true), a)
  assert.notEqual(orderQueryString(view({ page: 2 }), true), a)
  assert.notEqual(orderQueryString(view({ search: 'x' }), true), a)
  assert.notEqual(orderQueryString(view({ sortDirection: 'asc' }), true), a)
  assert.notEqual(orderQueryString(view({ pageSize: 40 }), true), a)
  // Para el cliente, la asignacion no cuenta: no distingue la consulta.
  assert.equal(orderQueryString(view({ assignment: 'mine' }), false), orderQueryString(view(), false))
})

test('isNewestFirstPage: pagina 1, actividad o creacion descendente y sin busqueda', () => {
  assert.equal(isNewestFirstPage(view()), true)
  assert.equal(isNewestFirstPage(view({ sortField: 'created' })), true)
  assert.equal(isNewestFirstPage(view({ page: 2 })), false)
  assert.equal(isNewestFirstPage(view({ sortDirection: 'asc' })), false)
  assert.equal(isNewestFirstPage(view({ sortField: 'amount' })), false)
  assert.equal(isNewestFirstPage(view({ sortField: 'priority' })), false)
  assert.equal(isNewestFirstPage(view({ search: 'ana' })), false)
  assert.equal(isNewestFirstPage(view({ search: '  ' })), true)
})

test('paymentLookupQuery: busca por el id de pago con un limite pequeno', () => {
  const p = new URLSearchParams(paymentLookupQuery('  pi_3Nx&y '))
  assert.equal(p.get('q'), 'pi_3Nx&y')
  assert.equal(p.get('limit'), '10')
  assert.equal(p.has('status'), false)
})

test('parseOrderListResponse: respuesta completa', () => {
  const page = parseOrderListResponse({
    orders: [{ id: 'a' }, { id: 'b' }],
    total: 137,
    limit: 20,
    offset: 0,
    counts: { pending: 12, active: 3, taken: 9, completed: 80, settled: 0, cancelled: 33 },
    types: ['consulting', 'custom'],
  })
  assert.ok(page)
  assert.deepEqual(page.orders.map((o) => o.id), ['a', 'b'])
  assert.equal(page.total, 137)
  assert.deepEqual(page.counts, { pending: 12, active: 3, taken: 9, completed: 80, settled: 0, cancelled: 33 })
  assert.deepEqual(page.types, ['consulting', 'custom'])
  assert.equal(sumCounts(page.counts), 137)
})

test('parseOrderListResponse: sin orders o con forma invalida es un fallo (null)', () => {
  assert.equal(parseOrderListResponse(null), null)
  assert.equal(parseOrderListResponse('x'), null)
  assert.equal(parseOrderListResponse({}), null)
  assert.equal(parseOrderListResponse({ orders: 'no' }), null)
})

test('parseOrderListResponse: campos aditivos ausentes caen a valores neutros', () => {
  const page = parseOrderListResponse({ orders: [{ id: 'a' }, { id: 'b' }] })
  assert.ok(page)
  assert.equal(page.total, 2)
  assert.deepEqual(page.counts, { pending: 0, active: 0, taken: 0, completed: 0, settled: 0, cancelled: 0 })
  assert.deepEqual(page.types, [])
})

test('parseOrderListResponse: descarta ordenes sin id, contadores raros y tipos que no son texto', () => {
  const page = parseOrderListResponse({
    orders: [{ id: 'a' }, { nope: 1 }, null, { id: 7 }],
    total: -4,
    counts: { pending: 'x', active: -1, taken: 2.7, bogus: 9 },
    types: ['ok', 3, '', null],
  })
  assert.ok(page)
  assert.deepEqual(page.orders.map((o) => o.id), ['a'])
  assert.equal(page.total, 0)
  assert.deepEqual(page.counts, { pending: 0, active: 0, taken: 2, completed: 0, settled: 0, cancelled: 0 })
  assert.deepEqual(page.types, ['ok'])
})

test('parseOrderListResponse: tope de tipos listados', () => {
  const types = Array.from({ length: 80 }, (_, i) => `t${i}`)
  assert.equal(parseOrderListResponse({ orders: [], types })?.types.length, MAX_LISTED_TYPES)
})

test('typesWithSelected: une, sin repetir, alfabetico sin distinguir mayusculas, y conserva el elegido que ya no aparece', () => {
  assert.deepEqual(typesWithSelected(['repair', 'Custom'], ['delivery']), ['Custom', 'delivery', 'repair'])
  assert.deepEqual(typesWithSelected(['repair'], ['repair']), ['repair'])
  assert.deepEqual(typesWithSelected([], ['gone']), ['gone'])
  assert.deepEqual(typesWithSelected([], []), [])
})
