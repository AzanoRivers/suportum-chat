import { useEffect, useRef } from 'react'
import { useAuthStore } from '../store/authStore'
import { loseSession } from '../store/sessionNoticeStore'
import { getSocket } from '../lib/socket'
import { tryRefreshToken } from '../lib/api'
import {
  SESSION_EXPIRED_EVENT,
  createSocketAuthHandler,
  isServerDisconnect,
  isSocketAuthExpired,
  parseRefreshAck,
  rejectedEvent,
  type SendOutcome,
} from '../lib/socketAuth'
import type { CheckSession } from './useSessionWatch'

const REFRESH_ACK_TIMEOUT_MS = 5000

/**
 * Obedece al servidor en la sesion del socket. El backend decide cuando vence el token (rechaza los eventos con
 * AUTH_TOKEN_EXPIRED, avisa antes con `session:expired` y desconecta tras una gracia): aqui no se calcula ninguna
 * expiracion. Ante el aviso o el rechazo renueva por REST (/auth/refresh), actualiza el token en el store y emite
 * `auth:refresh`. Si falla, usa el flujo de sesion perdida (loseSession: aviso animado y luego clearSession; el efecto
 * de FloatingWidget resetea stores y llama clearListOwner).
 *
 * Si el token cambia por otra via (renovacion silenciosa de useSessionWatch) con el socket conectado, lo envia con
 * `auth:refresh` para que el servidor reprograme su aviso. Ante una desconexion por auth pregunta a `checkSession`
 * (/auth/session): si la sesion sigue valida reconecta, si no, el aviso de expiracion ya lo arranco el chequeo.
 */
export function useSocketAuth(apiKey: string, checkSession: CheckSession): void {
  const token = useAuthStore((s) => s.token)
  // Ultimo token que el servidor conoce para este socket (el del handshake, o el ultimo enviado con auth:refresh)
  const knownToken = useRef<string | null>(null)

  useEffect(() => {
    if (!token || !apiKey) {
      knownToken.current = null
      return
    }
    const socket = getSocket(token, apiKey)
    if (knownToken.current === null) knownToken.current = token

    const sendRefresh = (fresh: string) =>
      new Promise<SendOutcome>((resolve) => {
        knownToken.current = fresh
        socket.timeout(REFRESH_ACK_TIMEOUT_MS).emit('auth:refresh', { token: fresh }, (err: unknown, ack: unknown) => {
          resolve(err ? 'no_ack' : parseRefreshAck(ack))
        })
      })

    // Token cambiado desde afuera con el socket abierto: el servidor aun tiene el exp anterior
    if (socket.connected && knownToken.current !== token) {
      void sendRefresh(token).then((outcome) => { if (outcome === 'rejected') loseSession() })
    }

    const handle = createSocketAuthHandler({
      renewToken: async () => {
        const ok = await tryRefreshToken()
        return ok ? useAuthStore.getState().token : null
      },
      sendRefresh,
      logout: loseSession,
      retry: (event) => { socket.emit(event, {}) },
    })

    const onError = (data: unknown) => {
      if (isSocketAuthExpired(data)) void handle(rejectedEvent(data))
    }
    // Aviso proactivo del servidor: renovar ahora, sin esperar a que el usuario haga algo
    const onSessionExpired = () => { void handle(null) }
    const onDisconnect = (reason: unknown) => {
      if (!isServerDisconnect(reason)) return
      void checkSession('auth_disconnect').then((kind) => {
        // 'expired': el chequeo ya arranco el aviso. 'maintenance': ya se cerro la sesion y se muestra la pagina de
        // mantenimiento. Cualquier otro resultado: la sesion no se perdio, reconectar.
        if (kind !== 'expired' && kind !== 'maintenance' && useAuthStore.getState().token) socket.connect()
      })
    }
    socket.on('error', onError)
    socket.on(SESSION_EXPIRED_EVENT, onSessionExpired)
    socket.on('disconnect', onDisconnect)
    return () => {
      socket.off('error', onError)
      socket.off(SESSION_EXPIRED_EVENT, onSessionExpired)
      socket.off('disconnect', onDisconnect)
    }
  }, [token, apiKey, checkSession])
}
