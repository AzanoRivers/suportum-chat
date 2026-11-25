// Acciones disponibles sobre un chat del Buzon, decididas por la maquina de directos (lib/machines/directMachine.ts).
// Funciones puras: el backend sigue siendo la autoridad (FORBIDDEN, DIRECT_CLOSED), esto solo evita ofrecer lo que fallaria.
import { canClose, canDelete, canOpen, canReopen, canSeeApp } from './machines/directMachine.ts'

export type InboxAction = 'close' | 'reopen' | 'delete'

export interface InboxActionContext {
  viewerRole: string | null | undefined
  status: string
}

/**
 * Acciones permitidas, en el orden en que se muestran. El staff cierra un chat abierto o reabre uno cerrado; cualquier
 * participante puede borrarlo (ocultarlo para si). Un client solo ve borrar.
 */
export function getInboxActions(ctx: InboxActionContext): InboxAction[] {
  const actions: InboxAction[] = []
  if (canClose({ role: ctx.viewerRole, chatStatus: ctx.status }).ok) actions.push('close')
  if (canReopen({ role: ctx.viewerRole, chatStatus: ctx.status }).ok) actions.push('reopen')
  if (canDelete({ chatStatus: ctx.status }).ok) actions.push('delete')
  return actions
}

/**
 * Se ofrece "Iniciar chat directo"? Solo si el rol ve el Buzon y la maquina deja abrir chats (solo admin y agent).
 * Un client, un rol desconocido o sin sesion nunca lo ve. El servidor sigue siendo la autoridad (403 FORBIDDEN).
 */
export function canStartChat(role: string | null | undefined): boolean {
  return canSeeApp(role, 'inbox') && canOpen({ role }).ok
}
