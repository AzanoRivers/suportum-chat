import { extractMaintenanceMessage, isMaintenanceResponse } from './maintenance.ts'

// Vigilancia de la sesion. El BACKEND decide cuando vence (GET /api/v1/auth/session): aqui no se calcula ninguna
// expiracion, solo se decide CUANDO preguntar y como interpretar la respuesta. Puro y sin efectos (sin stores).

export type SessionCheckReason =
  | 'open'
  | 'maximize'
  | 'restore'
  | 'visible'
  | 'server_notice'
  | 'auth_disconnect'

/** Separacion minima entre dos chequeos normales, para no martillar el servidor al abrir y minimizar seguido. */
export const MIN_CHECK_GAP_MS = 4000

// El aviso del servidor y una desconexion por auth ignoran la separacion minima: son informacion nueva.
const FORCED_REASONS: ReadonlySet<SessionCheckReason> = new Set(['server_notice', 'auth_disconnect'])

export interface CheckInput {
  hasToken: boolean
  now: number
  lastCheckAt: number | null
  reason: SessionCheckReason
}

/** Decide si toca llamar a /auth/session. Sin token no hay sesion que verificar. */
export function shouldCheckSession({ hasToken, now, lastCheckAt, reason }: CheckInput): boolean {
  if (!hasToken) return false
  if (FORCED_REASONS.has(reason) || lastCheckAt === null) return true
  return now - lastCheckAt >= MIN_CHECK_GAP_MS
}

export interface WidgetVisibility {
  isOpen: boolean
  isMinimized: boolean
  isExpanded: boolean
}

/** Motivo de chequeo segun el cambio de estado del widget, o null si ese cambio no amerita preguntar. */
export function widgetCheckReason(prev: WidgetVisibility, next: WidgetVisibility): SessionCheckReason | null {
  if (!next.isOpen || next.isMinimized) return null
  if (!prev.isOpen) return 'open'
  if (prev.isMinimized) return 'restore'
  if (!prev.isExpanded && next.isExpanded) return 'maximize'
  return null
}

export type SessionVerdict =
  | { kind: 'valid' }
  | { kind: 'renewed'; token: string }
  | { kind: 'expired'; code: string }
  | { kind: 'maintenance'; message: string | null }
  | { kind: 'unknown' }

const DEFAULT_EXPIRED_CODE = 'AUTH_TOKEN_EXPIRED'

function errorCode(body: unknown): string {
  if (typeof body !== 'object' || body === null) return DEFAULT_EXPIRED_CODE
  const error = (body as { error?: unknown }).error
  if (typeof error !== 'object' || error === null) return DEFAULT_EXPIRED_CODE
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && code ? code : DEFAULT_EXPIRED_CODE
}

/**
 * Interpreta la respuesta de /auth/session. 401 es sesion vencida o revocada. Cualquier otra cosa (red, 5xx, cuerpo
 * ilegible) es 'unknown': no se asume nada ni se cierra la sesion por un fallo transitorio.
 */
export function interpretSessionResponse(status: number, body: unknown): SessionVerdict {
  if (status === 401) return { kind: 'expired', code: errorCode(body) }
  if (isMaintenanceResponse(status, body)) return { kind: 'maintenance', message: extractMaintenanceMessage(body) }
  if (status !== 200 || typeof body !== 'object' || body === null) return { kind: 'unknown' }
  const data = body as { valid?: unknown; renewed?: unknown; access_token?: unknown }
  if (data.valid !== true) return { kind: 'unknown' }
  if (data.renewed === true) {
    return typeof data.access_token === 'string' && data.access_token
      ? { kind: 'renewed', token: data.access_token }
      : { kind: 'unknown' }
  }
  return { kind: 'valid' }
}

/**
 * True si hay que vaciar el formulario de login: el token paso de existir a no existir o al reves. El panel de
 * autenticacion esta siempre montado, asi que sin esto el correo y la clave escritos antes quedan al volver al login.
 */
export function shouldResetLoginForm(prevToken: string | null, nextToken: string | null): boolean {
  return (prevToken === null) !== (nextToken === null)
}
