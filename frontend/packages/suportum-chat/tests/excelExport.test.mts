// Pruebas de f41: exportar a Excel (lib/excelExport, lib/downloadBlob, parametros de las tres pantallas, lectura de fuente de
// que el boton es solo staff), el atajo "Asignadas a mi" y las claves i18n nuevas. Sin red ni navegador.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  EXPORT_PATHS,
  exportErrorKey,
  exportErrorTone,
  exportFileName,
  exportLang,
  exportUrl,
  localDateStamp,
  performExport,
  type ExportDeps,
  type ExportRequest,
} from '../src/lib/excelExport.ts'
import { downloadHostOf, REVOKE_DELAY_MS, saveBlobFile, type DownloadEnv } from '../src/lib/downloadBlob.ts'
import { buildOrderQuery, orderExportParams, orderQueryString, type OrderQueryView } from '../src/lib/orderQuery.ts'
import { ALL_ORDER_STATUSES, appliedOrderFilterCount, toggleMineAssignment } from '../src/lib/orderView.ts'
import {
  accountsExportParams,
  buildAccountsQuery,
  otherAccountId,
  walletExportParams,
  walletQueryString,
  type WalletView,
} from '../src/lib/walletQuery.ts'
import { createFetchGate } from '../src/lib/requestSeq.ts'
import { useOrderViewStore } from '../src/store/orderViewStore.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const EM_DASH = String.fromCharCode(0x2014)
const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')

const orderView: Omit<OrderQueryView, 'page' | 'pageSize'> = {
  statuses: ['completed', 'cancelled'],
  types: ['repair'],
  priority: 'high',
  assignment: 'mine',
  source: 'api',
  paymentStates: ['paid'],
  search: '  ana  perez ',
  sortField: 'amount',
  sortDirection: 'asc',
}
const walletView: Omit<WalletView, 'page' | 'pageSize'> = {
  kind: 'asset',
  currency: 'usd',
  from: '2026-01-01',
  to: '2026-02-01',
  search: 'recarga',
  sortField: 'created',
  sortDirection: 'desc',
}

// ── URL, idioma y nombre del archivo ─────────────────────────────

test('exportLang: es se mantiene y cualquier otro valor cae a en', () => {
  assert.equal(exportLang('es'), 'es')
  assert.equal(exportLang('en'), 'en')
  assert.equal(exportLang('fr'), 'en')
  assert.equal(exportLang(undefined), 'en')
})

test('exportUrl: ruta de cada recurso con los filtros y lang, sin page, limit ni offset', () => {
  const params = new URLSearchParams('status=completed&page=3&limit=20&offset=40&sort=amount')
  const url = exportUrl('orders', params, 'es')
  assert.equal(url, '/api/v1/orders/export?status=completed&sort=amount&lang=es')
  assert.equal(exportUrl('wallet', new URLSearchParams(), 'en'), '/api/v1/wallet/entries/export?lang=en')
  assert.equal(exportUrl('accounts', new URLSearchParams('role=agent'), 'xx'), '/api/v1/wallet/accounts/export?role=agent&lang=en')
  assert.deepEqual(Object.values(EXPORT_PATHS), ['/api/v1/orders/export', '/api/v1/wallet/entries/export', '/api/v1/wallet/accounts/export'])
})

test('exportUrl: no modifica los parametros de la vista y reemplaza un lang previo', () => {
  const params = new URLSearchParams('limit=20&lang=en')
  const url = exportUrl('orders', params, 'es')
  assert.equal(params.toString(), 'limit=20&lang=en')
  assert.equal(url, '/api/v1/orders/export?lang=es')
})

test('localDateStamp y exportFileName: fecha local YYYY-MM-DD con ceros', () => {
  const day = new Date(2026, 0, 5, 23, 59)
  assert.equal(localDateStamp(day), '2026-01-05')
  assert.equal(exportFileName('orders', day), 'suportum-ordenes-2026-01-05.xlsx')
  assert.equal(exportFileName('wallet', day), 'suportum-wallet-2026-01-05.xlsx')
  assert.equal(exportFileName('accounts', new Date(2026, 11, 31)), 'suportum-cuentas-2026-12-31.xlsx')
  assert.equal(localDateStamp(new Date(Number.NaN)), '0000-00-00')
})

// ── Parametros de cada pantalla ──────────────────────────────────

test('orderExportParams: mismos filtros y orden que la lista, sin limit ni offset', () => {
  const list = buildOrderQuery({ ...orderView, page: 2, pageSize: 50 }, true)
  const exported = orderExportParams(orderView, true)
  list.delete('limit')
  list.delete('offset')
  assert.equal(exported.toString(), list.toString())
  assert.equal(exported.has('limit') || exported.has('offset') || exported.has('page'), false)
  assert.equal(exported.get('assignment'), 'mine')
  assert.equal(exported.get('q'), 'ana perez')
  assert.equal(exported.get('sort'), 'amount')
  assert.equal(exported.get('dir'), 'asc')
})

test('orderExportParams: un cliente no manda asignacion ni origen (misma regla que la lista)', () => {
  const exported = orderExportParams(orderView, false)
  assert.equal(exported.has('assignment') || exported.has('source') || exported.has('payment_state'), false)
})

test('walletExportParams: filtros, orden y cuenta de la lista, sin limit ni offset', () => {
  const exported = walletExportParams(walletView, 'u-9')
  assert.deepEqual(Object.fromEntries(exported), {
    kind: 'asset',
    currency: 'USD',
    q: 'recarga',
    from: '2026-01-01',
    to: '2026-02-01',
    sort: 'created',
    dir: 'desc',
    user_id: 'u-9',
  })
  const own = walletExportParams(walletView)
  assert.equal(own.has('user_id'), false)
  const list = new URLSearchParams(walletQueryString({ ...walletView, page: 1, pageSize: 20 }, 'u-9'))
  list.delete('limit')
  list.delete('offset')
  assert.equal(exported.toString(), list.toString())
})

test('accountsExportParams: rol y busqueda de la lista sin limit', () => {
  assert.equal(accountsExportParams('all', '').toString(), '')
  assert.equal(accountsExportParams('agent', ' ana ').toString(), 'role=agent&q=ana')
  const list = new URLSearchParams(buildAccountsQuery('client', 'x'))
  assert.equal(list.get('limit'), '100')
  assert.equal(accountsExportParams('client', 'x').has('limit'), false)
})

test('otherAccountId: solo el admin mira otra cuenta; los demas, la propia', () => {
  assert.equal(otherAccountId('admin', 'u-2', 'u-1'), 'u-2')
  assert.equal(otherAccountId('admin', 'u-1', 'u-1'), null)
  assert.equal(otherAccountId('admin', null, 'u-1'), null)
  assert.equal(otherAccountId('agent', 'u-2', 'u-1'), null)
  assert.equal(otherAccountId('client', 'u-2', 'u-1'), null)
  assert.equal(otherAccountId(null, 'u-2', 'u-1'), null)
})

// ── Errores ──────────────────────────────────────────────────────

test('exportErrorKey: 422 EXPORT_TOO_LARGE, 429 espera y el resto generico', () => {
  assert.equal(exportErrorKey({ status: 422, code: 'EXPORT_TOO_LARGE' }), 'errors.EXPORT_TOO_LARGE')
  assert.equal(exportErrorKey({ status: 429, code: 'RATE_LIMITED' }), 'errors.EXPORT_RATE_LIMITED')
  assert.equal(exportErrorKey({ status: 403, code: 'FORBIDDEN' }), 'errors.EXPORT_FAILED')
  assert.equal(exportErrorKey({ status: 0, code: 'NETWORK_ERROR' }), 'errors.EXPORT_FAILED')
  assert.equal(exportErrorKey({ status: 500, code: 'INTERNAL_ERROR' }), 'errors.EXPORT_FAILED')
  assert.equal(exportErrorKey(new Error('boom')), 'errors.EXPORT_FAILED')
  assert.equal(exportErrorKey(null), 'errors.EXPORT_FAILED')
  assert.equal(exportErrorKey('texto'), 'errors.EXPORT_FAILED')
})

test('exportErrorTone: lo que el usuario puede arreglar es advertencia, lo demas error', () => {
  assert.equal(exportErrorTone('errors.EXPORT_TOO_LARGE'), 'warning')
  assert.equal(exportErrorTone('errors.EXPORT_RATE_LIMITED'), 'warning')
  assert.equal(exportErrorTone('errors.EXPORT_FAILED'), 'error')
})

// ── performExport ────────────────────────────────────────────────

const blob = new Blob(['xlsx'])
const request = (over: Partial<ExportRequest> = {}): ExportRequest => ({
  resource: 'orders',
  params: new URLSearchParams('status=completed'),
  locale: 'es',
  now: new Date(2026, 5, 7),
  ...over,
})

test('performExport: pide la URL con filtros y lang, y entrega el archivo con su nombre', async () => {
  const calls: { url: string[]; saved: { name: string; blob: Blob }[] } = { url: [], saved: [] }
  const deps: ExportDeps = {
    fetchBlob: async (url) => { calls.url.push(url); return blob },
    save: (b, name) => { calls.saved.push({ name, blob: b }); return true },
  }
  const outcome = await performExport(deps, request(), () => true)
  assert.deepEqual(outcome, { status: 'done' })
  assert.deepEqual(calls.url, ['/api/v1/orders/export?status=completed&lang=es'])
  assert.equal(calls.saved.length, 1)
  assert.equal(calls.saved[0].name, 'suportum-ordenes-2026-06-07.xlsx')
  assert.equal(calls.saved[0].blob, blob)
})

test('performExport: un fallo del cliente (que lanza) vuelve resultado controlado con la clave', async () => {
  let saved = 0
  const deps = (error: unknown): ExportDeps => ({
    fetchBlob: async () => { throw error },
    save: () => { saved += 1; return true },
  })
  assert.deepEqual(await performExport(deps({ status: 422, code: 'EXPORT_TOO_LARGE' }), request(), () => true), {
    status: 'failed',
    key: 'errors.EXPORT_TOO_LARGE',
  })
  assert.deepEqual(await performExport(deps({ status: 429, code: 'RATE_LIMITED' }), request(), () => true), {
    status: 'failed',
    key: 'errors.EXPORT_RATE_LIMITED',
  })
  assert.deepEqual(await performExport(deps({ status: 403, code: 'FORBIDDEN' }), request(), () => true), {
    status: 'failed',
    key: 'errors.EXPORT_FAILED',
  })
  assert.equal(saved, 0)
})

test('performExport: si no se pudo entregar el archivo es un fallo generico', async () => {
  const deps: ExportDeps = { fetchBlob: async () => blob, save: () => false }
  assert.deepEqual(await performExport(deps, request(), () => true), { status: 'failed', key: 'errors.EXPORT_FAILED' })
})

test('performExport: un resultado que llega cuando ya no vale no descarga ni avisa', async () => {
  let saved = 0
  const ok: ExportDeps = { fetchBlob: async () => blob, save: () => { saved += 1; return true } }
  assert.deepEqual(await performExport(ok, request(), () => false), { status: 'stale' })
  assert.equal(saved, 0)
  const failing: ExportDeps = { fetchBlob: async () => { throw { status: 500 } }, save: () => true }
  assert.deepEqual(await performExport(failing, request(), () => false), { status: 'stale' })
})

test('con el gate de requestSeq: un solo pedido en vuelo y el pedido viejo se descarta al invalidar', async () => {
  const gate = createFetchGate()
  let resolveFetch: (b: Blob) => void = () => {}
  let fetches = 0
  const saved: string[] = []
  const deps: ExportDeps = {
    fetchBlob: () => { fetches += 1; return new Promise<Blob>((r) => { resolveFetch = r }) },
    save: (_b, name) => { saved.push(name); return true },
  }
  const start = () => gate.run(async (isCurrent) => (await performExport(deps, request(), isCurrent)).status === 'done')

  const first = start()
  const second = start()
  assert.equal(first, second)
  assert.equal(fetches, 1)

  // Cambio de pantalla o cierre de sesion a mitad: el resultado llega pero no se descarga.
  gate.invalidate()
  resolveFetch(blob)
  assert.equal(await first, false)
  assert.deepEqual(saved, [])

  // Un pedido nuevo despues de invalidar si descarga.
  const third = start()
  assert.equal(fetches, 2)
  resolveFetch(blob)
  assert.equal(await third, true)
  assert.deepEqual(saved, ['suportum-ordenes-2026-06-07.xlsx'])
})

// ── downloadBlob ─────────────────────────────────────────────────

function fakeEnv() {
  const log: string[] = []
  const tasks: { task: () => void; ms: number }[] = []
  const link = {
    href: '',
    download: '',
    hidden: false,
    click: () => { log.push(`click:${link.download}:${link.href}`) },
    remove: () => { log.push('link-removed') },
  }
  const env: DownloadEnv = {
    createObjectURL: () => { log.push('create'); return 'blob:fake-1' },
    revokeObjectURL: (url) => { log.push(`revoke:${url}`) },
    createLink: () => link,
    schedule: (task, ms) => { tasks.push({ task, ms }); return 1 },
  }
  const host = { appendChild: () => { log.push('append') } }
  return { env, host, log, tasks, link }
}

test('saveBlobFile: cuelga el enlace en el host, lo pulsa, lo retira y revoca la URL despues', () => {
  const { env, host, log, tasks, link } = fakeEnv()
  assert.equal(saveBlobFile(blob, 'suportum-ordenes-2026-06-07.xlsx', host, env), true)
  assert.deepEqual(log, ['create', 'append', 'click:suportum-ordenes-2026-06-07.xlsx:blob:fake-1', 'link-removed'])
  assert.equal(link.hidden, true)
  // La URL se revoca al terminar, no antes.
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].ms, REVOKE_DELAY_MS)
  tasks[0].task()
  assert.equal(log.at(-1), 'revoke:blob:fake-1')
})

test('saveBlobFile: sin host no descarga (la pagina anfitriona no se toca)', () => {
  const { env, log } = fakeEnv()
  assert.equal(saveBlobFile(blob, 'a.xlsx', null, env), false)
  assert.deepEqual(log, [])
})

test('saveBlobFile: si algo lanza devuelve false y libera la URL', () => {
  const { env, log } = fakeEnv()
  const host = { appendChild: () => { throw new Error('bloqueado') } }
  assert.equal(saveBlobFile(blob, 'a.xlsx', host, env), false)
  assert.ok(log.includes('revoke:blob:fake-1'))
})

test('downloadHostOf: el shadow root del widget y, sin shadow, el elemento que contiene al boton; nunca document', () => {
  const shadow = { host: {}, appendChild: () => {} }
  const parent = { appendChild: () => {} }
  assert.equal(downloadHostOf({ getRootNode: () => shadow, parentElement: parent }), shadow)
  const documentLike = { appendChild: () => {} }
  assert.equal(downloadHostOf({ getRootNode: () => documentLike, parentElement: parent }), parent)
  assert.equal(downloadHostOf({ getRootNode: () => documentLike, parentElement: null }), null)
  assert.equal(downloadHostOf(null), null)
})

// ── Lectura de fuente: quien ve el boton ─────────────────────────

test('Ordenes: el boton de exportar y el atajo solo se renderizan en modo staff', () => {
  const file = src('organisms/OrderFilters.tsx')
  assert.match(file, /\{staff && \(\s*<ExportButton/)
  assert.match(file, /\{staff && \(\s*<button[^>]*\s+type="button"[\s\S]*?order-mine/)
  assert.match(file, /useExcelExport\('orders'\)/)
  assert.match(file, /orderExportParams\(/)
  // Se reutiliza la consulta de la lista: no se arma la cadena de filtros a mano.
  assert.equal(/new URLSearchParams|[?&]assignment=/.test(file), false)
})

test('Wallet movimientos: el boton solo existe para admin y agente, con la cuenta vista', () => {
  const file = src('organisms/WalletFilters.tsx')
  assert.match(file, /const canExport = role === 'admin' \|\| role === 'agent'/)
  assert.match(file, /\{canExport && \(\s*<ExportButton/)
  assert.match(file, /walletExportParams\(/)
  assert.match(file, /otherAccountId\(role, accountId, ownId\)/)
  assert.match(file, /useExcelExport\('wallet'\)/)
})

test('Wallet cuentas: el boton solo existe para admin y solo donde se pide', () => {
  const file = src('organisms/WalletAccounts.tsx')
  assert.match(file, /const canExport = exportable && viewerRole === 'admin'/)
  assert.match(file, /\{canExport && \(\s*<ExportButton/)
  assert.match(file, /accountsExportParams\(role, search\)/)
  assert.match(file, /useExcelExport\('accounts'\)/)
  // La lista de cuentas de WalletApp lo lleva; el selector de destino de un envio (WalletSend) no.
  assert.match(src('templates/WalletApp.tsx'), /<WalletAccounts exportable /)
  assert.equal(/exportable/.test(src('organisms/WalletSend.tsx')), false)
})

test('useWalletSync usa el mismo criterio de cuenta que la exportacion', () => {
  assert.match(src('hooks/useWallet.ts'), /otherAccountId\(role, accountId, userId\)/)
})

test('el hook usa el gate de requestSeq, descarta al desmontar o cambiar de sesion y no lanza', () => {
  const hook = src('hooks/useExcelExport.ts')
  assert.match(hook, /createFetchGate/)
  assert.match(hook, /gate\.invalidate\(\)/)
  assert.match(hook, /\[gate, clearTimer, userId\]/)
  assert.match(hook, /if \(!isCurrent\(\)\) return false/)
  assert.equal(/\bthrow\b/.test(hook), false)
  assert.equal(/\bthrow\b/.test(src('lib/excelExport.ts')), false)
  assert.equal(/\bthrow\b/.test(src('lib/downloadBlob.ts').replace(/^\s*\/\/.*$/gm, '')), false)
})

test('la descarga no toca la pagina anfitriona: nada en document.head ni document.body', () => {
  for (const file of ['lib/downloadBlob.ts', 'hooks/useExcelExport.ts', 'molecules/ExportButton.tsx']) {
    const code = src(file).replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')
    assert.equal(/document\.(head|body)/.test(code), false, file)
    assert.equal(/style=\{\{/.test(code), false, file)
  }
})

test('el cliente de API ofrece getBlob con los mismos headers y manejo de errores que get', () => {
  const api = src('lib/api.ts')
  assert.match(api, /getBlob:\s+\(path: string\)\s+=> request<Blob>\(path, \{\}, 'blob'\)/)
  assert.match(api, /if \(kind === 'blob'\) return \(await response\.blob\(\)\) as T/)
})

test('ExportButton: icono de Lucide, title y aria-label, deshabilitado sin resultados y spinner al exportar', () => {
  const file = src('molecules/ExportButton.tsx')
  assert.match(file, /from 'lucide-react'/)
  assert.match(file, /title=\{label\}/)
  assert.match(file, /aria-label=\{label\}/)
  assert.match(file, /disabled=\{disabled\}/)
  assert.match(file, /<Spinner size="sm"/)
  assert.match(file, /if \(!busy\) onExport\(e\.currentTarget\)/)
})

// ── Atajo "Asignadas a mi" ───────────────────────────────────────

test('toggleMineAssignment alterna entre mine y all', () => {
  assert.equal(toggleMineAssignment('all'), 'mine')
  assert.equal(toggleMineAssignment('mine'), 'all')
  assert.equal(toggleMineAssignment('unassigned'), 'mine')
})

test('el atajo usa setAssignment del store (sin estado propio), alterna y se sincroniza con el panel', () => {
  const file = src('organisms/OrderFilters.tsx')
  assert.match(file, /onClick=\{\(\) => setAssignment\(toggleMineAssignment\(assignment\)\)\}/)
  assert.match(file, /aria-pressed=\{mine\}/)
  assert.match(file, /const mine = assignment === 'mine'/)
  // El mismo valor del store alimenta el control segmentado del panel.
  assert.match(file, /value=\{assignment\}\s+onChange=\{setAssignment\}/)
})

test('el atajo alterna mine y all en el store real y suma al contador de filtros aplicados', () => {
  const store = useOrderViewStore
  store.getState().reset()
  assert.equal(store.getState().assignment, 'all')
  const count = () => {
    const s = store.getState()
    return appliedOrderFilterCount({ statuses: s.statuses, types: s.types, priority: s.priority, assignment: s.assignment, source: s.source, paymentStates: s.paymentStates }, true)
  }
  const before = count()
  store.getState().setAssignment(toggleMineAssignment(store.getState().assignment))
  assert.equal(store.getState().assignment, 'mine')
  assert.equal(count(), before + 1)
  store.getState().setAssignment(toggleMineAssignment(store.getState().assignment))
  assert.equal(store.getState().assignment, 'all')
  assert.equal(count(), before)
  store.getState().reset()
})

test('orderQueryString con assignment=mine lo envia y no agrega ni quita estados', () => {
  const base: OrderQueryView = { ...orderView, assignment: 'all', page: 1, pageSize: 20 }
  for (const statuses of [[], ['completed'], ['cancelled'], ['pending', 'active', 'taken'], [...ALL_ORDER_STATUSES]] as const) {
    const withAll = new URLSearchParams(orderQueryString({ ...base, statuses: [...statuses] }, true))
    const withMine = new URLSearchParams(orderQueryString({ ...base, statuses: [...statuses], assignment: 'mine' }, true))
    assert.equal(withMine.get('assignment'), 'mine')
    assert.equal(withMine.get('status'), withAll.get('status'))
    withMine.delete('assignment')
    assert.equal(withMine.toString(), withAll.toString())
  }
})

// ── i18n ─────────────────────────────────────────────────────────

test('claves i18n nuevas: completas en es y en, y sin em dash', () => {
  const read = (locale: typeof en | typeof es) => ({
    excel: (locale as unknown as { excel: Record<string, string> }).excel,
    errors: locale.errors as Record<string, string>,
    assignment: locale.orders.assignment as Record<string, string>,
  })
  const a = read(en)
  const b = read(es)
  assert.deepEqual(Object.keys(a.excel), Object.keys(b.excel))
  assert.deepEqual(Object.keys(a.excel).sort(), ['export', 'exporting'])
  assert.deepEqual(Object.keys(a.assignment), Object.keys(b.assignment))
  for (const key of ['EXPORT_TOO_LARGE', 'EXPORT_RATE_LIMITED', 'EXPORT_FAILED']) {
    for (const group of [a.errors, b.errors]) {
      assert.equal(typeof group[key], 'string', key)
      assert.ok(group[key].length > 0, key)
    }
  }
  const all = [...Object.values(a.excel), ...Object.values(b.excel), ...['EXPORT_TOO_LARGE', 'EXPORT_RATE_LIMITED', 'EXPORT_FAILED'].flatMap((k) => [a.errors[k], b.errors[k]]), ...Object.values(a.assignment), ...Object.values(b.assignment)]
  for (const text of all) assert.equal(text.includes(EM_DASH), false, text)
  assert.equal(b.excel.export, 'Exportar a Excel')
  assert.equal(a.excel.export, 'Export to Excel')
  assert.equal(b.errors.EXPORT_TOO_LARGE, 'Hay demasiados resultados para exportar (máximo 10 000). Afina los filtros.')
  assert.equal(b.assignment.mine, 'Asignadas a mí')
  assert.equal(a.assignment.mine, 'Assigned to me')
  assert.equal(b.assignment.all, 'Todas')
  assert.equal(b.assignment.unassigned, 'Sin asignar')
})

test('los archivos nuevos no llevan em dash', () => {
  for (const file of ['lib/excelExport.ts', 'lib/downloadBlob.ts', 'hooks/useExcelExport.ts', 'molecules/ExportButton.tsx', 'organisms/OrderFilters.tsx', 'organisms/WalletFilters.tsx', 'organisms/WalletAccounts.tsx']) {
    assert.equal(src(file).includes(EM_DASH), false, file)
  }
})
