// Sesion del socket: el BACKEND decide cuando vence el token (ver sockets/auth_guard.py). Aqui no se calcula ninguna
// expiracion: solo se obedece. Ante AUTH_TOKEN_EXPIRED por socket se renueva el token por REST, se envia `auth:refresh`
// y se reintenta el evento rechazado si es simple. Si la renovacion falla, o el servidor desconecta, se cierra sesion.

export const AUTH_EXPIRED_CODE = 'AUTH_TOKEN_EXPIRED'
export const AUTH_REVOKED_CODE = 'AUTH_SESSION_REVOKED'
/** Evento del servidor: el token del socket llego a su vencimiento sin un `auth:refresh` valido. */
export const SESSION_EXPIRED_EVENT = 'session:expired'

// Motivo con el que el cliente de socket.io informa que fue el servidor quien cerro la conexion (la gracia vencio).
const SERVER_DISCONNECT_REASON = 'io server disconnect'

// Eventos que se pueden reintentar solos porque no llevan datos propios. El servidor solo informa el nombre del evento
// rechazado, no su contenido: `message:send`, `room:join`, etc. NO se reintentan (el usuario reenvia, y la sala se vuelve
// a unir al reabrirla).
export const RETRIABLE_EVENTS: ReadonlySet<string> = new Set(['ban:state'])

export type SendOutcome = 'ok' | 'rejected' | 'no_ack'

/** True si el payload del evento `error` del socket indica token vencido o sesion revocada. */
export function isSocketAuthExpired(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false
  const code = (data as { code?: unknown }).code
  return code === AUTH_EXPIRED_CODE || code === AUTH_REVOKED_CODE
}

/** Nombre del evento que el servidor rechazo, o null si no vino. */
export function rejectedEvent(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null
  const event = (data as { event?: unknown }).event
  return typeof event === 'string' && event ? event : null
}

/** True si la desconexion la inicio el servidor (no hay reconexion automatica: la sesion ya no es valida). */
export function isServerDisconnect(reason: unknown): boolean {
  return reason === SERVER_DISCONNECT_REASON
}

/** Interpreta la respuesta (ack) de `auth:refresh`. Sin respuesta valida: 'no_ack'. */
export function parseRefreshAck(ack: unknown): SendOutcome {
  if (typeof ack !== 'object' || ack === null) return 'no_ack'
  const ok = (ack as { ok?: unknown }).ok
  if (ok === true) return 'ok'
  if (ok === false) return 'rejected'
  return 'no_ack'
}

export interface SocketAuthDeps {
  /** Renueva el token por REST (/auth/refresh) y devuelve el token nuevo, o null si no se pudo. */
  renewToken: () => Promise<string | null>
  /** Envia `auth:refresh` por el socket y devuelve el resultado del ack. */
  sendRefresh: (token: string) => Promise<SendOutcome>
  /** Flujo de logout existente. */
  logout: () => void
  /** Vuelve a emitir un evento simple rechazado. */
  retry: (event: string) => void
}

/**
 * Crea el manejador de AUTH_TOKEN_EXPIRED. Varios rechazos seguidos comparten una sola renovacion; los eventos
 * reintentables que llegaron mientras tanto se reintentan una vez al terminar. Nunca lanza.
 */
export function createSocketAuthHandler(deps: SocketAuthDeps): (event: string | null) => Promise<void> {
  let inFlight = false
  const pending = new Set<string>()

  return async (event) => {
    if (event && RETRIABLE_EVENTS.has(event)) pending.add(event)
    if (inFlight) return
    inFlight = true
    try {
      const token = await deps.renewToken()
      if (!token) {
        pending.clear()
        deps.logout()
        return
      }
      const outcome = await deps.sendRefresh(token)
      if (outcome === 'rejected') {
        pending.clear()
        deps.logout()
        return
      }
      // 'no_ack': sin respuesta no se asume nada. Si el token no llego, el servidor desconecta y se cierra sesion.
      if (outcome === 'ok') {
        for (const name of pending) deps.retry(name)
      }
      pending.clear()
    } catch {
      pending.clear()
      deps.logout()
    } finally {
      inFlight = false
    }
  }
}
