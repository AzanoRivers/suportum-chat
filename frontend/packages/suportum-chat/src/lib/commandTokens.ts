// Colores de los comandos "/" en el campo de texto: parte el texto escrito en trozos (comando, usuario, dias,
// motivo, ...) para pintar cada uno. Es logica pura, sin React ni stores, y copia las reglas con las que el
// servidor interpreta el comando (app/core/chat_commands.py): si no coinciden, el color mentiria.
//
// CONVENCION. El color depende del TIPO de argumento, no del comando: el mismo color significa lo mismo en todos.
//
//   tipo       color (token CSS)                 que es                                     ejemplo
//   command    azul claro   (--arg-command)      el comando mismo                           /ban
//   target     blanco       (--arg-target)       a quien se le aplica (usuario)             ana
//   time       amarillo     (--arg-time)         un plazo: dias o segundos                  7
//   choice     verde menta  (--arg-choice)       un valor de una lista cerrada (estado)     priority
//   reason     rojo         (--arg-reason)       el motivo de una accion de moderacion      spam repetido
//   message    texto normal (--arg-message)      el mensaje que el comando envia            hola
//
// Los colores y su valor en cada tema viven en styles/tokens.css y styles/themes/light-clean.css.

export type ArgKind = 'target' | 'time' | 'choice' | 'reason' | 'message'

export interface CommandArg {
  kind: ArgKind
  /** Clave i18n de su etiqueta en la ayuda ("<usuario>", "[dias]"). */
  labelKey: string
  /**
   * Como se comporta cuando lo escrito no es un entero (solo ASCII, como el servidor):
   * - `required`: el servidor no lo trata como comando (se envia como texto), asi que no se pinta nada.
   * - `optional`: este argumento no esta; lo escrito pasa al siguiente (los dias de /ban).
   */
  numeric?: 'required' | 'optional'
  /** Con `numeric: 'required'`: el servidor solo toma como comando un entero hasta este valor (los segundos de /testnotify). */
  max?: number
  /** Consume todo lo que queda, con sus espacios (el motivo o el mensaje). */
  rest?: boolean
  /**
   * Con `rest`: el servidor exige texto (si falta, envia lo escrito como mensaje normal, no como comando). Solo se
   * aplica cuando ya se escribio algun otro argumento: el comando a secas ("/test") se sigue pintando, la interfaz no
   * lo deja enviar. No es el caso del motivo de /ban: sin motivo el servidor SI lo trata como comando y avisa.
   */
  needsText?: boolean
}

export type TokenKind = 'command' | ArgKind | 'plain'

export interface CommandToken {
  text: string
  kind: TokenKind
}

interface TokenizableCommand {
  name: string
  args: readonly CommandArg[]
}

const INTEGER = /^\d+$/

/**
 * Parte `value` en trozos con su tipo, o devuelve null si no hay nada que pintar: el texto no empieza con un
 * comando conocido de `commands` (que ya viene filtrado por rol y sala, asi que solo se pintan los comandos que
 * esa persona puede ejecutar) o el servidor lo enviaria como texto normal.
 *
 * Los trozos unidos reconstruyen `value` exactamente (espacios y saltos de linea incluidos): la capa de colores se
 * dibuja encima del campo de texto y cualquier diferencia la desalinearia del cursor.
 */
export function tokenizeCommandInput(
  value: string,
  commands: readonly TokenizableCommand[],
): CommandToken[] | null {
  // El servidor hace strip() antes de mirar la barra: los espacios iniciales no impiden el comando.
  const lead = /^\s*/.exec(value)?.[0] ?? ''
  const nameMatch = /^\/(\S+)/.exec(value.slice(lead.length))
  if (!nameMatch) return null
  const command = commands.find((c) => c.name === nameMatch[1].toLowerCase())
  if (!command) return null

  const tokens: CommandToken[] = []
  if (lead) tokens.push({ text: lead, kind: 'plain' })
  tokens.push({ text: nameMatch[0], kind: 'command' })

  let pos = lead.length + nameMatch[0].length
  let argIndex = 0
  let consumedRequiredText = false
  while (pos < value.length) {
    const space = /^\s+/.exec(value.slice(pos))
    if (space) {
      tokens.push({ text: space[0], kind: 'plain' })
      pos += space[0].length
      continue
    }

    const word = /^\S+/.exec(value.slice(pos))?.[0] ?? ''
    // Argumentos opcionales numericos: si la palabra no es un entero, ese argumento no esta
    while (argIndex < command.args.length && command.args[argIndex].numeric === 'optional' && !INTEGER.test(word)) {
      argIndex++
    }
    const arg = command.args[argIndex]
    if (!arg) {
      // Sobra texto despues del ultimo argumento: sin significado, se deja sin color
      tokens.push({ text: value.slice(pos), kind: 'plain' })
      break
    }
    if (arg.numeric === 'required') {
      if (!INTEGER.test(word)) return null
      if (arg.max !== undefined && Number(word) > arg.max) return null
    }

    if (arg.rest) {
      tokens.push({ text: value.slice(pos), kind: arg.kind })
      consumedRequiredText = consumedRequiredText || arg.needsText === true
      break
    }
    tokens.push({ text: word, kind: arg.kind })
    pos += word.length
    argIndex++
  }

  // Se escribio algun argumento pero falta el texto que el servidor exige: lo enviaria como mensaje normal
  const needsText = command.args.some((a) => a.needsText)
  const typedAnyArg = tokens.some((tk) => tk.kind !== 'command' && tk.kind !== 'plain')
  if (needsText && typedAnyArg && !consumedRequiredText) return null
  return tokens
}
