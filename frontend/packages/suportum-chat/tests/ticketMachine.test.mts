// Pruebas de la maquina del ticket (lib/machines/ticketMachine.ts) y de su coincidencia con el contrato del backend.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import contract from '../src/lib/machines/ticketMachine.contract.json' with { type: 'json' }
import {
  ALL_TICKET_STATUSES, FINAL_TICKET_STATUSES, STAFF_TICKET_STATUSES, isFinalStatus, type TicketStatus,
} from '../src/lib/ticketStatuses.ts'
import { DEFAULT_ACTIVE_STATUSES } from '../src/lib/ticketView.ts'
import { assignmentAction } from '../src/lib/ticketActions.ts'
import {
  GUARD_NAMES, SERVER_ONLY_GUARDS, activeStatuses, canTicketEvent, finalStatuses, isFinal, nextStatuses, order,
  ownerCanWrite, settableStatuses, stateAllowsAssign, stateAllowsUnassign, staffReplyTarget, statuses,
  ticketMachine, type TicketActor, type TicketLike,
} from '../src/lib/machines/ticketMachine.ts'

const ALL: TicketStatus[] = ['pending', 'open', 'processing', 'priority', 'error', 'refund', 'resolved', 'closed']
const FINALS: TicketStatus[] = ['refund', 'resolved', 'closed']

const ticket = (status: TicketStatus, agent_id: string | null = null, client_id: string | null = 'c1'): TicketLike => ({
  status, agent_id, client_id,
})
const admin: TicketActor = { id: 'a1', role: 'admin' }
const agent: TicketActor = { id: 'g1', role: 'agent' }
const client: TicketActor = { id: 'c1', role: 'client' }

// --- el contrato JSON importado tiene la forma esperada ---

test('contrato: forma esperada', () => {
  assert.equal(contract.name, 'ticket')
  assert.equal(contract.initial, 'new')
  assert.ok(Array.isArray(contract.states) && contract.states.every((s) => typeof s.name === 'string' && typeof s.final === 'boolean'))
  assert.ok(Array.isArray(contract.events) && contract.events.every((e) => typeof e === 'string'))
  assert.ok(contract.transitions.length > 0)
  for (const t of contract.transitions) {
    assert.ok(typeof t.source === 'string' || Array.isArray(t.source))
    assert.ok(contract.events.includes(t.event), `evento declarado: ${t.event}`)
    assert.ok(typeof t.target === 'string' || typeof t.target.computed === 'string')
    assert.ok(Array.isArray(t.guards))
  }
  for (const key of ['statuses', 'final', 'active', 'settable'] as const) assert.ok(Array.isArray(contract.meta[key]), key)
  assert.deepEqual(Object.keys(contract.meta.staff_reply).sort(), [...ALL].sort())
  assert.deepEqual(Object.keys(contract.meta.owner_can_write).sort(), [...ALL].sort())
})

test('la maquina construida coincide con el contrato (toDict igual al JSON)', () => {
  assert.deepEqual(ticketMachine.toDict(), contract)
  assert.deepEqual(ticketMachine.validate(), [])
})

test('toda guarda del contrato esta implementada aqui o declarada como del servidor', () => {
  assert.deepEqual([...ticketMachine.unresolvedGuards], [])
  const used = new Set(contract.transitions.flatMap((t) => t.guards))
  for (const name of used) {
    assert.ok(GUARD_NAMES.includes(name) || SERVER_ONLY_GUARDS.includes(name), `guarda sin clasificar: ${name}`)
  }
  for (const name of [...GUARD_NAMES, ...SERVER_ONLY_GUARDS]) assert.ok(used.has(name), `guarda que ya no existe: ${name}`)
})

// --- valores historicos ---

test('8 estados, 3 finales, 7 asignables por el staff sin pending, 5 activos', () => {
  assert.deepEqual([...statuses], ALL)
  assert.equal(statuses.length, 8)
  assert.deepEqual([...finalStatuses], FINALS.slice().sort((a, b) => ALL.indexOf(a) - ALL.indexOf(b)))
  assert.equal(finalStatuses.length, 3)
  assert.deepEqual([...settableStatuses], ['open', 'processing', 'priority', 'error', 'refund', 'resolved', 'closed'])
  assert.ok(!settableStatuses.includes('pending'))
  assert.deepEqual([...activeStatuses], ['pending', 'open', 'processing', 'priority', 'error'])
  assert.deepEqual([...order], [...settableStatuses])
})

test('las consultas coinciden con el meta del contrato', () => {
  assert.deepEqual([...statuses], contract.meta.statuses)
  assert.deepEqual([...finalStatuses], contract.meta.final)
  assert.deepEqual([...activeStatuses], contract.meta.active)
  assert.deepEqual([...settableStatuses], contract.meta.settable)
  for (const s of ALL) {
    assert.equal(ownerCanWrite(s), contract.meta.owner_can_write[s as keyof typeof contract.meta.owner_can_write], s)
    assert.equal(staffReplyTarget(s), contract.meta.staff_reply[s as keyof typeof contract.meta.staff_reply], s)
  }
})

test('las constantes historicas derivan de la maquina', () => {
  assert.deepEqual(ALL_TICKET_STATUSES, ALL)
  assert.deepEqual(STAFF_TICKET_STATUSES, [...settableStatuses])
  assert.deepEqual(FINAL_TICKET_STATUSES, [...finalStatuses])
  assert.deepEqual([...DEFAULT_ACTIVE_STATUSES], ['pending', 'open', 'processing', 'priority', 'error'])
  for (const s of ALL) {
    assert.equal(isFinal(s), FINALS.includes(s), s)
    assert.equal(isFinalStatus(s), FINALS.includes(s), s)
  }
  assert.equal(isFinal('new'), false)
})

// --- matriz estado x evento de lectura ---

test('owner_message: el dueno solo escribe en los no finales', () => {
  for (const s of ALL) {
    const decision = canTicketEvent('owner_message', ticket(s), client)
    assert.equal(decision.ok, !FINALS.includes(s), s)
    if (!decision.ok) assert.equal(decision.code, 'TICKET_CLOSED')
  }
})

test('staff_reply: pending pasa a open, el resto no cambia', () => {
  for (const s of ALL) assert.equal(staffReplyTarget(s), s === 'pending' ? 'open' : s)
  const denied = canTicketEvent('staff_reply', ticket('pending'), admin)
  assert.deepEqual(denied, { ok: false, code: 'NOT_STAFF_REPLY' })
})

test('set_status: staff, estado asignable; pending, un cliente o un agente ajeno se niegan', () => {
  for (const s of ALL) {
    const d = canTicketEvent('set_status', ticket('open'), admin, { status: s })
    assert.equal(d.ok, s !== 'pending', s)
    if (d.ok) assert.equal(d.target, s)
    else assert.equal(d.code, 'INVALID_STATUS')
  }
  assert.deepEqual(canTicketEvent('set_status', ticket('open'), client, { status: 'closed' }), { ok: false, code: 'FORBIDDEN' })
  assert.deepEqual(
    canTicketEvent('set_status', ticket('open', 'otro'), agent, { status: 'closed' }),
    { ok: false, code: 'NOT_FOUND' },
  )
  assert.equal(canTicketEvent('set_status', ticket('open', 'g1'), agent, { status: 'closed' }).ok, true)
  assert.equal(canTicketEvent('set_status', ticket('open', null), agent, { status: 'closed' }).ok, true)
})

test('nextStatuses: los asignables sin repetir el actual', () => {
  assert.deepEqual(nextStatuses(ticket('open'), admin), ['processing', 'priority', 'error', 'refund', 'resolved', 'closed'])
  assert.deepEqual(nextStatuses(ticket('pending'), admin), [...settableStatuses])
  assert.deepEqual(nextStatuses(ticket('closed'), admin), ['open', 'processing', 'priority', 'error', 'refund', 'resolved'])
  assert.deepEqual(nextStatuses(ticket('open'), client), [])
  assert.deepEqual(nextStatuses(ticket('open', 'otro'), agent), [])
})

test('staff_assign: un agente solo se asigna a si mismo', () => {
  assert.equal(canTicketEvent('staff_assign', ticket('open'), agent, { agent_id: 'g1' }).ok, true)
  assert.deepEqual(canTicketEvent('staff_assign', ticket('open'), agent, { agent_id: 'x' }), { ok: false, code: 'FORBIDDEN' })
  assert.equal(canTicketEvent('staff_assign', ticket('open'), admin, { agent_id: 'x' }).ok, true)
})

test('staff_assign: mismas reglas que /assign (final, dueno, ya asignado)', () => {
  const t = (status: TicketStatus, agent: string | null, client: string | null) => ({ status, agent_id: agent, client_id: client })
  assert.deepEqual(canTicketEvent('staff_assign', t('closed', null, 'c1'), admin, { agent_id: 'x' }), { ok: false, code: 'TICKET_FINAL' })
  assert.deepEqual(canTicketEvent('staff_assign', t('open', null, 'x'), admin, { agent_id: 'x' }), { ok: false, code: 'IS_TICKET_OWNER' })
  assert.deepEqual(canTicketEvent('staff_assign', t('open', 'x', 'c1'), admin, { agent_id: 'x' }), { ok: false, code: 'ALREADY_ASSIGNED' })
  assert.deepEqual(canTicketEvent('staff_assign', t('closed', null, 'x'), admin, { agent_id: 'x' }), { ok: false, code: 'IS_TICKET_OWNER' })
  assert.equal(canTicketEvent('staff_assign', t('open', 'y', 'c1'), admin, { agent_id: 'x' }).ok, true)
})

test('asignar y desasignar no estan disponibles en los finales', () => {
  for (const s of ALL) {
    assert.equal(stateAllowsAssign(s), !FINALS.includes(s), s)
    assert.equal(stateAllowsUnassign(s), !FINALS.includes(s), s)
  }
  assert.deepEqual(canTicketEvent('assign', ticket('closed'), admin), { ok: false, code: 'TICKET_FINAL' })
  assert.deepEqual(canTicketEvent('unassign', ticket('closed', 'g1'), admin), { ok: false, code: 'TICKET_FINAL' })
  assert.deepEqual(canTicketEvent('unassign', ticket('open', null), admin), { ok: false, code: 'NOT_ASSIGNED' })
  assert.deepEqual(canTicketEvent('unassign', ticket('open', 'otro'), agent), { ok: false, code: 'NOT_FOUND' })
  assert.equal(canTicketEvent('unassign', ticket('open', 'g1'), agent).ok, true)
  assert.equal(canTicketEvent('unassign', ticket('open', 'otro'), admin).ok, true)
})

test('assignmentAction sigue la maquina en cada estado', () => {
  for (const s of ALL) {
    const finalState = FINALS.includes(s)
    assert.equal(assignmentAction({ status: s, agent_id: null }, 'a1', 'admin'), finalState ? 'none' : 'assign', s)
    assert.equal(assignmentAction({ status: s, agent_id: 'g1' }, 'a1', 'admin'), finalState ? 'none' : 'unassign', s)
    assert.equal(assignmentAction({ status: s, agent_id: 'g1' }, 'g1', 'agent'), finalState ? 'none' : 'unassign', s)
    assert.equal(assignmentAction({ status: s, agent_id: 'g1' }, 'g2', 'agent'), 'none', s)
    assert.equal(assignmentAction({ status: s, agent_id: null }, 'c1', 'client'), 'none', s)
    assert.equal(assignmentAction({ status: s, agent_id: null }, 'a1', null), 'none', s)
  }
})

test('create: el estado inicial es new y crear lleva a pending', () => {
  assert.equal(ticketMachine.initial, 'new')
  const ctx = { role: 'client' as const, actorId: 'c1', exists: false, clientId: null, agentId: null, isStaffReply: false }
  assert.deepEqual(ticketMachine.fire('new', 'create', ctx), { ok: true, target: 'pending' })
  assert.deepEqual(ticketMachine.fire('open', 'create', ctx), { ok: false, code: 'NO_TRANSITION' })
})
