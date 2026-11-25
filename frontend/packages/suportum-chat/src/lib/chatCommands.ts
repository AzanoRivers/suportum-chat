// Comandos de chat (/comando texto). Aqui solo vive el catalogo para las sugerencias
// de la UI: la ejecucion y la autorizacion real ocurren en el servidor (message:send),
// asi que un cliente que escriba "/test algo" sin ser admin envia ese texto literal.
// Para sumar un comando: declararlo aqui (con sus textos i18n y la lista de sus argumentos) y en el
// backend (app/core/chat_commands.py). Los argumentos (`args`) no solo arman la ayuda: tambien dicen de
// que color se pinta cada trozo al escribirlo (la convencion esta en lib/commandTokens.ts).

import { STAFF_TICKET_STATUSES, type TicketStatus } from './ticketStatuses.ts'
import type { CommandArg } from './commandTokens.ts'
import { ASSIGN_COMMAND } from './assignees.ts'

export type { ArgKind, CommandArg, CommandToken } from './commandTokens.ts'
export { tokenizeCommandInput } from './commandTokens.ts'

export interface ChatCommandDef {
  name: string
  descriptionKey: string
  /** Argumentos en el orden en que se escriben: ayuda ("<usuario> [dias] <motivo>") y colores. */
  args: CommandArg[]
  adminOnly: boolean
  /** Valores validos del argumento: al escribirlo se sugieren como ayuda. */
  argChoices?: TicketStatus[]
  /** Solo tiene sentido dentro de un chat de Soporte (sala ticket:{id}). */
  supportOnly?: boolean
  /** Admin y agent (el servidor: `staff_only`). Un client que lo escribe lo envia como texto. */
  staffOnly?: boolean
  /** Solo tiene sentido dentro de un chat directo (sala direct:{a}:{b}). */
  directOnly?: boolean
  /** En un chat directo, el primer argumento (<usuario>) debe ser la OTRA persona del chat: se sugiere su nombre. */
  participantArg?: boolean
}

// Espera maxima de un comando diferido (backend: MAX_DELAY_SECONDS en app/core/chat_commands.py).
export const MAX_DELAY_SECONDS = 300

// Argumentos reutilizables. El `kind` decide el color (ver lib/commandTokens.ts).
const ARG_MESSAGE: CommandArg = { kind: 'message', labelKey: 'chat.argMessage', rest: true }
// Mensaje de un comando diferido: sin texto el servidor envia lo escrito como mensaje normal.
const ARG_DELAYED_MESSAGE: CommandArg = { ...ARG_MESSAGE, needsText: true }
// Segundos de un comando diferido: el servidor exige un entero de 0 a MAX_DELAY_SECONDS, si no envia el texto tal cual.
const ARG_SECONDS: CommandArg = { kind: 'time', labelKey: 'chat.argSeconds', numeric: 'required', max: MAX_DELAY_SECONDS }
const ARG_USER: CommandArg = { kind: 'target', labelKey: 'chat.argUser' }
// Dias opcionales de /ban: si lo escrito no es un entero, son parte del motivo.
const ARG_DAYS: CommandArg = { kind: 'time', labelKey: 'chat.argDays', numeric: 'optional' }
const ARG_REASON: CommandArg = { kind: 'reason', labelKey: 'chat.argReason', rest: true }
const ARG_STATUS: CommandArg = { kind: 'choice', labelKey: 'chat.argStatus' }

export const CHAT_COMMANDS: ChatCommandDef[] = [
  { name: 'test', descriptionKey: 'chat.commandTestDesc', args: [ARG_MESSAGE], adminOnly: true },
  { name: 'testadmin', descriptionKey: 'chat.commandTestAdminDesc', args: [ARG_MESSAGE], adminOnly: true },
  { name: 'testnotify', descriptionKey: 'chat.commandTestNotifyDesc', args: [ARG_SECONDS, ARG_DELAYED_MESSAGE], adminOnly: true },
  { name: 'testnotifyadmin', descriptionKey: 'chat.commandTestNotifyAdminDesc', args: [ARG_SECONDS, ARG_DELAYED_MESSAGE], adminOnly: true },
  {
    name: 'changestatus',
    descriptionKey: 'chat.commandChangeStatusDesc',
    args: [ARG_STATUS],
    adminOnly: true,
    argChoices: STAFF_TICKET_STATUSES,
    supportOnly: true,
  },
  ASSIGN_COMMAND,
  {
    name: 'ban',
    descriptionKey: 'chat.commandBanDesc',
    args: [ARG_USER, ARG_DAYS, ARG_REASON],
    adminOnly: true,
    participantArg: true,
  },
  { name: 'unban', descriptionKey: 'chat.commandUnbanDesc', args: [ARG_USER], adminOnly: true, participantArg: true },
  // Solo en chats directos y para el staff (admin y agent). Sin argumentos: el servidor rechaza texto de mas (INVALID_ARGS).
  { name: 'close', descriptionKey: 'chat.commandCloseDesc', args: [], adminOnly: false, staffOnly: true, directOnly: true },
  { name: 'reopen', descriptionKey: 'chat.commandReopenDesc', args: [], adminOnly: false, staffOnly: true, directOnly: true },
]

/** Ayuda de los argumentos como trozos con su tipo (para pintarla con los mismos colores que el campo). */
export function commandArgParts(def: ChatCommandDef, t: (key: string) => string): { text: string; kind: CommandArg['kind'] }[] {
  return def.args.map((a) => ({ text: t(a.labelKey), kind: a.kind }))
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

// "/test" a secas: es un comando conocido pero sin texto que enviar. Los comandos sin argumentos ("/close") no
// cuentan: a secas YA estan completos.
export function isBareCommand(commands: ChatCommandDef[], value: string): boolean {
  const match = /^\/(\S+)$/.exec(value.trim())
  return !!match && commands.some((c) => c.name === match[1].toLowerCase() && c.args.length > 0)
}

// "/close" o "/close ": un comando sin argumentos, completo y listo para enviar.
export function isCompleteNoArgCommand(commands: readonly ChatCommandDef[], value: string): boolean {
  const match = /^\s*\/(\S+)\s*$/.exec(value)
  return !!match && commands.some((c) => c.name === match[1].toLowerCase() && c.args.length === 0)
}

// "/ban ana": nombre del otro participante que se sugiere como primer argumento (solo en un chat directo).
// Devuelve null si no hay nada que sugerir: otro comando, sala distinta, o el nombre ya esta completo.
export function participantSuggestion(
  commands: readonly ChatCommandDef[],
  value: string,
  roomId: string | null,
  peer: string | null,
): { command: ChatCommandDef; username: string } | null {
  if (!peer || !roomId?.startsWith('direct:')) return null
  const ctx = getArgQuery(value)
  if (!ctx) return null
  const command = commands.find((c) => c.name === ctx.name && c.participantArg)
  if (!command) return null
  const name = peer.toLowerCase()
  return name.startsWith(ctx.query) && name !== ctx.query ? { command, username: peer } : null
}
