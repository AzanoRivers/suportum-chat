// Nombres personalizados de los roles (f34): nombre y plural, marcadores de rol en frases, lectura de la API, validacion del
// formulario, store (carga y reinicio), recarga con `roles:updated`, paridad de i18n y que ningun archivo de src use las claves
// de rol sin pasar por el helper central.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, test } from 'node:test'
import {
  NO_ROLE_NAMES,
  ROLE_IDS,
  ROLE_NAMES_EVENT,
  ROLE_NAME_MAX,
  buildRoleNamesPatch,
  canSaveRoleNames,
  draftFromNames,
  fillRoleTokens,
  hasCustomNames,
  hasIssues,
  hasRoleChanges,
  hasRoleTokens,
  isRoleId,
  nameKey,
  nameLength,
  parseRoleNames,
  pluralize,
  previewName,
  roleName,
  validateRoleNames,
  type RoleDraft,
  type RoleNames,
} from '../src/lib/roleNames.ts'
import { attachRoleNamesListeners } from '../src/lib/roleNamesSync.ts'
import { roleNamesGate, useRoleNamesStore } from '../src/store/roleNamesStore.ts'
import { fillTemplate } from '../src/lib/template.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const lookup = (dict: unknown) => (key: string): string => {
  const value = key.split('.').reduce<unknown>(
    (acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), dict)
  return typeof value === 'string' ? value : `MISSING:${key}`
}
const tEs = lookup(es)
const tEn = lookup(en)

const names = (patch: Partial<RoleNames> = {}): RoleNames => ({ ...NO_ROLE_NAMES, ...patch })
const draft = (patch: Partial<RoleDraft> = {}): RoleDraft => ({ client: '', agent: '', admin: '', ...patch })

// ── Plural ───────────────────────────────────────────────────────────

test('pluralize: vocal agrega s, consonante agrega es, terminada en s no cambia', () => {
  assert.equal(pluralize('Socio'), 'Socios')
  assert.equal(pluralize('Cliente'), 'Clientes')
  assert.equal(pluralize('Mentor'), 'Mentores')
  assert.equal(pluralize('Admin'), 'Admines')
  assert.equal(pluralize('Staff'), 'Staffes')
  assert.equal(pluralize('Lunes'), 'Lunes')
  assert.equal(pluralize('Boss'), 'Boss')
  assert.equal(pluralize('BOSS'), 'BOSS')
})

test('pluralize: igual para es y en, con acentos y la y como vocal', () => {
  assert.equal(pluralize('Guía'), 'Guías')
  assert.equal(pluralize('Café'), 'Cafés')
  assert.equal(pluralize('Guy'), 'Guys')
  assert.equal(pluralize('Customer'), 'Customeres')
})

test('pluralize: bordes (vacio, espacios, numeros y signos, mayusculas)', () => {
  assert.equal(pluralize(''), '')
  assert.equal(pluralize('   '), '')
  assert.equal(pluralize('  Socio  '), 'Socios')
  assert.equal(pluralize('Nivel 2'), 'Nivel 2')
  assert.equal(pluralize('VIP!'), 'VIP!')
  assert.equal(pluralize('VIP'), 'VIPES')
  assert.equal(pluralize('B'), 'Bes')
  assert.equal(pluralize('A'), 'As')
})

// ── Nombre de un rol ─────────────────────────────────────────────────

test('roleName sin personalizar: texto por defecto singular y plural, es y en', () => {
  assert.equal(roleName('client', NO_ROLE_NAMES, tEs), 'Cliente')
  assert.equal(roleName('agent', NO_ROLE_NAMES, tEs), 'Agente')
  assert.equal(roleName('admin', NO_ROLE_NAMES, tEs), 'Admin')
  assert.equal(roleName('client', NO_ROLE_NAMES, tEs, { plural: true }), 'Clientes')
  assert.equal(roleName('agent', NO_ROLE_NAMES, tEn, { plural: true }), 'Agents')
  assert.equal(roleName('admin', NO_ROLE_NAMES, tEn), 'Admin')
  assert.equal(roleName('admin', NO_ROLE_NAMES, tEn, { plural: true }), 'Admins')
})

test('roleName con nombre personalizado: ese texto y su plural armado, igual en es y en', () => {
  const custom = names({ client: 'Socio', admin: 'Dueño' })
  for (const t of [tEs, tEn]) {
    assert.equal(roleName('client', custom, t), 'Socio')
    assert.equal(roleName('client', custom, t, { plural: true }), 'Socios')
    assert.equal(roleName('admin', custom, t), 'Dueño')
    // los demas roles siguen con su nombre por defecto
    assert.equal(roleName('agent', custom, t), t('users.roles.agent'))
  }
})

test('roleName: un nombre vacio cuenta como sin personalizar', () => {
  assert.equal(roleName('client', names({ client: '' }), tEs), 'Cliente')
})

test('isRoleId solo acepta los tres roles internos', () => {
  for (const id of ROLE_IDS) assert.equal(isRoleId(id), true)
  for (const bad of ['owner', '', null, undefined, 3, 'Client']) assert.equal(isRoleId(bad), false)
})

// ── Marcadores en frases ─────────────────────────────────────────────

test('fillRoleTokens sin personalizar usa el nombre por defecto (minuscula dentro de la frase, mayuscula al inicio)', () => {
  assert.equal(fillRoleTokens('Busca {role.client} o {role.agent}', NO_ROLE_NAMES, tEs), 'Busca cliente o agente')
  assert.equal(fillRoleTokens('{Role.admins} entran', NO_ROLE_NAMES, tEs), 'Admins entran')
  assert.equal(fillRoleTokens('{role.clients} y {role.agents}', NO_ROLE_NAMES, tEn), 'clients y agents')
})

test('fillRoleTokens con nombre personalizado lo usa tal cual (mayuscula inicial solo en {Role...}) y arma el plural', () => {
  const custom = names({ client: 'Socio VIP', agent: 'mentor' })
  assert.equal(fillRoleTokens('Hola {role.client}', custom, tEs), 'Hola Socio VIP')
  assert.equal(fillRoleTokens('{Role.agent} asignado', custom, tEs), 'Mentor asignado')
  assert.equal(fillRoleTokens('{role.agents} y {role.clients}', custom, tEs), 'mentores y Socio VIPes')
})

test('fillRoleTokens no choca con los marcadores de datos ni se vuelve a sustituir', () => {
  assert.equal(fillRoleTokens('{client} paga a {agent}', NO_ROLE_NAMES, tEs), '{client} paga a {agent}')
  assert.equal(fillTemplate(fillRoleTokens('{role.client}: {client}', NO_ROLE_NAMES, tEs), { client: 'Ana' }), 'cliente: Ana')
  // un nombre que contiene un marcador no se vuelve a sustituir
  assert.equal(fillRoleTokens('{role.client}', names({ client: '{role.agent}' }), tEs), '{role.agent}')
  // los reemplazos con $ se insertan tal cual
  assert.equal(fillRoleTokens('{role.client}', names({ client: '$&$$' }), tEs), '$&$$')
})

test('hasRoleTokens y texto sin marcadores', () => {
  assert.equal(hasRoleTokens('Hola {role.client}'), true)
  assert.equal(hasRoleTokens('Hola {Role.admins}'), true)
  assert.equal(hasRoleTokens('Hola {client}'), false)
  assert.equal(fillRoleTokens('Sin marcadores', names({ client: 'X' }), tEs), 'Sin marcadores')
})

// ── Lectura de la API ────────────────────────────────────────────────

test('parseRoleNames lee el objeto del contrato y trata vacios y no-texto como sin personalizar', () => {
  assert.deepEqual(parseRoleNames({ role_names: { client: 'Socio', agent: null, admin: '  Jefe ' } }), { client: 'Socio', agent: null, admin: 'Jefe' })
  assert.deepEqual(parseRoleNames({ role_names: { client: '', agent: 3, admin: undefined } }), NO_ROLE_NAMES)
  assert.deepEqual(parseRoleNames({ role_names: {} }), NO_ROLE_NAMES)
})

test('parseRoleNames rechaza respuestas sin role_names', () => {
  for (const bad of [null, undefined, 'x', 3, [], {}, { role_names: null }, { role_names: [] }, { role_names: 'x' }]) {
    assert.equal(parseRoleNames(bad), null)
  }
})

// ── Validacion del formulario (igual que el backend) ────────────────

test('validateRoleNames: vacio y nombres normales son validos', () => {
  assert.equal(hasIssues(validateRoleNames(draft())), false)
  assert.equal(hasIssues(validateRoleNames(draft({ client: 'Socio', agent: 'Mentor', admin: 'Dueño' }))), false)
})

test('validateRoleNames: largo (24 vale, 25 no), recortando espacios y contando emojis como un caracter', () => {
  assert.equal(validateRoleNames(draft({ client: 'a'.repeat(ROLE_NAME_MAX) })).client, null)
  assert.equal(validateRoleNames(draft({ client: 'a'.repeat(ROLE_NAME_MAX + 1) })).client, 'tooLong')
  assert.equal(validateRoleNames(draft({ client: `  ${'a'.repeat(ROLE_NAME_MAX)}  ` })).client, null)
  assert.equal(validateRoleNames(draft({ client: '😀'.repeat(ROLE_NAME_MAX) })).client, null)
  assert.equal(validateRoleNames(draft({ client: '😀'.repeat(ROLE_NAME_MAX + 1) })).client, 'tooLong')
  assert.equal(nameLength('😀ab'), 3)
})

test('validateRoleNames: rechaza < > y caracteres de control (saltos de linea incluidos)', () => {
  assert.equal(validateRoleNames(draft({ agent: 'a<b' })).agent, 'invalidChars')
  assert.equal(validateRoleNames(draft({ agent: 'a>b' })).agent, 'invalidChars')
  assert.equal(validateRoleNames(draft({ agent: `a${String.fromCharCode(10)}b` })).agent, 'invalidChars')
  assert.equal(validateRoleNames(draft({ agent: `a${String.fromCharCode(0)}b` })).agent, 'invalidChars')
  assert.equal(validateRoleNames(draft({ agent: `a${String.fromCharCode(0x7f)}b` })).agent, 'invalidChars')
  assert.equal(validateRoleNames(draft({ agent: `a${String.fromCharCode(0x2028)}b` })).agent, 'invalidChars')
})

test('validateRoleNames: repetidos sin importar mayusculas ni acentos, marcados en todos los que chocan', () => {
  const issues = validateRoleNames(draft({ client: 'Agénte', agent: 'AGENTE', admin: 'Jefe' }))
  assert.equal(issues.client, 'duplicate')
  assert.equal(issues.agent, 'duplicate')
  assert.equal(issues.admin, null)
  const all = validateRoleNames(draft({ client: 'x', agent: 'X ', admin: ' x' }))
  assert.deepEqual(Object.values(all), ['duplicate', 'duplicate', 'duplicate'])
  // los vacios no cuentan como repetidos
  assert.equal(hasIssues(validateRoleNames(draft({ client: '', agent: '', admin: '' }))), false)
})

test('validateRoleNames: el problema de largo o caracteres tiene prioridad sobre el de repetido', () => {
  const long = 'a'.repeat(ROLE_NAME_MAX + 1)
  const issues = validateRoleNames(draft({ client: long, agent: long }))
  assert.equal(issues.client, 'tooLong')
  assert.equal(issues.agent, 'tooLong')
})

test('nameKey ignora mayusculas, acentos y espacios de los extremos', () => {
  assert.equal(nameKey('  Dueño '), nameKey('DUENO'))
  assert.equal(nameKey('Áé'), 'ae')
})

// ── Cambios, Guardar y cuerpo del PUT ───────────────────────────────

test('buildRoleNamesPatch: solo los cambiados, vacio = null y sin cambios = nada', () => {
  const saved = names({ client: 'Socio', agent: null, admin: 'Jefe' })
  assert.deepEqual(buildRoleNamesPatch(saved, draftFromNames(saved)), {})
  assert.deepEqual(buildRoleNamesPatch(saved, draft({ client: 'Socio', agent: 'Mentor', admin: 'Jefe' })), { agent: 'Mentor' })
  assert.deepEqual(buildRoleNamesPatch(saved, draft({ client: '', agent: '', admin: 'Jefe' })), { client: null })
  assert.deepEqual(buildRoleNamesPatch(saved, draft({ client: '  Socio  ', admin: 'Jefe  ' })), {})
})

test('canSaveRoleNames: exige cambios y ningun problema', () => {
  const saved = names({ client: 'Socio' })
  assert.equal(hasRoleChanges(saved, draftFromNames(saved)), false)
  assert.equal(canSaveRoleNames(saved, draftFromNames(saved)), false)
  assert.equal(canSaveRoleNames(saved, draft({ client: 'Socio', agent: 'Mentor' })), true)
  assert.equal(canSaveRoleNames(saved, draft({ client: 'Socio', agent: 'a<b' })), false)
  assert.equal(canSaveRoleNames(saved, draft({ client: 'Socio', agent: 'socio' })), false)
  assert.equal(canSaveRoleNames(NO_ROLE_NAMES, draft({ client: '  ' })), false)
})

test('hasCustomNames habilita Restablecer solo con algo guardado', () => {
  assert.equal(hasCustomNames(NO_ROLE_NAMES), false)
  assert.equal(hasCustomNames(names({ admin: 'Jefe' })), true)
})

test('previewName muestra lo escrito si es valido y el nombre por defecto si esta vacio o con problemas', () => {
  const d = draft({ client: 'Socio', agent: 'a<b', admin: '' })
  const issues = validateRoleNames(d)
  assert.equal(previewName('client', d, issues, tEs), 'Socio')
  assert.equal(previewName('agent', d, issues, tEs), 'Agente')
  assert.equal(previewName('admin', d, issues, tEs), 'Admin')
})

// ── Store: carga y reinicio ──────────────────────────────────────────

beforeEach(() => useRoleNamesStore.getState().reset())

test('el store empieza con los nombres por defecto y sin cargar', () => {
  const s = useRoleNamesStore.getState()
  assert.deepEqual(s.names, NO_ROLE_NAMES)
  assert.equal(s.loaded, false)
  assert.equal(s.failed, false)
})

test('setNames carga los nombres y marca cargado; el mismo contenido no cambia el estado', () => {
  const { setNames } = useRoleNamesStore.getState()
  setNames(names({ client: 'Socio' }))
  const first = useRoleNamesStore.getState()
  assert.equal(first.loaded, true)
  assert.equal(first.names.client, 'Socio')
  setNames(names({ client: 'Socio' }))
  assert.equal(useRoleNamesStore.getState(), first)
  setNames(names({ client: 'Socio', agent: 'Mentor' }))
  assert.equal(useRoleNamesStore.getState().names.agent, 'Mentor')
})

test('un fallo de carga se marca y los nombres siguen siendo los de por defecto; una carga posterior lo limpia', () => {
  useRoleNamesStore.getState().setFailed()
  assert.equal(useRoleNamesStore.getState().failed, true)
  assert.deepEqual(useRoleNamesStore.getState().names, NO_ROLE_NAMES)
  useRoleNamesStore.getState().setNames(NO_ROLE_NAMES)
  assert.equal(useRoleNamesStore.getState().failed, false)
  assert.equal(useRoleNamesStore.getState().loaded, true)
})

test('reset (cierre de sesion) descarta los nombres y descarta la carga en vuelo', async () => {
  useRoleNamesStore.getState().setNames(names({ admin: 'Jefe' }))
  let current = true
  const pending = roleNamesGate.run((isCurrent) => new Promise<boolean>((done) => {
    setTimeout(() => { current = isCurrent(); done(current) }, 0)
  }))
  useRoleNamesStore.getState().reset()
  assert.deepEqual(useRoleNamesStore.getState().names, NO_ROLE_NAMES)
  assert.equal(useRoleNamesStore.getState().loaded, false)
  await pending
  assert.equal(current, false)
})

// ── Recarga con roles:updated ────────────────────────────────────────

class FakeSocket {
  private handlers = new Map<string, Set<() => void>>()
  on(event: string, listener: () => void) {
    this.handlers.set(event, (this.handlers.get(event) ?? new Set()).add(listener))
    return this
  }
  off(event: string, listener: () => void) {
    this.handlers.get(event)?.delete(listener)
    return this
  }
  emit(event: string) {
    for (const fn of [...(this.handlers.get(event) ?? [])]) fn()
  }
  count(event: string) {
    return this.handlers.get(event)?.size ?? 0
  }
}

test('el evento es roles:updated', () => {
  assert.equal(ROLE_NAMES_EVENT, 'roles:updated')
})

test('roles:updated recarga forzando; connect recarga sin forzar; al retirar no queda ningun oyente', () => {
  const socket = new FakeSocket()
  const calls: boolean[] = []
  const detach = attachRoleNamesListeners(socket, (force) => calls.push(force))
  assert.equal(socket.count('roles:updated'), 1)
  assert.equal(socket.count('connect'), 1)
  socket.emit('roles:updated')
  socket.emit('connect')
  socket.emit('otro')
  assert.deepEqual(calls, [true, false])
  detach()
  assert.equal(socket.count('roles:updated'), 0)
  assert.equal(socket.count('connect'), 0)
  socket.emit('roles:updated')
  assert.deepEqual(calls, [true, false])
})

// ── i18n ─────────────────────────────────────────────────────────────

function strings(node: unknown, path = ''): Array<[string, string]> {
  if (typeof node === 'string') return [[path, node]]
  if (node && typeof node === 'object') {
    return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k))
  }
  return []
}
const EM_DASH = String.fromCharCode(0x2014)

test('la microapp Roles tiene todos sus textos en es y en, sin em dash', () => {
  const keys = [
    'settings.screens.roles',
    'settings.roles.title', 'settings.roles.description', 'settings.roles.hint', 'settings.roles.counter',
    'settings.roles.preview', 'settings.roles.save', 'settings.roles.reset', 'settings.roles.saved', 'settings.roles.resetDone',
    'settings.roles.issues.tooLong', 'settings.roles.issues.invalidChars', 'settings.roles.issues.duplicate',
    'settings.roles.dialog.title', 'settings.roles.dialog.body', 'settings.roles.dialog.confirm',
    'settings.roles.dialog.cancel', 'settings.roles.dialog.busy', 'settings.roles.dialog.error',
    'errors.ROLE_NAME_INVALID', 'errors.ROLE_NAME_DUPLICATE', 'wallet.accounts.roleAll',
  ]
  for (const [name, t] of [['es', tEs], ['en', tEn]] as const) {
    for (const key of keys) {
      const text = t(key)
      assert.ok(!text.startsWith('MISSING:') && text.trim() !== '', `${name} ${key}`)
      assert.ok(!text.includes(EM_DASH), `${name} ${key}: em dash`)
    }
  }
})

test('los marcadores de rol de i18n estan bien formados y se rellenan por completo', () => {
  for (const [name, dict, t] of [['es', es, tEs], ['en', en, tEn]] as const) {
    for (const [key, text] of strings(dict)) {
      const found = text.match(/\{[rR]ole[^}]*\}/g) ?? []
      for (const token of found) {
        assert.match(token, /^\{[rR]ole\.(client|agent|admin)s?\}$/, `${name} ${key}: ${token}`)
      }
      if (found.length > 0) {
        const filled = fillRoleTokens(text, NO_ROLE_NAMES, t)
        assert.ok(!/\{[rR]ole/.test(filled), `${name} ${key}: ${filled}`)
        const custom = fillRoleTokens(text, names({ client: 'Zeta', agent: 'Eta', admin: 'Theta' }), t)
        assert.ok(/Zeta|Eta|Theta/i.test(custom), `${name} ${key}: ${custom}`)
      }
    }
  }
})

test('los textos con marcadores de rol siguen sin llaves sueltas tras rellenarlos con los nombres por defecto', () => {
  for (const key of ['chat.assignNotStaff', 'chat.assignNotStaffNoUser']) {
    for (const t of [tEs, tEn]) {
      const out = fillTemplate(fillRoleTokens(t(key), NO_ROLE_NAMES, t), { user: 'ana' })
      assert.ok(!out.includes('{') && !out.includes('}'), out)
    }
  }
})

// ── Ningun archivo de src usa las claves de rol sin el helper ───────

const SRC_DIR = resolve(fileURLToPath(new URL('../src', import.meta.url)))
const HELPER = join(SRC_DIR, 'lib', 'roleNames.ts')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sourceFiles(full))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

test('ningun archivo de src usa users.roles. ni wallet.accounts.roles. fuera del helper central', () => {
  const offenders: string[] = []
  for (const file of sourceFiles(SRC_DIR)) {
    if (file === HELPER) continue
    const text = readFileSync(file, 'utf8')
    if (/users\.roles|wallet\.accounts\.roles/.test(text)) offenders.push(relative(SRC_DIR, file).split(sep).join('/'))
  }
  assert.deepEqual(offenders, [])
})

test('el helper central es el que resuelve las claves de rol', () => {
  const text = readFileSync(HELPER, 'utf8')
  assert.ok(text.includes('users.roles.'))
  assert.ok(text.includes('wallet.accounts.roles.'))
})

test('ninguna pieza visible de src escribe un nombre de rol fijo como texto de JSX', () => {
  const offenders: string[] = []
  for (const file of sourceFiles(SRC_DIR)) {
    if (!file.endsWith('.tsx')) continue
    const text = readFileSync(file, 'utf8')
    if (/>\s*(Cliente|Agente|Admin|Client|Agent)\s*</.test(text)) offenders.push(relative(SRC_DIR, file).split(sep).join('/'))
  }
  assert.deepEqual(offenders, [])
})
