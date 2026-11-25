// Maquina de los chats directos (Buzon), construida desde el contrato que genera el backend
// (directMachine.contract.json, via `python -m app.core.machines.export_contract`; no se edita a mano).
// Pura: sin React, stores ni red. Es la unica fuente de los permisos del Buzon y de las apps que ve cada rol.
//
// El contrato trae los NOMBRES de las guardas. Aqui se implementan todas con datos que el cliente ya conoce
// (rol, estado del chat, si el otro esta activo o bloqueado). El servidor sigue siendo la autoridad: esto solo
// evita ofrecer lo que fallaria. Codigos y orden de guardas: igual que backend/app/core/machines/direct_machine.py.
import contract from './directMachine.contract.json' with { type: 'json' }
import { createMachineFromTable, type Decision, type GuardCheck, type Machine } from './engine.ts'

/** `new` es el "todavia no existe" de la maquina: origen de abrir, nunca un estado guardado. */
export type DirectState = 'new' | 'open' | 'closed'
export type DirectStatus = 'open' | 'closed'
export type DirectEvent = 'open' | 'send' | 'close' | 'reopen' | 'delete' | 'read'

/** Lo que las guardas leen. Todo es dato ya conocido: las guardas no hacen IO. */
export interface DirectContext {
  role: string
  /** El chat existe (false = origen `new`). */
  exists: boolean
  isMember: boolean
  hidden: boolean
  actorActive: boolean
  actorBanned: boolean
  otherActive: boolean
  targetExists: boolean
  sameProject: boolean
  isSelf: boolean
  targetActive: boolean
  targetBanned: boolean
}

type DirectMachine = Machine<DirectState, DirectEvent, DirectContext, undefined>

const STAFF_ROLES: readonly string[] = contract.meta.staff_roles

const GUARDS: Record<string, GuardCheck<DirectContext, undefined>> = {
  is_staff: (ctx) => (STAFF_ROLES.includes(ctx.role) ? null : 'FORBIDDEN'),
  target_exists: (ctx) => (ctx.targetExists ? null : 'USER_NOT_FOUND'),
  same_project: (ctx) => (ctx.sameProject ? null : 'USER_NOT_FOUND'),
  not_self: (ctx) => (ctx.isSelf ? 'CANNOT_CHAT_SELF' : null),
  target_active: (ctx) => (ctx.targetActive ? null : 'TARGET_INACTIVE'),
  target_not_banned: (ctx) => (ctx.targetBanned ? 'TARGET_BANNED' : null),
  chat_exists: (ctx) => (ctx.exists ? null : 'NOT_FOUND'),
  is_member: (ctx) => (ctx.isMember ? null : 'NOT_A_MEMBER'),
  sender_active: (ctx) => (ctx.actorActive ? null : 'USER_INACTIVE'),
  sender_not_banned: (ctx) => (ctx.actorBanned ? 'USER_BANNED' : null),
  not_hidden: (ctx) => (ctx.hidden ? 'DIRECT_HIDDEN' : null),
  other_active: (ctx) => (ctx.otherActive ? null : 'TARGET_INACTIVE'),
  // Guardas de origen: el estado ya dijo que no se puede (cerrado y se intenta escribir o cerrar; abierto y reabrir).
  chat_is_closed: () => 'DIRECT_CLOSED',
  chat_is_not_closed: () => 'DIRECT_NOT_CLOSED',
}

export const GUARD_NAMES: readonly string[] = Object.keys(GUARDS)

export const directMachine: DirectMachine = createMachineFromTable<DirectState, DirectEvent, DirectContext, undefined>(
  contract,
  { guards: GUARDS, serverGuards: [], targets: {} },
)

// ---------------------------------------------------------------------------
// Consultas con los nombres del contrato de politica. Todas devuelven la Decision de la maquina.
// ---------------------------------------------------------------------------

const BASE: DirectContext = {
  role: 'client', exists: true, isMember: true, hidden: false, actorActive: true, actorBanned: false,
  otherActive: true, targetExists: true, sameProject: true, isSelf: false, targetActive: true, targetBanned: false,
}

/** Estado de la maquina: `new` si el chat no existe. */
export function stateOf(status: string | null | undefined): DirectState {
  return status === 'open' || status === 'closed' ? status : 'new'
}

function ask(event: DirectEvent, status: string | null | undefined, patch: Partial<DirectContext>): Decision<DirectState> {
  const state = stateOf(status)
  return directMachine.fire(state, event, { ...BASE, ...patch, exists: state !== 'new' })
}

export interface CanOpenArgs {
  role: string | null | undefined
  targetExists?: boolean
  sameProject?: boolean
  isSelf?: boolean
  targetActive?: boolean
  targetBanned?: boolean
  /** Estado del chat si ya existe con esa persona. */
  existingStatus?: string | null
}

/** Puede `role` abrir (u obtener) un chat con esa persona? Solo el staff, y no consigo mismo ni con cuentas inactivas o bloqueadas. */
export function canOpen(args: CanOpenArgs): Decision<DirectState> {
  return ask('open', args.existingStatus, {
    role: args.role ?? '',
    targetExists: args.targetExists ?? true,
    sameProject: args.sameProject ?? true,
    isSelf: args.isSelf ?? false,
    targetActive: args.targetActive ?? true,
    targetBanned: args.targetBanned ?? false,
  })
}

export interface CanSendArgs {
  chatStatus: string | null | undefined
  isMember?: boolean
  hidden?: boolean
  senderActive?: boolean
  senderBanned?: boolean
  otherActive?: boolean
}

/** Puede el remitente escribir ahora? */
export function canSend(args: CanSendArgs): Decision<DirectState> {
  return ask('send', args.chatStatus, {
    isMember: args.isMember ?? true,
    hidden: args.hidden ?? false,
    actorActive: args.senderActive ?? true,
    actorBanned: args.senderBanned ?? false,
    otherActive: args.otherActive ?? true,
  })
}

export interface CanStatusArgs {
  role: string | null | undefined
  isMember?: boolean
  chatStatus: string | null | undefined
}

/** Solo el staff participante cierra un chat abierto. */
export function canClose(args: CanStatusArgs): Decision<DirectState> {
  return ask('close', args.chatStatus, { role: args.role ?? '', isMember: args.isMember ?? true })
}

/** Solo el staff participante reabre un chat cerrado. */
export function canReopen(args: CanStatusArgs): Decision<DirectState> {
  return ask('reopen', args.chatStatus, { role: args.role ?? '', isMember: args.isMember ?? true })
}

/** Cualquier participante borra (oculta) el chat para si. */
export function canDelete(args: { isMember?: boolean; chatStatus: string | null | undefined }): Decision<DirectState> {
  return ask('delete', args.chatStatus, { isMember: args.isMember ?? true })
}

/** Puede leer (marcar leido) quien participa y no lo tiene oculto. */
export function canRead(args: { isMember?: boolean; hidden?: boolean; chatStatus: string | null | undefined }): Decision<DirectState> {
  return ask('read', args.chatStatus, { isMember: args.isMember ?? true, hidden: args.hidden ?? false })
}

// ---------------------------------------------------------------------------
// Politica de acceso a las apps por rol (meta.apps del contrato)
// ---------------------------------------------------------------------------

const APPS_BY_ROLE: ReadonlyMap<string, readonly string[]> = new Map(Object.entries(contract.meta.apps))

/** Apps que ve un rol, en el orden del launcher. Un rol desconocido, nulo o vacio no ve ninguna. */
export function appsForRole(role: string | null | undefined): readonly string[] {
  return (typeof role === 'string' ? APPS_BY_ROLE.get(role) : undefined) ?? []
}

export function canSeeApp(role: string | null | undefined, appId: string): boolean {
  return appsForRole(role).includes(appId)
}

/** Apps que solo ve el admin (Usuarios). */
export const ADMIN_ONLY_APPS: readonly string[] = contract.meta.admin_only_apps

/**
 * Deja solo las apps que el rol puede ver y las ordena como el contrato. Una app que el contrato no conoce
 * para ese rol se descarta (defensa en profundidad: el launcher no puede ofrecer algo que la politica niega).
 */
export function orderAppsForRole<T extends { id: string }>(role: string | null | undefined, apps: readonly T[]): T[] {
  const result: T[] = []
  for (const id of appsForRole(role)) {
    const app = apps.find((a) => a.id === id)
    if (app) result.push(app)
  }
  return result
}

/** Marcas que el backend deja en el historial al cerrar o reabrir (content de los mensajes de sistema). */
export const DIRECT_MARKERS: { readonly closed: string; readonly reopened: string } = contract.meta.markers
export const PREVIEW_MAX_LENGTH: number = contract.meta.preview_max_length
