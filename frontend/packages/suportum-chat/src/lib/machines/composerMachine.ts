// Maquina del compositor (el campo de texto del chat). Pura: sin React, stores ni red (el hook
// hooks/useComposerMachine.ts es quien la conecta a React). Concentra lo que antes eran condiciones sueltas en
// MessageInput y ChatPanel: que comandos hay disponibles, en que modo esta el texto, que tooltip se muestra y
// cuando se bloquea el envio.
//
// Modos (derivados del texto, el rol y la sala; el servidor sigue siendo quien valida y ejecuta):
//   idle           texto normal (o un "/algo" que esta persona no puede ejecutar: el servidor lo envia literal)
//   command_name   escribiendo "/xx": sugerencias de comandos
//   command_args   comando reconocido con sus argumentos a medias (colores, valores validos de /changestatus)
//   assignee_pick  "/assign <texto>": tooltip de asignables
//   ready          comando completo (o /assign con un usuario exacto): Enter lo envia
//
// Eventos: text_changed, text_appended, suggestion_selected, context_changed (cambio de sala o rol: carga el borrador de esa sala),
// assignees_changed (la lista de asignables), send_result (respuesta del envio), attachment_changed,
// emoji_toggled y tooltip_dismissed.
import {
  filterAssignees, isCommandAvailable, isExactAssignee, parseAssignQuery,
  type Assignee, type AssigneesStatus,
} from '../assignees.ts'
import {
  CHAT_COMMANDS, filterCommands, getArgQuery, getCommandQuery, isBareCommand, isCompleteNoArgCommand,
  participantSuggestion, tokenizeCommandInput,
  type ChatCommandDef, type CommandToken,
} from '../chatCommands.ts'
import type { TicketStatus } from '../ticketStatuses.ts'
import { ANY, STAY, computed, createMachine, guard, type Machine } from './engine.ts'

export type ComposerMode = 'idle' | 'command_name' | 'command_args' | 'assignee_pick' | 'ready'
export type ComposerEventName =
  | 'text_changed' | 'text_appended' | 'suggestion_selected' | 'context_changed' | 'assignees_changed'
  | 'send_result' | 'attachment_changed' | 'emoji_toggled' | 'tooltip_dismissed'

/** Lista de asignables tal como la ve el campo (solo existe donde /assign esta disponible). */
export interface AssigneeEnv {
  status: AssigneesStatus
  list: readonly Assignee[]
}

export interface ComposerState {
  mode: ComposerMode
  value: string
  /** Sala a la que pertenece el texto (clave del borrador), o null si no se indico. */
  roomId: string | null
  /** Comandos que esta persona puede ejecutar en esta sala (vacio: no hay comandos ni sugerencias). */
  commands: readonly ChatCommandDef[]
  assignees: AssigneeEnv | null
  /** En un chat directo, el username de la otra persona (se sugiere como primer argumento de /ban y /unban). */
  peer: string | null
  /** Hay una imagen adjunta: sin sugerencias ni colores de comandos. */
  hasFile: boolean
  /** El selector de emojis esta abierto: sin sugerencias. */
  emojiOpen: boolean
  /** La persona cerro el tooltip con Escape (vuelve al escribir o elegir algo). */
  dismissed: boolean
}

export type ComposerEvent =
  | { type: 'text_changed'; value: string }
  | { type: 'text_appended'; text: string }
  | { type: 'suggestion_selected'; value: string }
  | { type: 'context_changed'; commands: readonly ChatCommandDef[]; roomId?: string | null; value?: string; peer?: string | null }
  | { type: 'assignees_changed'; assignees: AssigneeEnv | null }
  | { type: 'send_result'; accepted: boolean }
  | { type: 'attachment_changed'; hasFile: boolean }
  | { type: 'emoji_toggled'; open: boolean }
  | { type: 'tooltip_dismissed' }

/** Lo que las guardas y destinos leen (el estado YA con el efecto del evento aplicado). */
interface ComposerContext {
  value: string
  commands: readonly ChatCommandDef[]
  assignees: AssigneeEnv | null
}

// ---------------------------------------------------------------------------
// Comandos disponibles
// ---------------------------------------------------------------------------

/**
 * Comandos que `role` puede ejecutar en la sala `roomId`. Matriz (rol x tipo de sala), ver CHAT_COMMANDS:
 * admin: test*, ban, unban en todas; changestatus y assign solo en tickets; close y reopen solo en directos.
 * agent: close y reopen solo en directos. client y sin rol: ninguno.
 */
export function getAvailableCommands(role: string | null, roomId?: string): ChatCommandDef[] {
  return CHAT_COMMANDS.filter((c) => isCommandAvailable(c, role, roomId))
}

// ---------------------------------------------------------------------------
// Clasificacion del texto
// ---------------------------------------------------------------------------

function commandOf(value: string, commands: readonly ChatCommandDef[]): ChatCommandDef | undefined {
  const name = /^\s*\/(\S+)/.exec(value)?.[1]?.toLowerCase()
  return name === undefined ? undefined : commands.find((c) => c.name === name)
}

/** Estan escritos todos los argumentos obligatorios (y el valor de una lista cerrada es uno de la lista). */
function hasRequiredArgs(command: ChatCommandDef, tokens: readonly CommandToken[]): boolean {
  const typed = tokens.filter((tk) => tk.kind !== 'command' && tk.kind !== 'plain')
  let i = 0
  for (const arg of command.args) {
    if (arg.numeric === 'optional') continue
    while (i < typed.length && typed[i].kind !== arg.kind) i++
    if (i >= typed.length) return false
    if (arg.kind === 'choice' && command.argChoices && !(command.argChoices as readonly string[]).includes(typed[i].text.toLowerCase())) {
      return false
    }
    i++
  }
  return true
}

/** /assign esta entre los comandos disponibles (admin dentro de un chat de Soporte): hay lista de asignables. */
export function isAssignAvailable(commands: readonly ChatCommandDef[]): boolean {
  return commands.some((c) => c.name === 'assign')
}

function isAssignPick(commands: readonly ChatCommandDef[], value: string): string | null {
  return isAssignAvailable(commands) ? parseAssignQuery(value) : null
}

function isExactPick(assignees: AssigneeEnv | null, query: string): boolean {
  return assignees?.status === 'ready' && isExactAssignee(assignees.list, query)
}

/** Modo del texto segun los comandos disponibles y la lista de asignables. */
export function classifyComposerText(
  value: string,
  commands: readonly ChatCommandDef[],
  assignees: AssigneeEnv | null,
): ComposerMode {
  if (commands.length === 0) return 'idle'
  // Un comando sin argumentos ("/close") escrito completo ya esta listo: Enter lo envia, no hace falta elegirlo.
  if (isCompleteNoArgCommand(commands, value)) return 'ready'
  if (getCommandQuery(value) !== null) return 'command_name'
  const tokens = tokenizeCommandInput(value, commands)
  const command = commandOf(value, commands)
  if (!tokens || !command) return 'idle'
  const pick = assignees ? isAssignPick(commands, value) : null
  if (pick !== null) return isExactPick(assignees, pick) ? 'ready' : 'assignee_pick'
  return hasRequiredArgs(command, tokens) ? 'ready' : 'command_args'
}

// ---------------------------------------------------------------------------
// La maquina (motor generico)
// ---------------------------------------------------------------------------

type ComposerMachine = Machine<ComposerMode, ComposerEventName, ComposerContext, undefined>

const modeOfText = computed<ComposerMode, ComposerContext, undefined>(
  'mode_of_text',
  (ctx) => classifyComposerText(ctx.value, ctx.commands, ctx.assignees),
)

// Una sola guarda: solo el texto puede ser invalido (el reducer ya lo normalizo a cadena).
const TEXT_IS_STRING = guard<ComposerContext, undefined>('text_is_string', (ctx) => (typeof ctx.value === 'string' ? null : 'INVALID_TEXT'))

export const composerMachine: ComposerMachine = createMachine<ComposerMode, ComposerEventName, ComposerContext, undefined>({
  name: 'composer',
  initial: 'idle',
  states: [
    { name: 'idle', final: false },
    { name: 'command_name', final: false },
    { name: 'command_args', final: false },
    { name: 'assignee_pick', final: false },
    { name: 'ready', final: false },
  ],
  transitions: [
    { source: ANY, event: 'text_changed', target: modeOfText, guards: [TEXT_IS_STRING], label: 'the text changes' },
    { source: ANY, event: 'text_appended', target: modeOfText, guards: [TEXT_IS_STRING], label: 'text is appended (emoji)' },
    { source: ANY, event: 'suggestion_selected', target: modeOfText, guards: [TEXT_IS_STRING], label: 'a suggestion replaces the text' },
    { source: ANY, event: 'assignees_changed', target: modeOfText, label: 'the assignee list changes' },
    { source: ANY, event: 'send_result', target: modeOfText, label: 'the send finished (an accepted one cleared the text)' },
    { source: ANY, event: 'context_changed', target: modeOfText, label: 'room or role changed: the draft of that room is restored' },
    { source: ANY, event: 'attachment_changed', target: STAY, label: 'an image is attached or removed' },
    { source: ANY, event: 'emoji_toggled', target: STAY, label: 'the emoji picker opens or closes' },
    { source: ANY, event: 'tooltip_dismissed', target: STAY, label: 'Escape closes the tooltip' },
  ],
})

export function createComposerState(
  commands: readonly ChatCommandDef[] = [],
  assignees: AssigneeEnv | null = null,
  roomId: string | null = null,
  draft = '',
  peer: string | null = null,
): ComposerState {
  return {
    mode: classifyComposerText(draft, commands, assignees), value: draft, roomId, commands, assignees, peer,
    hasFile: false, emojiOpen: false, dismissed: false,
  }
}

/** Aplica el efecto del evento sobre los datos (el modo lo decide la maquina despues). */
function applyEvent(state: ComposerState, event: ComposerEvent): ComposerState {
  switch (event.type) {
    case 'text_changed':
    case 'suggestion_selected':
      return { ...state, value: event.value, dismissed: false }
    case 'text_appended':
      return { ...state, value: state.value + event.text }
    case 'context_changed':
      // El texto pasa a ser el borrador de la sala nueva (vacio si no hay): no se arrastra el de la anterior.
      return {
        ...state, commands: event.commands, roomId: event.roomId ?? state.roomId, value: event.value ?? '',
        peer: event.peer === undefined ? state.peer : event.peer, dismissed: false,
      }
    case 'assignees_changed':
      return { ...state, assignees: event.assignees }
    case 'send_result':
      return event.accepted ? { ...state, value: '' } : state
    case 'attachment_changed':
      return { ...state, hasFile: event.hasFile }
    case 'emoji_toggled':
      return { ...state, emojiOpen: event.open }
    case 'tooltip_dismissed':
      return { ...state, dismissed: true }
  }
}

/** Reducer puro: aplica el evento y deja que la maquina decida el modo siguiente (si la niega, el modo no cambia). */
export function composerReduce(state: ComposerState, event: ComposerEvent): ComposerState {
  const next = applyEvent(state, event)
  const decision = composerMachine.fire(state.mode, event.type, {
    value: next.value, commands: next.commands, assignees: next.assignees,
  })
  return decision.ok ? { ...next, mode: decision.target } : next
}

// ---------------------------------------------------------------------------
// Vista derivada: que tooltip, que sugerencias, colores y envio
// ---------------------------------------------------------------------------

export type TooltipKind = 'none' | 'commands' | 'choices' | 'assignees' | 'participant'

export interface ComposerView {
  mode: ComposerMode
  tooltip: TooltipKind
  /** Comandos que coinciden con lo escrito tras "/" (tooltip `commands`). */
  commandMatches: ChatCommandDef[]
  /** Comando con valores validos (/changestatus) y los que coinciden con lo escrito (tooltip `choices`). */
  choiceCommand: ChatCommandDef | null
  choiceMatches: TicketStatus[]
  /** Sugerencia del otro participante tras /ban o /unban en un chat directo (tooltip `participant`), o null. */
  participant: { command: ChatCommandDef; username: string } | null
  /** Texto tras "/assign " (tooltip `assignees`), o null. */
  assignQuery: string | null
  /** Asignables que coinciden con `assignQuery` (solo se navegan con `assignReady`). */
  assignMatches: Assignee[]
  /** La lista de asignables esta lista para navegar. */
  assignReady: boolean
  /** Hay que pedir (o reutilizar) la lista de asignables: se muestra el tooltip de /assign. */
  assignRequest: boolean
  /** Trozos con color del comando escrito, o null si no hay nada que pintar. */
  tokens: CommandToken[] | null
}

export function composerView(state: ComposerState): ComposerView {
  const { value, commands, assignees } = state
  // Sugerencias: primero el nombre ("/nombre") y, si el comando tiene valores validos, esos valores al escribir el argumento.
  const enabled = commands.length > 0 && !state.hasFile && !state.emojiOpen
  const commandQuery = enabled ? getCommandQuery(value) : null
  const argContext = enabled ? getArgQuery(value) : null
  const choiceCommand = argContext ? commands.find((c) => c.name === argContext.name && c.argChoices) ?? null : null

  // Un comando sin argumentos ya completo ("/close") no abre la lista: Enter lo envia.
  const noArgDone = commandQuery !== null && isCompleteNoArgCommand(commands, value)
  const commandMatches = commandQuery !== null && !noArgDone ? filterCommands([...commands], commandQuery) : []
  const participant = enabled && commandQuery === null ? participantSuggestion(commands, value, state.roomId, state.peer) : null
  let choiceMatches: TicketStatus[] = []
  if (commandQuery === null && argContext && choiceCommand?.argChoices) {
    const matches = choiceCommand.argChoices.filter((s) => s.startsWith(argContext.query))
    // Con el valor ya completo no se sugiere nada: Enter envia el comando.
    const exact = matches.length === 1 && matches[0] === argContext.query
    choiceMatches = exact ? [] : matches
  }
  const showSuggestions = (commandMatches.length > 0 || choiceMatches.length > 0 || participant !== null) && !state.dismissed

  // /assign: la lista pasa a ser la de admins y agentes (en lugar de las sugerencias de comandos). Si el nombre ya
  // esta completo no se vuelve a sugerir (Enter envia). Nunca impide escribir el comando a mano.
  const assignQuery = enabled && assignees ? isAssignPick(commands, value) : null
  const assignReady = assignees?.status === 'ready'
  const showAssign = assignQuery !== null && !state.dismissed && !isExactPick(assignees, assignQuery)

  const suggestionKind: TooltipKind = commandQuery !== null ? 'commands' : participant !== null ? 'participant' : 'choices'
  const tooltip: TooltipKind = showAssign ? 'assignees' : showSuggestions ? suggestionKind : 'none'
  return {
    mode: state.mode,
    tooltip,
    commandMatches,
    choiceCommand,
    choiceMatches,
    participant,
    assignQuery,
    assignMatches: assignQuery !== null && assignees ? filterAssignees(assignees.list, assignQuery) : [],
    assignReady,
    assignRequest: showAssign,
    // Con imagen adjunta no hay comandos.
    tokens: state.hasFile ? null : tokenizeCommandInput(value, commands),
  }
}

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

export type SendBlock = 'disabled' | 'empty' | 'bare_command'

/**
 * Por que no se puede enviar el texto ahora, o null si se puede. Con imagen adjunta se envia siempre (el texto es el
 * pie). Un comando conocido sin texto ("/test") no se envia: se deja escribir el resto.
 */
export function sendBlock(state: ComposerState, disabled: boolean): SendBlock | null {
  if (disabled) return 'disabled'
  if (state.hasFile) return null
  const trimmed = state.value.trim()
  if (!trimmed) return 'empty'
  return isBareCommand([...state.commands], trimmed) ? 'bare_command' : null
}

/** El boton de enviar se ve apagado: sin texto ni imagen, o con el campo deshabilitado. */
export function sendButtonDisabled(state: ComposerState, disabled: boolean): boolean {
  const block = sendBlock(state, disabled)
  return block === 'disabled' || block === 'empty'
}
