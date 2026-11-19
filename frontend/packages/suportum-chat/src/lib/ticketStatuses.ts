// Estados de ticket y su clasificacion (puro, sin React ni red: lo importan el store y las pruebas con node).
// Todo se deriva de la maquina del ticket (lib/machines/ticketMachine.ts, contrato del backend): aqui solo vive el
// tipo y los nombres historicos de las listas, para no cambiar los imports existentes.
// pending y open los asigna el servidor solos (sin/con respuesta del staff); el resto los marca el staff.
// resolved, closed y refund son finales: el dueno ya no puede escribir y el chat deja de contar entre sus chats activos.
import {
  finalStatuses, isFinal, settableStatuses, statuses,
} from './machines/ticketMachine.ts'

export type TicketStatus =
  | 'pending'
  | 'open'
  | 'processing'
  | 'priority'
  | 'error'
  | 'refund'
  | 'resolved'
  | 'closed'

export const FINAL_TICKET_STATUSES: TicketStatus[] = [...finalStatuses]

export const STAFF_TICKET_STATUSES: TicketStatus[] = [...settableStatuses]

export const ALL_TICKET_STATUSES: TicketStatus[] = [...statuses]

export function isFinalStatus(status: TicketStatus): boolean {
  return isFinal(status)
}
