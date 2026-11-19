// Reglas puras de las acciones del ticket para el staff (sin React ni red). Las decide la maquina del ticket
// (lib/machines/ticketMachine.ts): este modulo solo las traduce a lo que muestra el panel de acciones.
import { canTicketEvent, stateAllowsAssign, type TicketActor } from './machines/ticketMachine.ts'
import type { TicketStatus } from './ticketStatuses.ts'

export type AssignmentAction = 'assign' | 'unassign' | 'none'

interface AssignmentTicket {
  status: TicketStatus
  agent_id: string | null
  client_id?: string | null
}

/**
 * Que boton de asignacion corresponde:
 * - cliente o sin rol: ninguno.
 * - ticket en estado final: ninguno (el servidor tambien lo rechaza).
 * - sin agente: staff puede asignarse.
 * - con agente: solo el admin o el propio agente asignado pueden desasignar.
 */
export function assignmentAction(
  ticket: AssignmentTicket,
  userId: string | null,
  role: 'client' | 'agent' | 'admin' | null,
): AssignmentAction {
  if (role !== 'agent' && role !== 'admin') return 'none'
  const actor: TicketActor = { id: userId, role }
  if (!ticket.agent_id) {
    // Asignarse es el evento staff_assign; los estados finales no admiten asignar (evento assign de la maquina).
    if (!userId || !stateAllowsAssign(ticket.status)) return 'none'
    return canTicketEvent('staff_assign', ticket, actor, { agent_id: userId }).ok ? 'assign' : 'none'
  }
  return canTicketEvent('unassign', ticket, actor).ok ? 'unassign' : 'none'
}

/** Codigos de error de asignar y desasignar que tienen texto propio (errors.<codigo>); el resto cae en el generico. */
const ACTION_ERROR_CODES = [
  'NOT_ASSIGNED', 'FORBIDDEN', 'TICKET_FINAL', 'NOT_FOUND', 'USER_BANNED',
  'TARGET_BANNED', 'IS_TICKET_OWNER', 'ALREADY_ASSIGNED',
  'TICKET_CHANGED', 'USER_NOT_FOUND',
] as const

export function actionErrorKey(code: string): string {
  return (ACTION_ERROR_CODES as readonly string[]).includes(code) ? `errors.${code}` : 'errors.INTERNAL_ERROR'
}
