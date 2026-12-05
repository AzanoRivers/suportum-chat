import { useEffect, useRef } from 'react'
import { useAuthStore } from '../store/authStore'
import { applyMaintenanceStatus, enterMaintenance, leaveMaintenance, useMaintenanceStore } from '../store/maintenanceStore'
import { fetchMaintenanceStatus } from '../lib/api'
import { getSocket } from '../lib/socket'
import {
  MAINTENANCE_ENDED_EVENT,
  MAINTENANCE_PROBE_GAP_MS,
  MAINTENANCE_STARTED_EVENT,
  extractEventMessage,
  isMaintenanceErrorPayload,
  needsMessageFetch,
} from '../lib/maintenance'

/**
 * Mantiene al dia el estado del mantenimiento (f28). Ya no hay revision periodica: el login siempre esta disponible detras de la
 * ventana, asi que si el mantenimiento termina un login de client o agent simplemente funciona.
 *
 * - Ventana abierta sin sesion y sin texto del admin (solo se supo por `/projects/verify`): una consulta a
 *   `GET /projects/maintenance-status` trae el mensaje (o dice que ya termino).
 * - Admin con sesion verificada: una consulta para mostrar la franja "Mantenimiento activo".
 * - Con socket (sesion abierta): `maintenance:started` expulsa a client y agent (sesion local limpia y ventana encima del
 *   login) y `maintenance:ended` retira el aviso. El servidor rechaza el handshake emitiendo antes `error` con
 *   `{ code: 'MAINTENANCE' }`; como un rechazo llega al cliente como un `connect_error` generico, ante cualquiera se consulta el
 *   estado publico (con separacion minima) para no quedar reintentando en silencio.
 */
export function useMaintenanceWatch(apiUrl: string, apiKey: string): void {
  const token = useAuthStore((s) => s.token)
  const role = useAuthStore((s) => s.role)
  const isVerified = useAuthStore((s) => s.isVerified)
  const open = useMaintenanceStore((s) => s.open)
  const message = useMaintenanceStore((s) => s.message)
  const lastProbe = useRef(0)

  const wantsMessage = needsMessageFetch({ open, message }, token !== null)
  useEffect(() => {
    if (!wantsMessage || !apiUrl || !apiKey) return
    let cancelled = false
    void fetchMaintenanceStatus(apiUrl, apiKey).then((status) => {
      if (!cancelled && status !== null) applyMaintenanceStatus(status)
    })
    return () => { cancelled = true }
  }, [wantsMessage, apiUrl, apiKey])

  const isAdmin = role === 'admin' && isVerified
  useEffect(() => {
    if (!isAdmin || !apiUrl || !apiKey) return
    let cancelled = false
    void fetchMaintenanceStatus(apiUrl, apiKey).then((status) => {
      if (!cancelled && status !== null) applyMaintenanceStatus(status)
    })
    return () => { cancelled = true }
  }, [isAdmin, apiUrl, apiKey])

  useEffect(() => {
    if (!token || !apiKey) return
    const socket = getSocket(token, apiKey)
    const onStarted = (payload: unknown) => enterMaintenance(extractEventMessage(payload))
    const onEnded = () => leaveMaintenance()
    const onError = (payload: unknown) => {
      if (isMaintenanceErrorPayload(payload)) enterMaintenance()
    }
    const onConnectError = () => {
      if (useAuthStore.getState().role === 'admin') return
      const now = Date.now()
      if (now - lastProbe.current < MAINTENANCE_PROBE_GAP_MS) return
      lastProbe.current = now
      void fetchMaintenanceStatus(apiUrl, apiKey).then((status) => {
        if (status !== null && status.maintenance) enterMaintenance(status.message)
      })
    }
    socket.on(MAINTENANCE_STARTED_EVENT, onStarted)
    socket.on(MAINTENANCE_ENDED_EVENT, onEnded)
    socket.on('error', onError)
    socket.on('connect_error', onConnectError)
    return () => {
      socket.off(MAINTENANCE_STARTED_EVENT, onStarted)
      socket.off(MAINTENANCE_ENDED_EVENT, onEnded)
      socket.off('error', onError)
      socket.off('connect_error', onConnectError)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, apiKey, apiUrl])
}
