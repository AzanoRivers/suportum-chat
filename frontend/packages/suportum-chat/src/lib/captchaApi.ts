// Cliente y clasificacion de respuestas del captcha y del registro. Las funciones de clasificacion son puras.
// Regla critica: el cliente no distingue ni revela el motivo de un bloqueo. Todo 429 es "blocked", y de la
// cabecera Retry-After solo se usa un valor interno acotado. Aqui no se escribe NADA a consola.
import { parseChallenge, type CaptchaChallenge } from './captchaMachine.ts'
import { extractMaintenanceMessage, isMaintenanceResponse } from './maintenance.ts'
import { loginBlockedByMaintenance } from '../store/maintenanceStore.ts'

export const RETRY_AFTER_MIN_S = 30
export const RETRY_AFTER_MAX_S = 300
export const RETRY_AFTER_DEFAULT_S = 60

/** Retry-After en ms, acotado a 30..300 s. Falta o es invalido (no numerico, fecha, negativo): 60 s. */
export function clampRetryAfterMs(raw: string | null | undefined): number {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const seconds = /^[0-9]{1,9}$/.test(text) ? Number(text) : RETRY_AFTER_DEFAULT_S
  return Math.min(RETRY_AFTER_MAX_S, Math.max(RETRY_AFTER_MIN_S, seconds)) * 1000
}

function errorCode(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const err = (body as { error?: unknown }).error
  if (!err || typeof err !== 'object') return null
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' ? code : null
}

// GET /auth/captcha

export type CaptchaFetchResult =
  | { kind: 'ok'; challenge: CaptchaChallenge }
  | { kind: 'disabled' }
  | { kind: 'blocked'; retryAfterMs: number }
  | { kind: 'error' }

export function classifyCaptchaResponse(
  status: number,
  body: unknown,
  retryAfter: string | null | undefined,
): CaptchaFetchResult {
  if (status === 404) return { kind: 'disabled' }
  if (status === 429) return { kind: 'blocked', retryAfterMs: clampRetryAfterMs(retryAfter) }
  if (status === 200) {
    const challenge = parseChallenge(body)
    return challenge ? { kind: 'ok', challenge } : { kind: 'error' }
  }
  return { kind: 'error' }
}

const REQUEST_TIMEOUT_MS = 10000

export async function fetchCaptcha(apiUrl: string, signal?: AbortSignal): Promise<CaptchaFetchResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(`${apiUrl}/api/v1/auth/captcha`, { cache: 'no-store', signal: controller.signal })
    const body: unknown = res.status === 200 ? await res.json().catch(() => null) : null
    return classifyCaptchaResponse(res.status, body, res.headers.get('Retry-After'))
  } catch {
    return { kind: 'error' }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

// POST /auth/register

export type KnownRegisterCode = 'DATA_IN_USE' | 'VALIDATION_ERROR'

export type RegisterFailure =
  | { kind: 'invalid'; challenge: CaptchaChallenge | null }
  | { kind: 'blocked'; retryAfterMs: number }
  | { kind: 'known'; code: KnownRegisterCode }
  | { kind: 'service' }

export interface RegisterSession {
  accessToken: string
  role: 'client' | 'agent' | 'admin'
  userId: string
  projectId: string
}

export type RegisterResult =
  | { kind: 'success'; session: RegisterSession }
  | { kind: 'network' }
  | RegisterFailure

// Datos ya usados: un solo codigo generico. Los codigos viejos EMAIL_TAKEN y USERNAME_TAKEN (si llegaran) se tratan igual
// para no revelar cual de los datos choco (anti enumeracion de cuentas).
const DATA_IN_USE_CODES: readonly string[] = ['DATA_IN_USE', 'EMAIL_TAKEN', 'USERNAME_TAKEN']

/** Clasifica una respuesta de error del registro. Cualquier codigo desconocido o 5xx cae en 'service'. */
export function classifyRegisterFailure(
  status: number,
  body: unknown,
  retryAfter: string | null | undefined,
): RegisterFailure {
  const code = errorCode(body)
  if (status === 429 || code === 'RATE_LIMITED') return { kind: 'blocked', retryAfterMs: clampRetryAfterMs(retryAfter) }
  if (status >= 500) return { kind: 'service' }
  if (code === 'CAPTCHA_INVALID') {
    const err = (body as { error: { captcha?: unknown } }).error
    return { kind: 'invalid', challenge: parseChallenge(err.captcha) }
  }
  if (code && DATA_IN_USE_CODES.includes(code)) return { kind: 'known', code: 'DATA_IN_USE' }
  if (code === 'VALIDATION_ERROR') return { kind: 'known', code: 'VALIDATION_ERROR' }
  return { kind: 'service' }
}

/** Clave i18n del mensaje para el usuario. Nunca el codigo ni el texto crudo del servidor. */
export function failureMessageKey(f: RegisterFailure | { kind: 'network' }): string {
  switch (f.kind) {
    case 'invalid': return 'captcha.errors.invalid'
    case 'blocked': return 'captcha.errors.blocked'
    case 'known': return `errors.${f.code}`
    default: return 'captcha.errors.service'
  }
}

/** Tras estos resultados el captcha usado ya no sirve (un solo uso) y hay que pedir otro desafio. */
export function failureNeedsNewChallenge(f: RegisterFailure): boolean {
  return f.kind === 'known' || f.kind === 'service' || (f.kind === 'invalid' && f.challenge === null)
}

function parseSession(body: unknown): RegisterSession | null {
  if (!body || typeof body !== 'object') return null
  const d = body as Record<string, unknown>
  const role = d.role
  if (typeof d.access_token !== 'string' || typeof d.user_id !== 'string' || typeof d.project_id !== 'string') return null
  if (role !== 'client' && role !== 'agent' && role !== 'admin') return null
  return { accessToken: d.access_token, role, userId: d.user_id, projectId: d.project_id }
}

export async function submitRegister(apiUrl: string, payload: Record<string, unknown>): Promise<RegisterResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch(`${apiUrl}/api/v1/auth/register`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    const body: unknown = await res.json().catch(() => null)
    if (res.ok) {
      const session = parseSession(body)
      return session ? { kind: 'success', session } : { kind: 'service' }
    }
    // Registro durante el mantenimiento: la ventana de mantenimiento se abre sobre el formulario.
    if (isMaintenanceResponse(res.status, body)) loginBlockedByMaintenance(extractMaintenanceMessage(body))
    return classifyRegisterFailure(res.status, body, res.headers.get('Retry-After'))
  } catch {
    return { kind: 'network' }
  } finally {
    clearTimeout(timer)
  }
}
