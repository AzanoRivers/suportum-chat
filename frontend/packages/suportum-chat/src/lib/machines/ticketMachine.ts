// Maquina del ciclo de vida de un ticket, construida desde el contrato que genera el backend
// (ticketMachine.contract.json, via `python -m app.core.machines.export_contract`; no se edita a mano).
// Pura: sin React, stores ni red. Es la unica fuente de estados, finales, asignables y activos del frontend.
//
// El contrato solo trae los NOMBRES de las guardas. Aqui se implementan las que se pueden decidir con lo que el
// cliente sabe (rol, usuario, estado, agente del ticket). Las que dependen de datos del servidor (bloqueos,
// limite de chats, la cuenta destino de una asignacion) pasan: el servidor decide al ejecutar.
import contract from './ticketMachine.contract.json' with { type: 'json' }
import { createMachineFromTable, type Decision, type GuardCheck, type Machine } from './engine.ts'
import type { TicketStatus } from '../ticketStatuses.ts'

/** `new` es el "todavia no existe" de la maquina: origen de la creacion, nunca un estado guardado. */
export type TicketState = 'new' | TicketStatus
export type TicketEvent =
  | 'precheck_create' | 'create' | 'staff_reply' | 'owner_message' | 'manage'
  | 'set_status' | 'staff_assign' | 'assign' | 'unassign'
export type TicketRole = 'client' | 'agent' | 'admin'

/** Lo que las guardas leen. Todo es dato ya conocido: las guardas no hacen IO. */
export interface TicketContext {
  role: TicketRole
  actorId: string
  exists: boolean
  clientId: string | null
  agentId: string | null
  isStaffReply: boolean
}

export interface TicketPayload {
  /** Destino de `set_status`. */
  status?: string
  /** Cuenta a la que se asigna con `staff_assign`. */
  agent_id?: string | null
}

type TicketMachine = Machine<TicketState, TicketEvent, TicketContext, TicketPayload>

const STAFF_ROLES: readonly TicketRole[] = ['admin', 'agent']
const isStaffRole = (role: TicketRole): boolean => STAFF_ROLES.includes(role)

// Codigos y orden de las guardas: igual que backend/app/core/machines/ticket_machine.py.
const GUARDS: Record<string, GuardCheck<TicketContext, TicketPayload>> = {
  is_staff_reply: (ctx) => (ctx.isStaffReply ? null : 'NOT_STAFF_REPLY'),
  owner_cannot_write_when_final: (ctx) => (ctx.clientId !== null && ctx.actorId === ctx.clientId ? 'TICKET_CLOSED' : null),
  is_staff: (ctx) => (isStaffRole(ctx.role) ? null : 'FORBIDDEN'),
  is_admin: (ctx) => (ctx.role === 'admin' ? null : 'FORBIDDEN'),
  exists: (ctx) => (ctx.exists ? null : 'NOT_FOUND'),
  // Un agente no ve los tickets de otro agente (salvo los suyos como dueno).
  visible_to_actor: (ctx) => {
    const hidden = ctx.role === 'agent' && ctx.agentId !== null && ctx.agentId !== ctx.actorId && ctx.clientId !== ctx.actorId
    return hidden ? 'NOT_FOUND' : null
  },
  status_is_settable: (_ctx, payload) => {
    const settable = contract.meta.settable as readonly string[]
    return payload?.status !== undefined && settable.includes(payload.status) ? null : 'INVALID_STATUS'
  },
  agent_assigns_self: (ctx, payload) => (ctx.role === 'agent' && payload?.agent_id !== ctx.actorId ? 'FORBIDDEN' : null),
  // Con staff_assign el payload trae la cuenta destino: el dueno no se asigna a su propio ticket ni se repite al agente actual.
  target_not_owner: (ctx, payload) => (payload?.agent_id != null && payload.agent_id === ctx.clientId ? 'IS_TICKET_OWNER' : null),
  ticket_is_final: () => 'TICKET_FINAL',
  not_already_assigned: (ctx, payload) => (payload?.agent_id != null && payload.agent_id === ctx.agentId ? 'ALREADY_ASSIGNED' : null),
  is_assigned: (ctx) => (ctx.agentId !== null ? null : 'NOT_ASSIGNED'),
  assignee_or_admin: (ctx) => (ctx.role === 'agent' && ctx.agentId !== ctx.actorId ? 'FORBIDDEN' : null),
}

/** Dependen de datos que solo tiene el servidor: aqui pasan y el servidor decide al ejecutar. */
export const SERVER_ONLY_GUARDS: readonly string[] = [
  'not_banned', 'under_limit', 'has_target', 'target_is_valid_account', 'target_is_staff', 'target_is_active',
  'target_not_banned',
]

export const GUARD_NAMES: readonly string[] = Object.keys(GUARDS)

export const ticketMachine: TicketMachine = createMachineFromTable<TicketState, TicketEvent, TicketContext, TicketPayload>(
  contract,
  {
    guards: GUARDS,
    serverGuards: SERVER_ONLY_GUARDS,
    targets: { _status_from_payload: (_ctx, payload) => (payload?.status ?? '') as TicketState },
  },
)

// ---------------------------------------------------------------------------
// Consultas derivadas de la maquina (reemplazan las constantes sueltas)
// ---------------------------------------------------------------------------

// Contextos de sonda: preguntan a la maquina que puede hacer el staff sin repetir las reglas aqui.
const PROBE_ADMIN: TicketContext = {
  role: 'admin', actorId: 'probe-admin', exists: true, clientId: 'probe-owner', agentId: null, isStaffReply: false,
}
const PROBE_OWNER: TicketContext = {
  role: 'client', actorId: 'probe-owner', exists: true, clientId: 'probe-owner', agentId: null, isStaffReply: false,
}

/** Estados de un ticket que existe (sin `new`), en el orden del contrato. */
export const statuses: readonly TicketStatus[] = ticketMachine.stateNames.filter((s): s is TicketStatus => s !== 'new')

export function isFinal(status: string): boolean {
  return status !== 'new' && ticketMachine.isFinal(status)
}

export const finalStatuses: readonly TicketStatus[] = statuses.filter(isFinal)

/** No finales (cuentan entre los chats activos y se listan por defecto). */
export const activeStatuses: readonly TicketStatus[] = statuses.filter((s) => !isFinal(s))

/** Estados que el staff puede fijar: los que la maquina deja alcanzar con `set_status`. */
export const settableStatuses: readonly TicketStatus[] = statuses.filter(
  (s) => ticketMachine.fire('open', 'set_status', PROBE_ADMIN, { status: s }).ok,
)

/** Orden de presentacion de los estados asignables. */
export const order: readonly TicketStatus[] = settableStatuses

/** True si el dueno puede escribir en un ticket en ese estado. */
export function ownerCanWrite(status: string): boolean {
  return ticketMachine.fire(status, 'owner_message', PROBE_OWNER).ok
}

/** Estado al que lleva una respuesta del staff (pending pasa a open, el resto queda igual). */
export function staffReplyTarget(status: string): string {
  const decision = ticketMachine.fire(status, 'staff_reply', { ...PROBE_ADMIN, isStaffReply: true })
  return decision.ok ? decision.target : status
}

/** El estado deja asignar el ticket (los finales no). Lo decide el evento `assign` con una sonda de admin. */
export function stateAllowsAssign(status: string): boolean {
  return ticketMachine.fire(status, 'assign', PROBE_ADMIN).ok
}

/** El estado deja desasignar el ticket (los finales no). */
export function stateAllowsUnassign(status: string): boolean {
  return ticketMachine.fire(status, 'unassign', { ...PROBE_ADMIN, agentId: 'probe-agent' }).ok
}

// ---------------------------------------------------------------------------
// Evaluacion de eventos del staff con un contexto simple
// ---------------------------------------------------------------------------

export interface TicketLike {
  status: TicketStatus
  agent_id: string | null
  client_id?: string | null
}

export interface TicketActor {
  id: string | null
  role: TicketRole | null
}

export function contextFor(ticket: TicketLike, actor: TicketActor): TicketContext {
  return {
    role: actor.role ?? 'client',
    actorId: actor.id ?? '',
    exists: true,
    clientId: ticket.client_id ?? null,
    agentId: ticket.agent_id,
    isStaffReply: false,
  }
}

/** Decide un evento sobre un ticket para un actor (con lo que el cliente sabe; el servidor tiene la ultima palabra). */
export function canTicketEvent(
  event: TicketEvent,
  ticket: TicketLike,
  actor: TicketActor,
  payload?: TicketPayload,
): Decision<TicketState> {
  return ticketMachine.can(ticket.status, event, contextFor(ticket, actor), payload)
}

/** Estados a los que el actor puede llevar el ticket: los asignables que la maquina permite, sin repetir el actual. */
export function nextStatuses(ticket: TicketLike, actor: TicketActor): TicketStatus[] {
  return settableStatuses.filter(
    (s) => s !== ticket.status && canTicketEvent('set_status', ticket, actor, { status: s }).ok,
  )
}
