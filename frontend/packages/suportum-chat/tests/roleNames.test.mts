// Nombres personalizados de los roles (f34): nombre y plural, marcadores de rol en frases, lectura de la API, validacion del
// formulario, store (carga y reinicio), recarga con `roles:updated`, paridad de i18n y que ningun archivo de src use las claves
// de rol sin pasar por el helper central.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, test } from 'node:test'
import {
  NO_LOCAL_ROLE_NAMES,
  NO_ROLE_NAMES,
  ROLE_IDS,
  ROLE_LOCALES,
  ROLE_NAMES_EVENT,
  ROLE_NAME_MAX,
  buildRoleNamesPatch,
  canSaveRoleNames,
  counterTone,
  draftFromNames,
  fillRoleTokens,
  hasCustomNames,
  hasIssues,
  hasRoleChanges,
  hasRoleTokens,
  isRoleId,
  localizedNames,
  nameKey,
  nameLength,
  parseRoleNames,
  pluralize,
  previewName,
  roleName,
  sameRoleNames,
  validateRoleNames,
  type LocalRoleNames,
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

// Nombres planos de UN idioma (lo que reciben roleName y fillRoleTokens).
const names = (patch: Partial<LocalRoleNames> = {}): LocalRoleNames => ({ ...NO_LOCAL_ROLE_NAMES, ...patch })
// Nombres por idioma: `byLang({ client: { es: 'Socio', en: 'Partner' } })`.
type Cells = Partial<Record<'client' | 'agent' | 'admin', Partial<Record<'es' | 'en', string | null>>>>
const byLang = (patch: Cells = {}): RoleNames => ({
  client: { es: null, en: null, ...patch.client },
  agent: { es: null, en: null, ...patch.agent },
  admin: { es: null, en: null, ...patch.admin },
})
const empty = { es: '', en: '' }
const draft = (patch: Cells = {}): RoleDraft => ({
  client: { ...empty, ...patch.client } as RoleDraft['client'],
  agent: { ...empty, ...patch.agent } as RoleDraft['agent'],
  admin: { ...empty, ...patch.admin } as RoleDraft['admin'],
})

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
  assert.equal(roleName('client', NO_LOCAL_ROLE_NAMES, tEs), 'Cliente')
  assert.equal(roleName('agent', NO_LOCAL_ROLE_NAMES, tEs), 'Agente')
  assert.equal(roleName('admin', NO_LOCAL_ROLE_NAMES, tEs), 'Admin')
  assert.equal(roleName('client', NO_LOCAL_ROLE_NAMES, tEs, { plural: true }), 'Clientes')
  assert.equal(roleName('agent', NO_LOCAL_ROLE_NAMES, tEn, { plural: true }), 'Agents')
  assert.equal(roleName('admin', NO_LOCAL_ROLE_NAMES, tEn), 'Admin')
  assert.equal(roleName('admin', NO_LOCAL_ROLE_NAMES, tEn, { plural: true }), 'Admins')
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
  assert.equal(fillRoleTokens('Busca {role.client} o {role.agent}', NO_LOCAL_ROLE_NAMES, tEs), 'Busca cliente o agente')
  assert.equal(fillRoleTokens('{Role.admins} entran', NO_LOCAL_ROLE_NAMES, tEs), 'Admins entran')
  assert.equal(fillRoleTokens('{role.clients} y {role.agents}', NO_LOCAL_ROLE_NAMES, tEn), 'clients y agents')
})

test('fillRoleTokens con nombre personalizado lo usa tal cual (mayuscula inicial solo en {Role...}) y arma el plural', () => {
  const custom = names({ client: 'Socio VIP', agent: 'mentor' })
  assert.equal(fillRoleTokens('Hola {role.client}', custom, tEs), 'Hola Socio VIP')
  assert.equal(fillRoleTokens('{Role.agent} asignado', custom, tEs), 'Mentor asignado')
  assert.equal(fillRoleTokens('{role.agents} y {role.clients}', custom, tEs), 'mentores y Socio VIPes')
})

test('fillRoleTokens no choca con los marcadores de datos ni se vuelve a sustituir', () => {
  assert.equal(fillRoleTokens('{client} paga a {agent}', NO_LOCAL_ROLE_NAMES, tEs), '{client} paga a {agent}')
  assert.equal(fillTemplate(fillRoleTokens('{role.client}: {client}', NO_LOCAL_ROLE_NAMES, tEs), { client: 'Ana' }), 'cliente: Ana')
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

// ── Idiomas y nombre del idioma activo ──────────────────────────────

test('ROLE_LOCALES lista es y en (un solo lugar para sumar un idioma)', () => {
  assert.deepEqual([...ROLE_LOCALES], ['es', 'en'])
})

test('NO_ROLE_NAMES trae los tres roles con todos los idiomas en null', () => {
  for (const id of ROLE_IDS) for (const locale of ROLE_LOCALES) assert.equal(NO_ROLE_NAMES[id][locale], null)
})

test('localizedNames devuelve los nombres planos del idioma pedido; sin nombre propio queda null', () => {
  const all = byLang({ client: { es: 'Paciente', en: 'Patient' }, agent: { es: 'Medico' }, admin: { en: 'Boss' } })
  assert.deepEqual(localizedNames(all, 'es'), { client: 'Paciente', agent: 'Medico', admin: null })
  assert.deepEqual(localizedNames(all, 'en'), { client: 'Patient', agent: null, admin: 'Boss' })
  assert.deepEqual(localizedNames(NO_ROLE_NAMES, 'es'), NO_LOCAL_ROLE_NAMES)
})

test('roleName con nombres distintos por idioma: cada idioma usa el suyo, y sin nombre propio el defecto de ESE idioma', () => {
  const all = byLang({ client: { es: 'Paciente', en: 'Patient' }, agent: { es: 'Medico' } })
  const es = localizedNames(all, 'es')
  const en = localizedNames(all, 'en')
  assert.equal(roleName('client', es, tEs), 'Paciente')
  assert.equal(roleName('client', en, tEn), 'Patient')
  assert.equal(roleName('client', en, tEn, { plural: true }), 'Patientes')
  assert.equal(roleName('agent', es, tEs), 'Medico')
  // en no tiene nombre propio para agent: usa el defecto en ingles aunque es tenga "Medico"
  assert.equal(roleName('agent', en, tEn), 'Agent')
  assert.equal(roleName('agent', en, tEn, { plural: true }), 'Agents')
  // admin sin nombre en ningun idioma
  assert.equal(roleName('admin', es, tEs), 'Admin')
})

test('fillRoleTokens con nombres distintos por idioma y un idioma sin nombre propio', () => {
  const all = byLang({ client: { es: 'Paciente', en: 'Patient' }, agent: { es: 'Medico' } })
  const es = localizedNames(all, 'es')
  const en = localizedNames(all, 'en')
  assert.equal(fillRoleTokens('Busca {role.client} o {role.agent}', es, tEs), 'Busca Paciente o Medico')
  assert.equal(fillRoleTokens('Search {role.client} or {role.agent}', en, tEn), 'Search Patient or agent')
  assert.equal(fillRoleTokens('{Role.clients} y {role.agents}', es, tEs), 'Pacientes y Medicos')
  assert.equal(fillRoleTokens('{Role.agents}', en, tEn), 'Agents')
})

// ── Lectura de la API ────────────────────────────────────────────────

test('parseRoleNames lee la forma nueva (rol, idioma) y trata vacios y no-texto como sin personalizar', () => {
  assert.deepEqual(
    parseRoleNames({ role_names: { client: { es: 'Socio', en: 'Partner' }, agent: { es: null, en: '  Mentor ' }, admin: { es: 'Jefe', en: null } } }),
    byLang({ client: { es: 'Socio', en: 'Partner' }, agent: { en: 'Mentor' }, admin: { es: 'Jefe' } }),
  )
  assert.deepEqual(parseRoleNames({ role_names: { client: { es: '', en: 3 }, agent: { es: '   ' }, admin: undefined } }), NO_ROLE_NAMES)
  assert.deepEqual(parseRoleNames({ role_names: {} }), NO_ROLE_NAMES)
})

test('parseRoleNames tolera el formato viejo: un texto suelto vale para los dos idiomas', () => {
  assert.deepEqual(
    parseRoleNames({ role_names: { client: 'Socio', agent: null, admin: '  Jefe ' } }),
    byLang({ client: { es: 'Socio', en: 'Socio' }, admin: { es: 'Jefe', en: 'Jefe' } }),
  )
  assert.deepEqual(parseRoleNames({ role_names: { client: '', agent: '   ' } }), NO_ROLE_NAMES)
})

test('parseRoleNames con parciales o formas invalidas por rol: lo ilegible cuenta como null', () => {
  assert.deepEqual(
    parseRoleNames({ role_names: { client: { es: 'Socio' }, agent: [], admin: 7 } }),
    byLang({ client: { es: 'Socio' } }),
  )
  // idiomas desconocidos se ignoran
  assert.deepEqual(parseRoleNames({ role_names: { client: { fr: 'Client', en: 'Partner' } } }), byLang({ client: { en: 'Partner' } }))
})

test('parseRoleNames rechaza respuestas sin role_names', () => {
  for (const bad of [null, undefined, 'x', 3, [], {}, { role_names: null }, { role_names: [] }, { role_names: 'x' }]) {
    assert.equal(parseRoleNames(bad), null)
  }
})

test('sameRoleNames compara rol e idioma', () => {
  assert.equal(sameRoleNames(byLang({ client: { es: 'A' } }), byLang({ client: { es: 'A' } })), true)
  assert.equal(sameRoleNames(byLang({ client: { es: 'A' } }), byLang({ client: { en: 'A' } })), false)
  assert.equal(sameRoleNames(NO_ROLE_NAMES, byLang({ admin: { en: 'X' } })), false)
})

// ── Validacion del formulario (igual que el backend, por idioma) ────

test('validateRoleNames: vacio y nombres normales son validos', () => {
  assert.equal(hasIssues(validateRoleNames(draft())), false)
  assert.equal(
    hasIssues(validateRoleNames(draft({ client: { es: 'Socio', en: 'Partner' }, agent: { es: 'Mentor' }, admin: { en: 'Boss' } }))),
    false,
  )
})

test('validateRoleNames: largo (24 vale, 25 no), recortando espacios y contando emojis como un caracter, por celda', () => {
  assert.equal(validateRoleNames(draft({ client: { es: 'a'.repeat(ROLE_NAME_MAX) } })).client.es, null)
  const long = validateRoleNames(draft({ client: { es: 'a'.repeat(ROLE_NAME_MAX + 1) } }))
  assert.equal(long.client.es, 'tooLong')
  assert.equal(long.client.en, null)
  assert.equal(validateRoleNames(draft({ client: { en: `  ${'a'.repeat(ROLE_NAME_MAX)}  ` } })).client.en, null)
  assert.equal(validateRoleNames(draft({ client: { en: '😀'.repeat(ROLE_NAME_MAX) } })).client.en, null)
  assert.equal(validateRoleNames(draft({ client: { en: '😀'.repeat(ROLE_NAME_MAX + 1) } })).client.en, 'tooLong')
  assert.equal(nameLength('😀ab'), 3)
})

test('validateRoleNames: rechaza < > y caracteres de control (saltos de linea incluidos), en cada idioma', () => {
  for (const locale of ROLE_LOCALES) {
    const one = (text: string) => validateRoleNames(draft({ agent: { [locale]: text } })).agent[locale]
    assert.equal(one('a<b'), 'invalidChars')
    assert.equal(one('a>b'), 'invalidChars')
    assert.equal(one(`a${String.fromCharCode(10)}b`), 'invalidChars')
    assert.equal(one(`a${String.fromCharCode(0)}b`), 'invalidChars')
    assert.equal(one(`a${String.fromCharCode(0x7f)}b`), 'invalidChars')
    assert.equal(one(`a${String.fromCharCode(0x2028)}b`), 'invalidChars')
  }
})

test('validateRoleNames: repetidos DENTRO de un idioma sin importar mayusculas ni acentos, marcados en todas las celdas que chocan', () => {
  const issues = validateRoleNames(draft({
    client: { es: 'Agénte' }, agent: { es: 'AGENTE' }, admin: { es: 'Jefe' },
  }))
  assert.equal(issues.client.es, 'duplicate')
  assert.equal(issues.agent.es, 'duplicate')
  assert.equal(issues.admin.es, null)
  // el otro idioma no se contagia
  assert.equal(issues.client.en, null)
  assert.equal(issues.agent.en, null)
  const all = validateRoleNames(draft({ client: { en: 'x' }, agent: { en: 'X ' }, admin: { en: ' x' } }))
  assert.deepEqual([all.client.en, all.agent.en, all.admin.en], ['duplicate', 'duplicate', 'duplicate'])
  // los vacios no cuentan como repetidos
  assert.equal(hasIssues(validateRoleNames(draft())), false)
})

test('validateRoleNames: el mismo texto en idiomas distintos es valido (mismo rol o roles distintos)', () => {
  const same = validateRoleNames(draft({ client: { es: 'Admin', en: 'Admin' } }))
  assert.equal(hasIssues(same), false)
  const cross = validateRoleNames(draft({ client: { es: 'Jefe' }, agent: { en: 'jefe' }, admin: { es: 'Dueño', en: 'DUEÑO' } }))
  assert.equal(hasIssues(cross), false)
})

test('validateRoleNames: el problema de largo o caracteres tiene prioridad sobre el de repetido', () => {
  const long = 'a'.repeat(ROLE_NAME_MAX + 1)
  const issues = validateRoleNames(draft({ client: { es: long }, agent: { es: long } }))
  assert.equal(issues.client.es, 'tooLong')
  assert.equal(issues.agent.es, 'tooLong')
})

test('nameKey ignora mayusculas, acentos y espacios de los extremos', () => {
  assert.equal(nameKey('  Dueño '), nameKey('DUENO'))
  assert.equal(nameKey('Áé'), 'ae')
})

test('counterTone: normal, cerca del limite (20 a 24) y pasado (25 o mas)', () => {
  assert.equal(counterTone(0), 'ok')
  assert.equal(counterTone(ROLE_NAME_MAX - 5), 'ok')
  assert.equal(counterTone(ROLE_NAME_MAX - 4), 'near')
  assert.equal(counterTone(ROLE_NAME_MAX), 'near')
  assert.equal(counterTone(ROLE_NAME_MAX + 1), 'over')
})

// ── Cambios, Guardar y cuerpo del PUT ───────────────────────────────

test('buildRoleNamesPatch: solo lo cambiado por idioma, vacio = null y sin cambios = nada', () => {
  const saved = byLang({ client: { es: 'Socio', en: 'Partner' }, admin: { es: 'Jefe' } })
  assert.deepEqual(buildRoleNamesPatch(saved, draftFromNames(saved)), {})
  // solo cambia el ingles de client y agent gana su espanol
  assert.deepEqual(
    buildRoleNamesPatch(saved, draft({ client: { es: 'Socio', en: 'Mate' }, agent: { es: 'Mentor' }, admin: { es: 'Jefe' } })),
    { client: { en: 'Mate' }, agent: { es: 'Mentor' } },
  )
  // vaciar un idioma manda null solo para ese idioma
  assert.deepEqual(
    buildRoleNamesPatch(saved, draft({ client: { es: '', en: 'Partner' }, admin: { es: 'Jefe' } })),
    { client: { es: null } },
  )
  assert.deepEqual(buildRoleNamesPatch(saved, draft({ client: { es: '  Socio  ', en: 'Partner ' }, admin: { es: 'Jefe  ' } })), {})
})

test('canSaveRoleNames: exige cambios y ningun problema', () => {
  const saved = byLang({ client: { es: 'Socio' } })
  assert.equal(hasRoleChanges(saved, draftFromNames(saved)), false)
  assert.equal(canSaveRoleNames(saved, draftFromNames(saved)), false)
  assert.equal(canSaveRoleNames(saved, draft({ client: { es: 'Socio' }, agent: { es: 'Mentor' } })), true)
  assert.equal(canSaveRoleNames(saved, draft({ client: { es: 'Socio' }, agent: { en: 'a<b' } })), false)
  assert.equal(canSaveRoleNames(saved, draft({ client: { es: 'Socio' }, agent: { es: 'socio' } })), false)
  // el mismo texto en el otro idioma no choca
  assert.equal(canSaveRoleNames(saved, draft({ client: { es: 'Socio' }, agent: { en: 'socio' } })), true)
  assert.equal(canSaveRoleNames(NO_ROLE_NAMES, draft({ client: { es: '  ' } })), false)
})

test('draftFromNames pone cada nombre en su celda y los null como vacio', () => {
  const d = draftFromNames(byLang({ client: { es: 'Socio' }, admin: { en: 'Boss' } }))
  assert.deepEqual(d, draft({ client: { es: 'Socio' }, admin: { en: 'Boss' } }))
})

test('hasCustomNames habilita Restablecer con algo guardado en cualquier idioma', () => {
  assert.equal(hasCustomNames(NO_ROLE_NAMES), false)
  assert.equal(hasCustomNames(byLang({ admin: { en: 'Boss' } })), true)
  assert.equal(hasCustomNames(byLang({ client: { es: 'Socio' } })), true)
})

test('previewName muestra lo escrito si es valido y el defecto de ESE idioma si esta vacio o con problemas', () => {
  const d = draft({ client: { es: 'Socio', en: '' }, agent: { es: 'a<b', en: 'Mentor' }, admin: {} })
  const issues = validateRoleNames(d)
  assert.equal(previewName('client', 'es', d, issues, tEs), 'Socio')
  assert.equal(previewName('client', 'en', d, issues, tEn), 'Client')
  assert.equal(previewName('agent', 'es', d, issues, tEs), 'Agente')
  assert.equal(previewName('agent', 'en', d, issues, tEn), 'Mentor')
  assert.equal(previewName('admin', 'es', d, issues, tEs), 'Admin')
  assert.equal(previewName('admin', 'en', d, issues, tEn), 'Admin')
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
  setNames(byLang({ client: { es: 'Socio' } }))
  const first = useRoleNamesStore.getState()
  assert.equal(first.loaded, true)
  assert.equal(first.names.client.es, 'Socio')
  setNames(byLang({ client: { es: 'Socio' } }))
  assert.equal(useRoleNamesStore.getState(), first)
  setNames(byLang({ client: { es: 'Socio' }, agent: { en: 'Mentor' } }))
  assert.equal(useRoleNamesStore.getState().names.agent.en, 'Mentor')
  // cambiar solo el otro idioma tambien es un cambio
  const before = useRoleNamesStore.getState()
  setNames(byLang({ client: { es: 'Socio', en: 'Partner' }, agent: { en: 'Mentor' } }))
  assert.notEqual(useRoleNamesStore.getState(), before)
})

test('cambiar de idioma cambia el nombre mostrado sin tocar el store', () => {
  useRoleNamesStore.getState().setNames(byLang({ client: { es: 'Paciente', en: 'Patient' }, agent: { es: 'Medico' } }))
  const stored = useRoleNamesStore.getState().names
  assert.equal(roleName('client', localizedNames(stored, 'es'), tEs), 'Paciente')
  assert.equal(roleName('client', localizedNames(stored, 'en'), tEn), 'Patient')
  assert.equal(roleName('agent', localizedNames(stored, 'es'), tEs), 'Medico')
  assert.equal(roleName('agent', localizedNames(stored, 'en'), tEn), 'Agent')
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
  useRoleNamesStore.getState().setNames(byLang({ admin: { es: 'Jefe' } }))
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
    'settings.roles.languages.es', 'settings.roles.languages.en', 'settings.roles.cellLabel',
    'settings.roles.preview', 'settings.roles.previewFor', 'settings.roles.save', 'settings.roles.reset', 'settings.roles.saved', 'settings.roles.resetDone',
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
        const filled = fillRoleTokens(text, NO_LOCAL_ROLE_NAMES, t)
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
      const out = fillTemplate(fillRoleTokens(t(key), NO_LOCAL_ROLE_NAMES, t), { user: 'ana' })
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

// ── i18n de la matriz (f39) y lectura de fuente de la pantalla ───────

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const pick = (obj: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)

test('settings.roles y los errores de rol tienen las mismas claves en es y en', () => {
  const keysOf = (dict: unknown, path: string) => strings(pick(dict, path)).map(([k]) => k).sort()
  assert.deepEqual(keysOf(es, 'settings.roles'), keysOf(en, 'settings.roles'))
  assert.ok(keysOf(en, 'settings.roles').length > 0)
})

test('los nombres de idioma se escriben en su propio idioma en es y en', () => {
  for (const dict of [es, en]) {
    assert.equal(pick(dict, 'settings.roles.languages.es'), 'Español')
    assert.equal(pick(dict, 'settings.roles.languages.en'), 'English')
  }
})

test('cada idioma de ROLE_LOCALES tiene su nombre en i18n; la etiqueta de celda lleva rol e idioma', () => {
  for (const [t, name] of [[tEs, 'es'], [tEn, 'en']] as const) {
    for (const locale of ROLE_LOCALES) assert.ok(!t(`settings.roles.languages.${locale}`).startsWith('MISSING:'), `${name} ${locale}`)
    const cell = fillTemplate(t('settings.roles.cellLabel'), { name: 'Cliente', language: 'Español' })
    assert.equal(cell, 'Cliente, Español')
    const preview = fillTemplate(t('settings.roles.previewFor'), { language: 'English' })
    assert.ok(preview.includes('English'))
  }
})

test('el duplicado se explica como repetido dentro del mismo idioma', () => {
  assert.ok(tEn('settings.roles.issues.duplicate').includes('same language'))
  assert.ok(tEs('settings.roles.issues.duplicate').includes('mismo idioma'))
  assert.ok(tEn('errors.ROLE_NAME_DUPLICATE').includes('same language'))
  assert.ok(tEs('errors.ROLE_NAME_DUPLICATE').includes('mismo idioma'))
})

test('la ayuda documenta que cada idioma es independiente', () => {
  assert.ok(/default name/.test(tEn('settings.roles.hint')) && /other language/.test(tEn('settings.roles.hint')))
  assert.ok(/por defecto/.test(tEs('settings.roles.hint')) && /otro idioma/.test(tEs('settings.roles.hint')))
})

test('la pantalla de Roles es una matriz: encabezados de idioma una vez, una fila por rol y vista previa por idioma', () => {
  const form = read('organisms/RoleNamesForm.tsx')
  assert.ok(form.includes('role-names__head'))
  assert.ok(form.includes('settings.roles.languages.${locale}'))
  assert.ok(form.includes('<RoleNameRow'))
  assert.ok(form.includes('ROLE_LOCALES.map'))
  assert.ok(form.includes('settings.roles.previewFor'))
  assert.ok(form.includes('previewName(id, locale, value, issues, tIn)'))
  // no quedan las filas de un solo campo
  assert.ok(!form.includes('<Input'))
  assert.ok(!form.includes('settings-role-${id}'))
  // el encabezado de columnas se escribe una sola vez
  assert.equal((form.match(/role-names__head/g) ?? []).length, 1)
})

test('RoleNameRow: aria-label por celda con rol e idioma, placeholder del idioma de la celda, un solo contador y error por celda', () => {
  const row = read('molecules/RoleNameRow.tsx')
  assert.ok(row.includes("t('settings.roles.cellLabel')"))
  assert.ok(row.includes('ariaLabel={'))
  assert.ok(row.includes('placeholder={defaultName}'))
  assert.ok(row.includes('translateIn(locale, key)'))
  assert.equal((row.match(/settings\.roles\.counter/g) ?? []).length, 1)
  assert.ok(row.includes('-error'))
  assert.ok(row.includes('counterTone(length)'))
  // la insignia identifica la fila con el nombre por defecto del idioma activo
  assert.ok(row.includes('<RoleBadge role={role} label={activeDefault} />'))
  // textos solo por i18n, nada de estilo inline
  assert.ok(!/style=\{\{/.test(row))
  assert.ok(!/>\s*(Español|English)\s*</.test(row))
})

test('el CSS de la matriz usa tokens, sin colores literales, sin hover y con la rejilla desde 640px', () => {
  const css = read('styles/organisms/role-names.css')
  assert.ok(!/#[0-9a-fA-F]{3,8}/.test(css))
  assert.ok(!/:hover/.test(css))
  assert.ok(css.includes('@media (min-width: 640px)'))
  assert.ok(css.includes('.role-names__counter--near'))
  assert.ok(css.includes('min-height: 44px'))
})
