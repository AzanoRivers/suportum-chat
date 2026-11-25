// Acciones disponibles sobre una persona en la lista de Usuarios. Funciones puras: el backend sigue siendo
// la autoridad (FORBIDDEN, CANNOT_BAN_ADMIN), esto solo evita ofrecer lo que fallaria.

export type UserAction = 'edit' | 'ban' | 'unban' | 'deactivate'

export interface UserActionContext {
  viewerRole: string | null | undefined
  targetRole: string
  targetActive: boolean
  targetBanned: boolean
  /** El objetivo es quien mira la lista: nunca se ofrece nada sobre uno mismo. */
  isSelf: boolean
}

/**
 * Acciones permitidas, en el orden en que se muestran. Vacia si quien mira no es admin o es uno mismo.
 * Un admin no se bloquea; desactivar solo si esta activo; desbloquear solo si esta bloqueado.
 */
export function getUserActions(ctx: UserActionContext): UserAction[] {
  if (ctx.viewerRole !== 'admin' || ctx.isSelf) return []
  const actions: UserAction[] = ['edit']
  if (ctx.targetBanned) actions.push('unban')
  else if (ctx.targetRole !== 'admin') actions.push('ban')
  if (ctx.targetActive) actions.push('deactivate')
  return actions
}

export type CardTapResult = 'open' | 'select'

/**
 * Que hace un toque sobre la tarjeta. Con raton (hover real) o sin acciones abre el detalle. En tactil, con
 * acciones, el primer toque la selecciona (revela el boton de opciones) y tocar la ya seleccionada abre el detalle.
 */
export function resolveCardTap(opts: { hasActions: boolean; selected: boolean; canHover: boolean }): CardTapResult {
  if (opts.canHover || !opts.hasActions || opts.selected) return 'open'
  return 'select'
}

/**
 * Elementos del menu de tres puntos de una tarjeta. "open" va PRIMERO y hace lo mismo que el toque principal de la
 * tarjeta; solo se muestra en dispositivos tactiles (el CSS lo oculta con raton, donde un clic en la tarjeta ya abre).
 * Sin acciones no hay menu, asi que tampoco hay "open" suelto.
 */
export function withOpenItem<T extends string>(actions: readonly T[]): Array<'open' | T> {
  return actions.length === 0 ? [] : ['open', ...actions]
}
