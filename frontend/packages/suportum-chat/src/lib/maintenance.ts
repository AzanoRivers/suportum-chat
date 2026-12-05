// Modo mantenimiento (f28). Funciones puras, sin React ni stores. Contrato: backend/features/27-feature-maintenance-mode.md.
//
// El admin activa el mantenimiento desde "Danger zone". Mientras dura, client y agent reciben `503 MAINTENANCE` y el handshake
// del socket se rechaza. El widget muestra una ventana modal de mantenimiento ENCIMA del login (nunca lo reemplaza): al pulsar
// Ok queda el login normal, donde los admin siguen entrando.

/** Codigo de error del servidor (HTTP 503 y rechazo del handshake del socket). Unica constante: si el backend cambia, se ajusta aqui. */
export const MAINTENANCE_CODE = 'MAINTENANCE'
/** Eventos de Socket.IO (nombres de la spec backend 27, regla 5). */
export const MAINTENANCE_STARTED_EVENT = 'maintenance:started'
export const MAINTENANCE_ENDED_EVENT = 'maintenance:ended'
/** Maximo del mensaje del admin (el servidor rechaza mas con 422). */
export const MAINTENANCE_MESSAGE_MAX = 200

export interface MaintenanceStatus {
  maintenance: boolean
  message: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cleanMessage(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text === '' ? null : text.slice(0, MAINTENANCE_MESSAGE_MAX)
}

/** `GET /projects/maintenance-status` y respuesta de `PUT /projects/maintenance`: `{ maintenance, message }`. Cualquier otra cosa es null. */
export function parseMaintenanceStatus(raw: unknown): MaintenanceStatus | null {
  if (!isRecord(raw) || typeof raw.maintenance !== 'boolean') return null
  return { maintenance: raw.maintenance, message: raw.maintenance ? cleanMessage(raw.message) : null }
}

/** Codigo de error de un cuerpo `{ error: { code } }`, o null. */
function errorCode(body: unknown): string | null {
  if (!isRecord(body) || !isRecord(body.error)) return null
  return typeof body.error.code === 'string' ? body.error.code : null
}

/** True si la respuesta HTTP es el 503 de mantenimiento. */
export function isMaintenanceResponse(status: number, body: unknown): boolean {
  return status === 503 && errorCode(body) === MAINTENANCE_CODE
}

/**
 * Mensaje del admin dentro del cuerpo del 503. La spec dice "cuerpo con `message`" sin fijar la ubicacion exacta: se acepta en
 * la raiz, dentro de `error` o dentro de `detail`.
 */
export function extractMaintenanceMessage(body: unknown): string | null {
  if (!isRecord(body)) return null
  const fromRoot = cleanMessage(body.message)
  if (fromRoot !== null) return fromRoot
  if (isRecord(body.error)) {
    const fromError = cleanMessage(body.error.message)
    if (fromError !== null) return fromError
  }
  if (isRecord(body.detail)) return cleanMessage(body.detail.message)
  return null
}

/** Payload del evento `maintenance:started` (`{ message? }`). */
export function extractEventMessage(payload: unknown): string | null {
  return isRecord(payload) ? cleanMessage(payload.message) : null
}

/**
 * True si el error de `connect_error` del socket es el rechazo por mantenimiento. El servidor lo manda como texto del error
 * (`MAINTENANCE`), como JSON `{"code":"MAINTENANCE"}` (igual que los demas rechazos de auth) o en `err.data.code`.
 */
export function isMaintenanceSocketError(err: unknown): boolean {
  if (!isRecord(err) && !(err instanceof Error)) return false
  const message = (err as { message?: unknown }).message
  if (typeof message === 'string') {
    if (message.trim() === MAINTENANCE_CODE) return true
    try {
      const parsed: unknown = JSON.parse(message)
      if (isRecord(parsed) && parsed.code === MAINTENANCE_CODE) return true
    } catch {
      // No es JSON: se mira `data`
    }
  }
  const data = (err as { data?: unknown }).data
  return isRecord(data) && data.code === MAINTENANCE_CODE
}

/** Payload del evento `error` del socket (`{ code }`): el servidor lo emite antes de rechazar el handshake por mantenimiento. */
export function isMaintenanceErrorPayload(payload: unknown): boolean {
  return isRecord(payload) && payload.code === MAINTENANCE_CODE
}

/** Separacion minima entre dos consultas de estado por un `connect_error` (el socket reintenta cada 1 a 5 s). */
export const MAINTENANCE_PROBE_GAP_MS = 15_000

/** Texto del mensaje listo para enviar: recortado y acotado; vacio se omite. */
export function cleanMaintenanceInput(text: string): string {
  return text.trim().slice(0, MAINTENANCE_MESSAGE_MAX)
}

/** Cuerpo de `PUT /projects/maintenance`. El mensaje solo viaja al activar y si hay texto. */
export function buildMaintenanceBody(enabled: boolean, message: string): { enabled: boolean; message?: string } {
  const text = cleanMaintenanceInput(message)
  return enabled && text !== '' ? { enabled, message: text } : { enabled }
}

/** Confirmacion de activar: el texto escrito debe ser el nombre del proyecto (sin importar espacios de los bordes). */
export function projectNameMatches(typed: string, projectName: string | null | undefined): boolean {
  const expected = (projectName ?? '').trim()
  return expected !== '' && typed.trim() === expected
}

// ── Ventana de mantenimiento ──────────────────────────────────────

export interface MaintenanceState {
  /** El proyecto esta en mantenimiento, segun lo ultimo que supo el widget. */
  enabled: boolean
  message: string | null
  /** La ventana modal esta abierta (encima del login). */
  open: boolean
}

export const MAINTENANCE_IDLE: MaintenanceState = { enabled: false, message: null, open: false }

/**
 * Que abre o cierra la ventana:
 * - `initial`: al abrir el widget el servidor dijo que hay mantenimiento (`/projects/verify` o el estado publico).
 * - `login_503`: un login valido de un no admin recibio 503 (el intento no inicia sesion).
 * - `expelled`: la sesion de client o agent se cerro por mantenimiento (503 en cualquier llamada, handshake rechazado o
 *   `maintenance:started`).
 * - `ok`: el usuario cerro la ventana.
 * - `status`: estado consultado (mensaje del admin, o que ya termino). No abre la ventana.
 * - `ended`: el servidor aviso que termino (`maintenance:ended`).
 */
export type MaintenanceEvent =
  | { type: 'initial' | 'login_503' | 'expelled'; message?: string | null }
  | { type: 'ok' | 'ended' }
  | { type: 'status'; status: MaintenanceStatus }

export function maintenanceReduce(state: MaintenanceState, event: MaintenanceEvent): MaintenanceState {
  switch (event.type) {
    case 'initial':
    case 'login_503':
    case 'expelled': {
      // Un evento sin texto no borra el mensaje que ya se conocia.
      const message = event.message ?? state.message
      return state.enabled && state.open && state.message === message ? state : { enabled: true, message, open: true }
    }
    case 'ok':
      return state.open ? { ...state, open: false } : state
    case 'ended':
      return state.enabled || state.open || state.message !== null ? MAINTENANCE_IDLE : state
    case 'status': {
      if (!event.status.maintenance) return state.enabled || state.open || state.message !== null ? MAINTENANCE_IDLE : state
      return state.enabled && state.message === event.status.message ? state : { ...state, enabled: true, message: event.status.message }
    }
  }
}

/** La ventana se ve encima del login y de la app de client y agent; el admin nunca la ve. */
export function showMaintenanceDialog({ open, role }: { open: boolean; role: string | null }): boolean {
  return open && role !== 'admin'
}

/** La franja "Mantenimiento activo" la ve el admin con sesion mientras dure. */
export function showMaintenanceStrip({ enabled, role }: { enabled: boolean; role: string | null }): boolean {
  return enabled && role === 'admin'
}

/** Hay que pedir el mensaje del admin: la ventana esta abierta y solo se supo del mantenimiento por un booleano. */
export function needsMessageFetch({ open, message }: Pick<MaintenanceState, 'open' | 'message'>, hasToken: boolean): boolean {
  return open && message === null && !hasToken
}
