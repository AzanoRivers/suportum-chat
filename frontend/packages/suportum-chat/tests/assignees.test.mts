// Pruebas de la logica pura de /assign (lib/assignees.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ASSIGN_COMMAND, assignResultMessage, filterAssignees, isCommandAvailable, isExactAssignee, parseAssignQuery, type Assignee,
} from '../src/lib/assignees.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'
import { tokenizeCommandInput } from '../src/lib/commandTokens.ts'
import { NO_LOCAL_ROLE_NAMES, fillRoleTokens } from '../src/lib/roleNames.ts'

const mk = (id: string, username: string, role: Assignee['role'] = 'agent'): Assignee => ({ id, username, role })
const LIST = [mk('1', 'root', 'admin'), mk('2', 'Ana'), mk('3', 'banana'), mk('4', 'anabel'), mk('5', 'zoe')]
const names = (l: Assignee[]) => l.map((a) => a.username).join(',')

test('parseAssignQuery: con espacio devuelve vacio', () => {
  assert.equal(parseAssignQuery('/assign '), '')
})

test('parseAssignQuery: parcial y mayusculas', () => {
  assert.equal(parseAssignQuery('/assign an'), 'an')
  assert.equal(parseAssignQuery('/ASSIGN An'), 'An')
})

test('parseAssignQuery: sin espacio, con mas palabras u otro comando es null', () => {
  assert.equal(parseAssignQuery('/assign'), null)
  assert.equal(parseAssignQuery('/assign ana x'), null)
  assert.equal(parseAssignQuery('/assign ana '), null)
  assert.equal(parseAssignQuery('/ban ana'), null)
  assert.equal(parseAssignQuery('assign ana'), null)
  assert.equal(parseAssignQuery('hola /assign x'), null)
})

test('filterAssignees: vacio devuelve todos (copia) en el mismo orden', () => {
  const out = filterAssignees(LIST, '')
  assert.notEqual(out, LIST)
  assert.equal(names(out), names(LIST))
  assert.equal(names(filterAssignees(LIST, '   ')), names(LIST))
})

test('filterAssignees: prefijo antes que contiene, orden estable', () => {
  assert.equal(names(filterAssignees(LIST, 'an')), 'Ana,anabel,banana')
  assert.equal(names(filterAssignees(LIST, 'AN')), 'Ana,anabel,banana')
})

test('filterAssignees: sin coincidencias y sin mutar', () => {
  const copy = [...LIST]
  assert.equal(filterAssignees(LIST, 'xyz').length, 0)
  assert.deepEqual(LIST, copy)
})

test('isExactAssignee: nombre completo sin distinguir mayusculas', () => {
  assert.equal(isExactAssignee(LIST, 'ana'), true)
  assert.equal(isExactAssignee(LIST, 'an'), false)
  assert.equal(isExactAssignee(LIST, ''), false)
})

test('assign: solo admin y solo en salas ticket:', () => {
  assert.equal(isCommandAvailable(ASSIGN_COMMAND, 'admin', 'ticket:abc'), true)
  assert.equal(isCommandAvailable(ASSIGN_COMMAND, 'admin', 'general'), false)
  assert.equal(isCommandAvailable(ASSIGN_COMMAND, 'admin', 'direct:a:b'), false)
  assert.equal(isCommandAvailable(ASSIGN_COMMAND, 'admin'), false)
  assert.equal(isCommandAvailable(ASSIGN_COMMAND, 'agent', 'ticket:abc'), false)
  assert.equal(isCommandAvailable(ASSIGN_COMMAND, 'client', 'ticket:abc'), false)
  assert.equal(isCommandAvailable(ASSIGN_COMMAND, null, 'ticket:abc'), false)
})

test('assign: colores, comando azul y usuario como target', () => {
  assert.deepEqual(tokenizeCommandInput('/assign ana', [ASSIGN_COMMAND]), [
    { text: '/assign', kind: 'command' },
    { text: ' ', kind: 'plain' },
    { text: 'ana', kind: 'target' },
  ])
})

// assignResultMessage: cada codigo del contrato, con y sin usuario, en es y en.
// Igual que el `t` del proveedor de i18n: los marcadores de rol de las frases se rellenan con los nombres por defecto.
const lookup = (dict: Record<string, unknown>) => {
  const raw = (key: string): string => {
    const value = key.split('.').reduce<unknown>(
      (acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), dict)
    return typeof value === 'string' ? value : `MISSING:${key}`
  }
  return (key: string): string => fillRoleTokens(raw(key), NO_LOCAL_ROLE_NAMES, raw)
}
const CODES = [
  'NOT_A_SUPPORT_CHAT', 'TICKET_NOT_FOUND', 'INVALID_ARGS', 'USER_NOT_FOUND', 'AMBIGUOUS_USER', 'NOT_STAFF',
  'USER_INACTIVE', 'TARGET_BANNED', 'IS_TICKET_OWNER', 'TICKET_FINAL', 'ALREADY_ASSIGNED', 'FORBIDDEN',
  'UNKNOWN_CODE_XYZ',
]
const USERS: Array<string | undefined> = ['ana', undefined, '', '   ']

for (const [lang, dict] of [['es', es], ['en', en]] as const) {
  const t = lookup(dict as unknown as Record<string, unknown>)
  const results = [
    ...USERS.map((user) => ({ ok: true, code: 'OK', user })),
    ...CODES.flatMap((code) => USERS.map((user) => ({ ok: false, code, user }))),
  ]
  for (const r of results) {
    test(`assignResultMessage ${lang}: ${r.code} user=${JSON.stringify(r.user)} se lee limpio`, () => {
      const { message } = assignResultMessage(r.ok ? { ok: true, user: r.user } : r, t)
      assert.ok(message.length > 0)
      assert.ok(!message.includes('{'), message)
      assert.ok(!message.includes('undefined'), message)
      assert.ok(!message.includes('MISSING'), message)
      assert.ok(!message.includes('""'), message)
      assert.ok(!message.includes('  '), message)
      assert.ok(!message.includes(' .'), message)
      assert.equal(message, message.trim())
    })
  }
}

test('assignResultMessage: tipo y usuario presente', () => {
  const t = lookup(es as unknown as Record<string, unknown>)
  assert.deepEqual(assignResultMessage({ ok: true, user: 'ana' }, t), { type: 'success', message: 'Ticket asignado a ana.' })
  assert.equal(assignResultMessage({ ok: true }, t).message, 'Ticket asignado.')
  assert.equal(assignResultMessage({ ok: false, code: 'USER_NOT_FOUND' }, t).type, 'error')
  assert.equal(assignResultMessage({ ok: false, code: 'NOT_STAFF', user: 'bob' }, t).message.startsWith('bob '), true)
  assert.equal(assignResultMessage({ ok: false, code: 'ALREADY_ASSIGNED' }, t).message, 'Ese usuario ya tiene este ticket.')
  assert.equal(assignResultMessage({ ok: false, code: 'NOPE' }, t).message, es.chat.commandFailed)
})

test('isCommandAvailable: staffOnly y directOnly (/close, /reopen)', () => {
  const def = { adminOnly: false, supportOnly: false, staffOnly: true, directOnly: true }
  assert.equal(isCommandAvailable(def, 'admin', 'direct:a:b'), true)
  assert.equal(isCommandAvailable(def, 'agent', 'direct:a:b'), true)
  assert.equal(isCommandAvailable(def, 'client', 'direct:a:b'), false)
  assert.equal(isCommandAvailable(def, null, 'direct:a:b'), false)
  assert.equal(isCommandAvailable(def, 'admin', 'general'), false)
  assert.equal(isCommandAvailable(def, 'admin', 'ticket:abc'), false)
  assert.equal(isCommandAvailable(def, 'admin'), false)
  // adminOnly sigue excluyendo al agent aunque sea staff
  assert.equal(isCommandAvailable({ ...def, adminOnly: true }, 'agent', 'direct:a:b'), false)
})
