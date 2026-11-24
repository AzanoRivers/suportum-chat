import { io, Socket } from 'socket.io-client'
import { useAuthStore } from '../store/authStore'
import { loseSession } from '../store/sessionNoticeStore'
import { getBaseUrl } from './config'

let globalSocket: Socket | null = null

export function getSocket(token: string, apiKey: string): Socket {
  if (!globalSocket) {
    globalSocket = io(`${getBaseUrl()}/${apiKey}`, {
      // Callback: cada reconexion lee el token vigente. Un objeto fijo reenviaba el token
      // vencido tras un rato de inactividad y el servidor cerraba el socket en bucle.
      auth: (cb) => cb({ token: useAuthStore.getState().token ?? token }),
      transports: ['websocket'],
      // Sin tope de intentos: tras 10 el socket se rendia y la app quedaba muerta hasta recargar.
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    })

    globalSocket.on('connect_error', (err) => {
      try {
        const data = JSON.parse(err.message)
        if (['AUTH_TOKEN_INVALID', 'AUTH_TOKEN_EXPIRED', 'AUTH_SESSION_REVOKED', 'FORBIDDEN'].includes(data.code)) {
          loseSession()
        }
      } catch {
        // Error de red - dejar que reconnect lo intente
      }
    })
  }
  return globalSocket
}

export function disconnectSocket() {
  globalSocket?.disconnect()
  globalSocket = null
}
