import { useAuthStore } from '../store/authStore'
import { loseSession } from '../store/sessionNoticeStore'
import { enterMaintenance } from '../store/maintenanceStore'
import { getBaseUrl } from './config'
import { extractMaintenanceMessage, isMaintenanceResponse, parseMaintenanceStatus, type MaintenanceStatus } from './maintenance'

export class ApiError extends Error {
  /** `retryAfter`: segundos de la cabecera Retry-After (solo si llego y es valida). */
  constructor(public code: string, public status: number, public retryAfter?: number) {
    super(code)
  }
}

export async function tryRefreshToken(): Promise<boolean> {
  try {
    const res = await fetch(`${getBaseUrl()}/api/v1/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
    if (!res.ok) return false
    const data = await res.json()
    const store = useAuthStore.getState()
    store.setSession(data.access_token, store.role, store.userId!, store.projectId!)
    store.setVerified()
    return true
  } catch {
    return false
  }
}

// Sin limite, un servidor que no responde deja la pantalla cargando para siempre.
// Las subidas (FormData) y las descargas de archivos (blob, f41) tienen mas margen.
const REQUEST_TIMEOUT_MS = 10000
const UPLOAD_TIMEOUT_MS = 60000

type ResponseKind = 'json' | 'blob'

async function request<T>(path: string, options: RequestInit = {}, kind: ResponseKind = 'json'): Promise<T> {
  const { token } = useAuthStore.getState()

  // FormData (uploads multipart): el browser setea su propio Content-Type
  // con el boundary correcto. Forzar 'application/json' rompe el parseo del body.
  const isFormData = options.body instanceof FormData

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), isFormData || kind === 'blob' ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS)

  let response: Response
  try {
    response = await fetch(`${getBaseUrl()}${path}`, {
      ...options,
      credentials: 'include',
      signal: controller.signal,
      headers: {
        ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    })
  } catch {
    // Sin red, servidor caido o timeout: un solo error conocido para toda la UI.
    throw new ApiError('NETWORK_ERROR', 0)
  } finally {
    clearTimeout(timer)
  }

  if (response.status === 401) {
    const body = await response.json().catch(() => ({}))
    if (body?.error?.code === 'AUTH_TOKEN_EXPIRED') {
      const refreshed = await tryRefreshToken()
      if (refreshed) return request<T>(path, options, kind)
    }
    loseSession()
    throw new ApiError('AUTH_TOKEN_INVALID', 401)
  }

  if (response.status === 403) {
    const body = await response.json().catch(() => ({}))
    throw new ApiError(body?.error?.code ?? 'FORBIDDEN', 403)
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    // Mantenimiento: la sesion local de client y agent se cierra y se muestra la pagina de mantenimiento (f28).
    if (isMaintenanceResponse(response.status, body)) enterMaintenance(extractMaintenanceMessage(body))
    const seconds = Number(response.headers.get('Retry-After'))
    const retryAfter = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : undefined
    throw new ApiError(body?.error?.code ?? 'INTERNAL_ERROR', response.status, retryAfter)
  }

  if (response.status === 204 || response.headers.get('content-length') === '0') {
    return undefined as T
  }

  // Descargas de archivos (exportar a Excel): el cuerpo es el archivo, no JSON. Los errores ya salieron arriba como ApiError.
  if (kind === 'blob') return (await response.blob()) as T

  return response.json()
}

export type VerifyStatus = 'not_found' | 'ready' | 'domain_mismatch' | 'connection_error'

// Endpoint publico (sin JWT), se llama con la apiUrl del widget host antes de que
// exista sesion. A diferencia de `request()`, no pasa por getBaseUrl() ni por
// apiClient: recibe apiUrl explicito, igual que useProjectBrandingPublic.
// Si la request de red falla (backend caido, sin conexion) se resuelve como
// 'connection_error', nunca como 'not_found' ni 'domain_mismatch': esos dos
// implican que el backend si respondio con informacion de negocio.
export async function verifyProject(
  apiUrl: string,
  apiKey: string,
): Promise<{ status: VerifyStatus; rateLimited?: boolean; maintenance?: boolean }> {
  try {
    const res = await fetch(`${apiUrl}/api/v1/projects/verify?api_key=${encodeURIComponent(apiKey)}`)
    // Un 429 es el limite de peticiones del servidor: reintentar enseguida solo lo empeora, asi que se marca aparte
    if (res.status === 429) return { status: 'connection_error', rateLimited: true }
    if (!res.ok) return { status: 'connection_error' }

    const data = await res.json() as { status?: string; maintenance?: unknown }
    if (data.status === 'not_found' || data.status === 'ready' || data.status === 'domain_mismatch') {
      return data.maintenance === true ? { status: data.status, maintenance: true } : { status: data.status }
    }
    return { status: 'connection_error' }
  } catch {
    return { status: 'connection_error' }
  }
}

/**
 * `GET /projects/maintenance-status` (publico, sin JWT): estado del mantenimiento y mensaje del admin. Null si no se pudo
 * saber (red caida, 429, 5xx, respuesta rara): quien llama no cambia nada y lo intenta de nuevo despues.
 */
export async function fetchMaintenanceStatus(apiUrl: string, apiKey: string): Promise<MaintenanceStatus | null> {
  try {
    const res = await fetch(`${apiUrl}/api/v1/projects/maintenance-status?api_key=${encodeURIComponent(apiKey)}`)
    if (!res.ok) return null
    return parseMaintenanceStatus(await res.json())
  } catch {
    return null
  }
}

export const apiClient = {
  get:      <T>(path: string)                        => request<T>(path),
  /** GET autenticado que devuelve el cuerpo como Blob (mismos headers y manejo de errores que `get`). */
  getBlob:  (path: string)                           => request<Blob>(path, {}, 'blob'),
  post:     <T>(path: string, body: unknown, headers?: Record<string, string>) => request<T>(path, { method: 'POST', body: JSON.stringify(body), ...(headers ? { headers } : {}) }),
  postForm: <T>(path: string, formData: FormData)     => request<T>(path, { method: 'POST',   body: formData }),
  put:      <T>(path: string, body: unknown)          => request<T>(path, { method: 'PUT',    body: JSON.stringify(body) }),
  patch:    <T>(path: string, body: unknown)          => request<T>(path, { method: 'PATCH',  body: JSON.stringify(body) }),
  delete:   <T>(path: string)                         => request<T>(path, { method: 'DELETE' }),
}
