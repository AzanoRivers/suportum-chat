// Pruebas de las claves de servidor del panel Integraciones: lectura defensiva de la API, validacion de etiqueta e IPs,
// store en memoria (solo metadatos, sin la clave en claro) y fragmentos de texto sin claves reales.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  activeKeyCount,
  canCreateKey,
  formatKeyPrefix,
  isValidIp,
  isValidIpv4,
  isValidIpv6,
  parseIpList,
  parseServerKey,
  parseServerKeys,
  sortServerKeys,
  upsertServerKey,
  validateKeyForm,
  validateLabel,
  type ServerKey,
} from '../src/lib/serverKeys.ts'
import { buildCurlExample, buildInstallSnippet, trimBaseUrl } from '../src/lib/integrationSnippets.ts'
import { useServerKeyStore } from '../src/store/serverKeyStore.ts'

const raw = (over: Record<string, unknown> = {}) => ({
  id: 'k1',
  label: 'Tienda web',
  key_prefix: 'sk_live_ab12',
  allowed_ips: null,
  created_at: '2026-12-01T10:00:00Z',
  last_used_at: null,
  revoked_at: null,
  ...over,
})

const key = (id: string, over: Partial<ServerKey> = {}): ServerKey => ({
  id,
  label: `Clave ${id}`,
  keyPrefix: 'sk_live_xxxx',
  allowedIps: [],
  createdAt: '2026-12-01T10:00:00Z',
  lastUsedAt: null,
  revokedAt: null,
  ...over,
})

beforeEach(() => useServerKeyStore.getState().reset())

test('parseServerKey: forma valida y campos opcionales', () => {
  assert.deepEqual(parseServerKey(raw()), key('k1', { label: 'Tienda web', keyPrefix: 'sk_live_ab12' }))
  const full = parseServerKey(raw({ allowed_ips: ['1.2.3.4'], last_used_at: '2026-12-02T00:00:00Z', revoked_at: '2026-12-02T01:00:00Z' }))
  assert.deepEqual(full?.allowedIps, ['1.2.3.4'])
  assert.equal(full?.lastUsedAt, '2026-12-02T00:00:00Z')
  assert.equal(full?.revokedAt, '2026-12-02T01:00:00Z')
})

test('parseServerKey: allowed_ips acepta el JSON en texto y descarta lo invalido', () => {
  assert.deepEqual(parseServerKey(raw({ allowed_ips: '["1.2.3.4","::1"]' }))?.allowedIps, ['1.2.3.4', '::1'])
  assert.deepEqual(parseServerKey(raw({ allowed_ips: 'no es json' }))?.allowedIps, [])
  assert.deepEqual(parseServerKey(raw({ allowed_ips: [1, null, '', '5.6.7.8'] }))?.allowedIps, ['5.6.7.8'])
  assert.deepEqual(parseServerKey(raw({ allowed_ips: 7 }))?.allowedIps, [])
})

test('parseServerKey: sin id, etiqueta o prefijo se descarta, y nunca conserva una clave en claro', () => {
  assert.equal(parseServerKey(null), null)
  assert.equal(parseServerKey('x'), null)
  assert.equal(parseServerKey([]), null)
  assert.equal(parseServerKey(raw({ id: '' })), null)
  assert.equal(parseServerKey(raw({ label: 5 })), null)
  assert.equal(parseServerKey(raw({ key_prefix: undefined })), null)
  const parsed = parseServerKey(raw({ key: 'sk_live_SECRETO_COMPLETO' }))
  assert.ok(parsed)
  assert.equal(JSON.stringify(parsed).includes('SECRETO'), false)
})

test('parseServerKeys: lista valida, ignora lo irreconocible y no lanza', () => {
  assert.deepEqual(parseServerKeys({ keys: [raw(), null, { id: 'x' }, raw({ id: 'k2' })] }).map((k) => k.id), ['k1', 'k2'])
  assert.deepEqual(parseServerKeys(null), [])
  assert.deepEqual(parseServerKeys({}), [])
  assert.deepEqual(parseServerKeys({ keys: 'x' }), [])
})

test('limite de 5: cuenta solo las activas', () => {
  const four = ['a', 'b', 'c', 'd'].map((id) => key(id))
  assert.equal(canCreateKey(four), true)
  assert.equal(canCreateKey([...four, key('e')]), false)
  const withRevoked = [...four, key('e', { revokedAt: '2026-12-02T00:00:00Z' }), key('f', { revokedAt: '2026-12-02T00:00:00Z' })]
  assert.equal(activeKeyCount(withRevoked), 4)
  assert.equal(canCreateKey(withRevoked), true)
})

test('sortServerKeys: activas primero, mas recientes arriba, sin mutar', () => {
  const list = [
    key('old', { createdAt: '2026-11-01T00:00:00Z' }),
    key('rev', { createdAt: '2026-12-05T00:00:00Z', revokedAt: '2026-12-06T00:00:00Z' }),
    key('new', { createdAt: '2026-12-01T00:00:00Z' }),
  ]
  assert.deepEqual(sortServerKeys(list).map((k) => k.id), ['new', 'old', 'rev'])
  assert.deepEqual(list.map((k) => k.id), ['old', 'rev', 'new'])
})

test('upsertServerKey: reemplaza por id o agrega al principio', () => {
  const list = [key('a'), key('b')]
  assert.deepEqual(upsertServerKey(list, key('c')).map((k) => k.id), ['c', 'a', 'b'])
  assert.equal(upsertServerKey(list, key('b', { label: 'Nueva' }))[1].label, 'Nueva')
  assert.equal(list.length, 2)
})

test('formatKeyPrefix agrega puntos suspensivos', () => {
  assert.equal(formatKeyPrefix('sk_live_ab12'), 'sk_live_ab12...')
  assert.equal(formatKeyPrefix('  '), '')
})

test('validateLabel: obligatoria y de hasta 60 caracteres', () => {
  assert.deepEqual(validateLabel('  Tienda  '), { ok: true, label: 'Tienda' })
  assert.deepEqual(validateLabel('   '), { ok: false, code: 'LABEL_REQUIRED' })
  assert.deepEqual(validateLabel('a'.repeat(60)), { ok: true, label: 'a'.repeat(60) })
  assert.deepEqual(validateLabel('a'.repeat(61)), { ok: false, code: 'LABEL_TOO_LONG' })
})

test('IPv4: formato estricto', () => {
  assert.equal(isValidIpv4('203.0.113.10'), true)
  assert.equal(isValidIpv4('0.0.0.0'), true)
  assert.equal(isValidIpv4('256.1.1.1'), false)
  assert.equal(isValidIpv4('1.2.3'), false)
  assert.equal(isValidIpv4('1.2.3.4.5'), false)
  assert.equal(isValidIpv4('01.2.3.4'), false)
  assert.equal(isValidIpv4('a.b.c.d'), false)
  assert.equal(isValidIpv4(''), false)
})

test('IPv6: formas comunes validas e invalidas', () => {
  for (const ok of ['::1', '::', '2001:db8::1', 'fe80::1', '1:2:3:4:5:6:7:8', '1::', '::ffff:1.2.3.4', '2001:0db8:0000:0000:0000:0000:0000:0001']) {
    assert.equal(isValidIpv6(ok), true, ok)
  }
  for (const bad of ['', ':::', '1:2', '1:2:3:4:5:6:7:8:9', '12345::1', 'g::1', '1::2::3', '::1.2.3', '1.2.3.4', '2001:db8:::1']) {
    assert.equal(isValidIpv6(bad), false, bad)
  }
  assert.equal(isValidIp('2001:db8::1'), true)
  assert.equal(isValidIp('1.2.3.4'), true)
  assert.equal(isValidIp('1.2.3.4/24'), false)
})

test('parseIpList: separadores, repetidos, vacio y errores', () => {
  assert.deepEqual(parseIpList(''), { ok: true, ips: [] })
  assert.deepEqual(parseIpList('  , ; '), { ok: true, ips: [] })
  assert.deepEqual(parseIpList('1.2.3.4, 5.6.7.8\n1.2.3.4 ::1'), { ok: true, ips: ['1.2.3.4', '5.6.7.8', '::1'] })
  assert.deepEqual(parseIpList('1.2.3.4, nope'), { ok: false, code: 'IP_INVALID' })
  assert.deepEqual(parseIpList('10.0.0.0/8'), { ok: false, code: 'IP_INVALID' })
  const many = Array.from({ length: 21 }, (_, i) => `10.0.0.${i}`).join(',')
  assert.deepEqual(parseIpList(many), { ok: false, code: 'IP_TOO_MANY' })
  const twenty = Array.from({ length: 20 }, (_, i) => `10.0.0.${i}`).join(',')
  assert.equal(parseIpList(twenty).ok, true)
})

test('validateKeyForm: el primer error gana', () => {
  assert.deepEqual(validateKeyForm('Tienda', '1.2.3.4'), { ok: true, label: 'Tienda', allowedIps: ['1.2.3.4'] })
  assert.deepEqual(validateKeyForm('Tienda', ''), { ok: true, label: 'Tienda', allowedIps: [] })
  assert.deepEqual(validateKeyForm('', 'x'), { ok: false, code: 'LABEL_REQUIRED' })
  assert.deepEqual(validateKeyForm('Tienda', 'x'), { ok: false, code: 'IP_INVALID' })
})

test('store: solo metadatos, upsert, revocar una vez y reset', () => {
  const store = () => useServerKeyStore.getState()
  assert.equal(store().hasLoaded, false)
  store().setKeys([key('a'), key('b')])
  assert.equal(store().hasLoaded, true)
  store().upsertKey(key('c'))
  assert.deepEqual(store().keys.map((k) => k.id), ['c', 'a', 'b'])
  store().markRevoked('a', '2026-12-02T10:00:00Z')
  assert.equal(store().keys.find((k) => k.id === 'a')?.revokedAt, '2026-12-02T10:00:00Z')
  // Una segunda revocacion no pisa la fecha original.
  store().markRevoked('a', '2026-12-09T10:00:00Z')
  assert.equal(store().keys.find((k) => k.id === 'a')?.revokedAt, '2026-12-02T10:00:00Z')
  store().markRevoked('zzz', 'x')
  assert.equal(store().keys.length, 3)
  assert.deepEqual(Object.keys(store().keys[0]).sort(), ['allowedIps', 'createdAt', 'id', 'keyPrefix', 'label', 'lastUsedAt', 'revokedAt'])
  store().reset()
  assert.deepEqual([store().keys.length, store().hasLoaded, store().failed, store().isLoading], [0, false, false, false])
})

test('store: fallo de carga conserva los datos previos', () => {
  const store = () => useServerKeyStore.getState()
  store().setKeys([key('a')])
  store().setFailed()
  assert.equal(store().failed, true)
  assert.equal(store().keys.length, 1)
  assert.equal(store().hasLoaded, true)
})

test('fragmentos: instalacion sin caracteres que rompan el atributo', () => {
  assert.equal(
    buildInstallSnippet('sproj_abc', 'https://chat.example.com'),
    '<SupportumChat apiKey="sproj_abc" apiUrl="https://chat.example.com" />',
  )
  assert.equal(buildInstallSnippet('a"b<c>', 'x\ny'), '<SupportumChat apiKey="abc" apiUrl="xy" />')
  assert.equal(trimBaseUrl(' https://h.com/// '), 'https://h.com')
})

test('fragmentos: el ejemplo de curl usa la variable de entorno y nunca una clave real', () => {
  const text = buildCurlExample('https://chat.example.com/')
  assert.ok(text.includes('https://chat.example.com/api/v1/integrations/orders'))
  assert.ok(text.includes('$SUPORTUM_SECRET_KEY'))
  assert.equal(/sk_(live|test)_/.test(text), false)
  assert.ok(text.includes('"status": "paid"'))
  assert.equal(text.includes(String.fromCharCode(8212)), false)
  assert.ok(buildCurlExample('').includes('https://your-suportum-host'))
})
