// Comandos de chat (/comando texto). Aqui solo vive el catalogo para las sugerencias
// de la UI: la ejecucion y la autorizacion real ocurren en el servidor (message:send),
// asi que un cliente que escriba "/test algo" sin ser admin envia ese texto literal.
// Para sumar un comando: declararlo aqui (con sus textos i18n) y en el backend
// (app/core/chat_commands.py).

import { STAFF_TICKET_STATUSES, type TicketStatus } from '../store/ticketStore'

export interface ChatCommandDef {
  name: string
  descriptionKey: string
  argHintKey: string
  adminOnly: boolean
  /** Valores validos del argumento: al escribirlo se sugieren como ayuda. */
  argChoices?: TicketStatus[]
  /** Solo tiene sentido dentro de un chat de Soporte (sala ticket:{id}). */
  supportOnly?: boolean
}

export const CHAT_COMMANDS: ChatCommandDef[] = [
  { name: 'test', descriptionKey: 'chat.commandTestDesc', argHintKey: 'chat.commandArgMessage', adminOnly: true },
  { name: 'testadmin', descriptionKey: 'chat.commandTestAdminDesc', argHintKey: 'chat.commandArgMessage', adminOnly: true },
  { name: 'testnotify', descriptionKey: 'chat.commandTestNotifyDesc', argHintKey: 'chat.commandArgDelayedMessage', adminOnly: true },
  { name: 'testnotifyadmin', descriptionKey: 'chat.commandTestNotifyAdminDesc', argHintKey: 'chat.commandArgDelayedMessage', adminOnly: true },
  {
    name: 'changestatus',
    descriptionKey: 'chat.commandChangeStatusDesc',
    argHintKey: 'chat.commandArgStatus',
    adminOnly: true,
    argChoices: STAFF_TICKET_STATUSES,
    supportOnly: true,
  },
]

export function getAvailableCommands(role: string | null, roomId?: string): ChatCommandDef[] {
  const inSupportChat = roomId?.startsWith('ticket:') ?? false
  return CHAT_COMMANDS.filter((c) => (!c.adminOnly || role === 'admin') && (!c.supportOnly || inSupportChat))
}

// "/nombre texto" mientras se teclea el argumento (aun una sola palabra), o null.
export function getArgQuery(value: string): { name: string; query: string } | null {
  const match = /^\/(\S+) (\S*)$/.exec(value)
  return match ? { name: match[1].toLowerCase(), query: match[2].toLowerCase() } : null
}

// Texto escrito tras la "/" mientras se teclea el nombre del comando (aun sin espacio),
// o null si el input no esta en ese estado.
export function getCommandQuery(value: string): string | null {
  const match = /^\/(\S*)$/.exec(value)
  return match ? match[1].toLowerCase() : null
}

export function filterCommands(commands: ChatCommandDef[], query: string): ChatCommandDef[] {
  return commands.filter((c) => c.name.startsWith(query))
}

// "/test" a secas: es un comando conocido pero sin texto que enviar.
export function isBareCommand(commands: ChatCommandDef[], value: string): boolean {
  const match = /^\/(\S+)$/.exec(value.trim())
  return !!match && commands.some((c) => c.name === match[1].toLowerCase())
}
