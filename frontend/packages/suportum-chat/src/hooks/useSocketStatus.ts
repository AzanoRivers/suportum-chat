import { useCallback, useEffect, useState } from 'react'
import type { Socket } from 'socket.io-client'

// Sin conexion menos de GRACE_MS no se avisa (evita un parpadeo en la conexion inicial).
const GRACE_MS = 2000
// Si tras este tiempo sigue sin conexion, se muestra el error de conexion.
export const CONNECTION_DEADLINE_MS = 15000

export type ConnectionPhase = 'ok' | 'reconnecting' | 'error'

/**
 * Estado reactivo de la conexion del socket: ok, reconnecting (reintentando, a partir de
 * GRACE_MS sin conexion) o error (a partir de 15 s). retry() reabre la conexion y reinicia
 * el plazo.
 */
export function useSocketStatus(socket: Socket | null) {
  const [connected, setConnected] = useState(socket?.connected ?? false)
  const [phase, setPhase] = useState<ConnectionPhase>('ok')
  const [cycle, setCycle] = useState(0)

  useEffect(() => {
    if (!socket) {
      setConnected(false)
      return
    }
    setConnected(socket.connected)

    const onUp = () => setConnected(true)
    const onDown = () => setConnected(false)
    socket.on('connect', onUp)
    socket.on('disconnect', onDown)
    socket.on('connect_error', onDown)
    return () => {
      socket.off('connect', onUp)
      socket.off('disconnect', onDown)
      socket.off('connect_error', onDown)
    }
  }, [socket])

  useEffect(() => {
    // Sin socket (aun sin sesion) no hay conexion que vigilar.
    if (connected || !socket) {
      setPhase('ok')
      return
    }
    const reconnectingTimer = setTimeout(() => setPhase('reconnecting'), GRACE_MS)
    const errorTimer = setTimeout(() => setPhase('error'), CONNECTION_DEADLINE_MS)
    return () => {
      clearTimeout(reconnectingTimer)
      clearTimeout(errorTimer)
    }
  }, [connected, socket, cycle])

  const retry = useCallback(() => {
    setCycle((c) => c + 1)
    setPhase('reconnecting')
    socket?.connect()
  }, [socket])

  return { isConnected: connected, phase, retry }
}
