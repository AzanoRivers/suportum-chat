// Logica pura de la clave publica del proyecto (api_key) en Ajustes: mascara, lectura defensiva de la respuesta de
// rotacion y mensajes de fallo. Ninguna funcion lanza. Los textos los pone quien lo usa (i18n); aqui solo hay claves.
import { retryAfterMinutes } from './orderClaim.ts'
/** Codigo estable que el backend manda en `warning` al rotar la clave. */
export const UPDATE_EVERYWHERE = 'UPDATE_EVERYWHERE'

/** Codigos de aviso que el catalogo i18n sabe mostrar. */
const KNOWN_WARNINGS: ReadonlySet<string> = new Set([UPDATE_EVERYWHERE])

const MASK_HEAD = 10
const MASK_TAIL = 4
const MASK_DOTS = '...'

/**
 * Version enmascarada de la clave para mostrarla sin exponerla entera: `sproj_ab12...wxyz`. Una clave demasiado corta para
 * ocultar algo util solo deja el final. Vacio devuelve vacio.
 */
export function maskApiKey(key: string): string {
  if (key === '') return ''
  if (key.length <= MASK_HEAD + MASK_TAIL) return `${MASK_DOTS}${key.slice(-MASK_TAIL)}`
  return `${key.slice(0, MASK_HEAD)}${MASK_DOTS}${key.slice(-MASK_TAIL)}`
}

export interface RotateSuccess {
  ok: true
  apiKey: string
  /** Codigo del aviso (siempre uno conocido por i18n). */
  warningCode: string
}

export interface RotateFailure {
  ok: false
  code: string
  status: number
  retryAfterSeconds?: number
}

export type RotateResult = RotateSuccess | RotateFailure

/**
 * Lee la respuesta de `POST /projects/me/rotate-key`: `{ api_key, warning }`. Sin `api_key` valido es un fallo. El `warning`
 * solo cuenta si es un codigo en SCREAMING_SNAKE_CASE; un texto libre (backend anterior) se ignora y se usa el codigo estable.
 */
export function parseRotateResponse(data: unknown): RotateResult {
  const record = data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : {}
  const apiKey = typeof record.api_key === 'string' ? record.api_key.trim() : ''
  if (apiKey === '') return { ok: false, code: 'INTERNAL_ERROR', status: 0 }
  const warning = typeof record.warning === 'string' ? record.warning : ''
  const warningCode = /^[A-Z][A-Z0-9_]*$/.test(warning) ? warning : UPDATE_EVERYWHERE
  return { ok: true, apiKey, warningCode }
}

/** Ejecuta la rotacion con la funcion de envio dada y convierte cualquier fallo en un resultado, sin lanzar. */
export async function runRotate(send: () => Promise<unknown>): Promise<RotateResult> {
  try {
    return parseRotateResponse(await send())
  } catch (err) {
    // Estructural (el ApiError del cliente HTTP trae code, status y retryAfter): asi la logica se prueba sin el cliente.
    const e = err !== null && typeof err === 'object' ? (err as Record<string, unknown>) : {}
    if (typeof e.code === 'string' && typeof e.status === 'number') {
      const retry = typeof e.retryAfter === 'number' ? e.retryAfter : undefined
      return { ok: false, code: e.code, status: e.status, retryAfterSeconds: retry }
    }
    return { ok: false, code: 'NETWORK_ERROR', status: 0 }
  }
}

/** Clave i18n del mensaje de un fallo de rotacion y los minutos de espera si aplican. Un 429 es el unico caso distinguido. */
export function rotateFailureMessage(failure: RotateFailure): { key: string; minutes: number | null } {
  if (failure.status === 429) {
    const minutes = retryAfterMinutes(failure.retryAfterSeconds)
    return { key: minutes === null ? 'settings.key.rateLimited' : 'settings.key.rateLimitedIn', minutes }
  }
  return { key: 'settings.key.rotateError', minutes: null }
}

/** Clave i18n del aviso tras rotar: el codigo conocido, o el estable si llega uno desconocido para el catalogo. */
export function rotateWarningKey(code: string): string {
  return KNOWN_WARNINGS.has(code) ? `settings.key.warnings.${code}` : `settings.key.warnings.${UPDATE_EVERYWHERE}`
}
