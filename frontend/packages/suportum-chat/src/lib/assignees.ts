// Logica pura de /assign (sin React, sin stores, sin red): sirve a la UI y se prueba con node.
// El servidor es quien valida y ejecuta el comando (app/core/chat_commands.py); aqui solo se ofrece la lista de
// a quien se puede asignar, que sale de GET /api/v1/tickets/assignees.

import type { ChatCommandDef } from './chatCommands'
import type { CommandArg } from './commandTokens'

export type AssigneesStatus = 'idle' | 'loading' | 'error' | 'ready'

export interface Assignee {
  id: string
  username: string
  role: 'admin' | 'agent'
}

// Argumento <usuario>: mismo tipo (y por tanto mismo color) que el de /ban y /unban.
const ARG_ASSIGN_USER: CommandArg = { kind: 'target', labelKey: 'chat.argUser' }

/** /assign <usuario>: solo admin y solo dentro de un chat de Soporte (sala ticket:). */
export const ASSIGN_COMMAND: ChatCommandDef = {
  name: 'assign',
  descriptionKey: 'chat.commandAssignDesc',
  args: [ARG_ASSIGN_USER],
  adminOnly: true,
  supportOnly: true,
}

/**
 * Texto escrito tras "/assign " mientras se teclea el usuario (aun una sola palabra), o null si el campo no esta en
 * ese estado: sin el espacio, con otro comando o con mas de una palabra. Conserva las mayusculas como se escribieron.
 */
export function parseAssignQuery(value: string): string | null {
  const match = /^\/assign (\S*)$/i.exec(value)
  return match ? match[1] : null
}

/**
 * Asignables que coinciden con `query` (sin distinguir mayusculas), por nombre de usuario: primero los que empiezan
 * con el texto y despues los que lo contienen. Dentro de cada grupo se respeta el orden recibido. No muta la lista.
 */
export function filterAssignees(list: readonly Assignee[], query: string): Assignee[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...list]
  const prefix: Assignee[] = []
  const contains: Assignee[] = []
  for (const a of list) {
    const name = a.username.toLowerCase()
    if (name.startsWith(needle)) prefix.push(a)
    else if (name.includes(needle)) contains.push(a)
  }
  return [...prefix, ...contains]
}

/** El texto ya es el nombre completo de alguien: no se vuelve a sugerir, Enter envia el comando. */
export function isExactAssignee(list: readonly Assignee[], query: string): boolean {
  const needle = query.trim().toLowerCase()
  return needle !== '' && list.some((a) => a.username.toLowerCase() === needle)
}

/**
 * Visibilidad de un comando segun rol y tipo de sala (la usa getAvailableCommands, aislada para poder probarla).
 * `adminOnly`: solo admin. `staffOnly`: admin y agent. `supportOnly`: solo sala ticket:. `directOnly`: solo sala direct:.
 */
export function isCommandAvailable(
  def: Pick<ChatCommandDef, 'adminOnly' | 'supportOnly'> & Partial<Pick<ChatCommandDef, 'staffOnly' | 'directOnly'>>,
  role: string | null,
  roomId?: string,
): boolean {
  const inSupportChat = roomId?.startsWith('ticket:') ?? false
  const inDirectChat = roomId?.startsWith('direct:') ?? false
  const isStaff = role === 'admin' || role === 'agent'
  return (!def.adminOnly || role === 'admin')
    && (!def.staffOnly || isStaff)
    && (!def.supportOnly || inSupportChat)
    && (!def.directOnly || inDirectChat)
}

export type AssignMessageType = 'error' | 'warning' | 'info' | 'success'

export interface AssignResultLike {
  ok: boolean
  code?: string
  user?: string
}

// Un texto por codigo conocido. `withUser` es true cuando el texto lleva {user}: si el servidor no manda el
// usuario se usa la clave "<key>NoUser" (sin marcador), asi nunca queda un hueco, comillas ni espacios vacios.
const ASSIGN_MESSAGES: Record<string, { type: AssignMessageType; key: string; withUser: boolean }> = {
  NOT_A_SUPPORT_CHAT: { type: 'warning', key: 'chat.commandNotInSupport', withUser: false },
  TICKET_NOT_FOUND: { type: 'error', key: 'chat.assignTicketNotFound', withUser: false },
  INVALID_ARGS: { type: 'error', key: 'chat.assignUsage', withUser: false },
  USER_NOT_FOUND: { type: 'error', key: 'chat.assignUserNotFound', withUser: false },
  AMBIGUOUS_USER: { type: 'warning', key: 'chat.assignAmbiguousUser', withUser: false },
  NOT_STAFF: { type: 'warning', key: 'chat.assignNotStaff', withUser: true },
  USER_INACTIVE: { type: 'warning', key: 'chat.assignUserInactive', withUser: true },
  TARGET_BANNED: { type: 'warning', key: 'chat.assignTargetBanned', withUser: true },
  IS_TICKET_OWNER: { type: 'warning', key: 'chat.assignIsOwner', withUser: true },
  TICKET_FINAL: { type: 'warning', key: 'chat.assignTicketFinal', withUser: false },
  ALREADY_ASSIGNED: { type: 'warning', key: 'chat.assignAlreadyAssigned', withUser: true },
  FORBIDDEN: { type: 'error', key: 'chat.assignForbidden', withUser: false },
}

/** Mensaje de la respuesta del servidor a /assign. Pura: recibe `t` y nunca deja marcadores sin rellenar. */
export function assignResultMessage(
  result: AssignResultLike,
  t: (key: string) => string,
): { type: AssignMessageType; message: string } {
  const user = result.user?.trim() ?? ''
  const pick = (key: string, withUser: boolean): string => {
    if (!withUser) return t(key)
    return user ? t(key).replace('{user}', user) : t(`${key}NoUser`)
  }
  if (result.ok) return { type: 'success', message: pick('chat.assignDone', true) }
  const known = result.code ? ASSIGN_MESSAGES[result.code] : undefined
  if (known) return { type: known.type, message: pick(known.key, known.withUser) }
  return { type: 'error', message: t('chat.commandFailed') }
}
