// Datos y operaciones puras del Buzon de chats directos (feature 18). Sin React, stores ni red: las usan el store, la
// vista y las pruebas. Solo importa utilidades puras con extension `.ts` para que node las cargue solas.
import { upsertById } from './listOps.ts'
import type { DirectStatus } from './machines/directMachine.ts'

export interface DirectOther {
  id: string
  username: string
  role: 'client' | 'agent' | 'admin'
  is_active: boolean
  banned: boolean
}

/** Un chat directo tal como lo ve quien consulta (contrato de GET /api/v1/direct-chats). */
export interface DirectChat {
  id: string
  /** `direct:<min>:<max>`: la sala del socket y del historial. */
  room_id: string
  status: DirectStatus
  opened_by: string
  created_at: string
  closed_by: string | null
  closed_at: string | null
  last_message_at: string | null
  /** Id del remitente del ultimo mensaje; `sim:user` o `sim:admin` con los mensajes simulados (/test). */
  last_message_sender_id: string | null
  /** Hasta 80 caracteres; null si el ultimo mensaje es solo una imagen. */
  last_message_preview: string | null
  last_message_type: 'text' | 'image' | 'text+image' | null
  unread_count: number
  other: DirectOther
}

/** Fecha de la ultima actividad en ms: ultimo mensaje o, si no hay, la creacion. Fecha invalida = NaN. */
export function activityTime(chat: Pick<DirectChat, 'last_message_at' | 'created_at'>): number {
  return new Date(chat.last_message_at ?? chat.created_at).getTime()
}

/**
 * De la actividad mas reciente a la mas vieja. Estable y determinista: ante fechas iguales desempata por id.
 * Las fechas invalidas van al final. No muta el arreglo.
 */
export function sortByActivity<T extends Pick<DirectChat, 'id' | 'last_message_at' | 'created_at'>>(chats: readonly T[]): T[] {
  return [...chats].sort((a, b) => {
    const ta = activityTime(a)
    const tb = activityTime(b)
    const aBad = Number.isNaN(ta)
    const bBad = Number.isNaN(tb)
    if (aBad !== bBad) return aBad ? 1 : -1
    if (!aBad && ta !== tb) return tb - ta
    if (a.id === b.id) return 0
    return a.id < b.id ? -1 : 1
  })
}

/** Reemplaza el chat con el mismo id o lo agrega. No duplica. */
export function upsertChat(chats: readonly DirectChat[], chat: DirectChat): DirectChat[] {
  return upsertById(chats, chat)
}

/** Quita un chat por id. Si no esta devuelve la misma lista (sin copiar). */
export function removeChat(chats: readonly DirectChat[], id: string): readonly DirectChat[] {
  return chats.some((c) => c.id === id) ? chats.filter((c) => c.id !== id) : chats
}

/** Cantidad de no leidos de un chat: un valor no numerico, negativo o fraccionario cuenta como 0 o entero. */
export function unreadOf(chat: Pick<DirectChat, 'unread_count'>): number {
  const n = chat.unread_count
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** Hay algun chat con no leidos: enciende el punto del icono del Buzon. Se deriva de los datos (no es estado aparte). */
export function hasUnread(chats: readonly Pick<DirectChat, 'unread_count'>[]): boolean {
  return chats.some((c) => unreadOf(c) > 0)
}

/** Total de mensajes sin leer entre todos los chats. */
export function totalUnread(chats: readonly Pick<DirectChat, 'unread_count'>[]): number {
  return chats.reduce((n, c) => n + unreadOf(c), 0)
}

/** Texto del badge de no leidos: tope en 99+. */
export function unreadLabel(count: number): string {
  const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  return n > 99 ? '99+' : String(n)
}
