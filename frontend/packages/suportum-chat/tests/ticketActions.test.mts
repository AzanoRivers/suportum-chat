// Pruebas de las reglas puras del panel de acciones (lib/ticketActions.ts) y del degradado compartido del badge admin.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { assignmentAction, actionErrorKey } from '../src/lib/ticketActions.ts'
import type { TicketStatus } from '../src/lib/ticketStatuses.ts'

const ticket = (agent_id: string | null, status: TicketStatus = 'open') => ({ status, agent_id })

test('sin agente: el staff ve asignar', () => {
  assert.equal(assignmentAction(ticket(null), 'a1', 'agent'), 'assign')
  assert.equal(assignmentAction(ticket(null), 'u1', 'admin'), 'assign')
})

test('con agente: el admin desasigna a cualquiera', () => {
  assert.equal(assignmentAction(ticket('a1'), 'u1', 'admin'), 'unassign')
})

test('con agente: el propio agente desasigna, otro agente no ve nada', () => {
  assert.equal(assignmentAction(ticket('a1'), 'a1', 'agent'), 'unassign')
  assert.equal(assignmentAction(ticket('a1'), 'a2', 'agent'), 'none')
})

test('ticket final: ningun boton, ni asignado ni sin asignar', () => {
  for (const status of ['resolved', 'closed', 'refund'] as TicketStatus[]) {
    assert.equal(assignmentAction(ticket(null, status), 'a1', 'agent'), 'none')
    assert.equal(assignmentAction(ticket('a1', status), 'u1', 'admin'), 'none')
    assert.equal(assignmentAction(ticket('a1', status), 'a1', 'agent'), 'none')
  }
})

test('cliente o rol nulo: nada', () => {
  assert.equal(assignmentAction(ticket(null), 'c1', 'client'), 'none')
  assert.equal(assignmentAction(ticket('c1'), 'c1', 'client'), 'none')
  assert.equal(assignmentAction(ticket(null), 'a1', null), 'none')
  assert.equal(assignmentAction(ticket('a1'), null, null), 'none')
})

test('sin userId un agente no se asigna ni desasigna', () => {
  assert.equal(assignmentAction(ticket(null), null, 'agent'), 'none')
  assert.equal(assignmentAction(ticket('a1'), null, 'agent'), 'none')
})

test('el agente dueno del ticket no ve asignar (IS_TICKET_OWNER)', () => {
  assert.equal(assignmentAction({ status: 'open', agent_id: null, client_id: 'a1' }, 'a1', 'agent'), 'none')
  assert.equal(assignmentAction({ status: 'open', agent_id: null, client_id: 'c1' }, 'a1', 'agent'), 'assign')
})

test('errores de asignar con texto propio', () => {
  for (const code of ['TARGET_BANNED', 'IS_TICKET_OWNER', 'ALREADY_ASSIGNED']) assert.equal(actionErrorKey(code), `errors.${code}`)
})

test('errores TICKET_CHANGED y USER_NOT_FOUND tienen texto propio', () => {
  assert.equal(actionErrorKey('TICKET_CHANGED'), 'errors.TICKET_CHANGED')
  assert.equal(actionErrorKey('USER_NOT_FOUND'), 'errors.USER_NOT_FOUND')
})

test('errores de desasignar: codigo conocido o generico', () => {
  assert.equal(actionErrorKey('NOT_ASSIGNED'), 'errors.NOT_ASSIGNED')
  assert.equal(actionErrorKey('TICKET_FINAL'), 'errors.TICKET_FINAL')
  assert.equal(actionErrorKey('LO_QUE_SEA'), 'errors.INTERNAL_ERROR')
})

test('badge admin y marca comparten la variable de degradado', () => {
  const css = (f: string) => readFileSync(new URL(`../src/styles/${f}`, import.meta.url), 'utf8')
  assert.match(css('tokens.css'), /--rainbow-gradient\s*:/)
  assert.match(css('utilities.css'), /\.rainbow-brand\s*\{[^}]*var\(--rainbow-gradient\)/)
  assert.match(css('molecules/badges.css'), /\.badge--role-admin\s*\{[^}]*var\(--rainbow-gradient\)/)
  // La lista de colores vive en un solo lugar.
  assert.ok(!/#eab308/.test(css('utilities.css') + css('molecules/badges.css')))
})
