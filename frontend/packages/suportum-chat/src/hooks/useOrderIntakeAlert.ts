import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useBanStore } from '../store/banStore'
import { useNotificationStore } from '../store/notificationStore'
import { useOrderViewStore } from '../store/orderViewStore'
import type { Order } from '../store/orderStore'
import { getSocket } from '../lib/socket'
import { countsForLauncher } from '../lib/orderIntake'

/**
 * Insignia del icono de Ordenes para el staff (agent y admin). Montada en FloatingWidget junto a useMessageAlert: vive
 * aunque la app Ordenes no este abierta. Se une a la sala `orders:board` (tambien tras reconectar, porque el servidor
 * pierde las salas) y cada `order:updated` con `action: "created"` de otra persona suma al contador de notificationStore
 * si la app no esta abierta o su lista no esta en la pagina 1. Abrir la app limpia el contador. Sin sonido. Un cliente
 * no se une a la sala: no hace nada.
 */
export function useOrderIntakeAlert(apiKey: string): void {
  const token = useAuthStore((s) => s.token)
  const isVerified = useAuthStore((s) => s.isVerified)
  const role = useAuthStore((s) => s.role)
  const userId = useAuthStore((s) => s.userId)
  const banned = useBanStore((s) => s.banned)
  const staff = role === 'agent' || role === 'admin'
  // Un agente bloqueado no puede hacer nada: tampoco se le avisa.
  const muted = banned && role === 'agent'

  useEffect(() => {
    if (!token || !apiKey || !isVerified || !staff || muted) return
    const socket = getSocket(token, apiKey)
    const join = () => { socket.emit('room:join', { room_id: 'orders:board' }) }
    const onUpdated = (data: { order?: Order; action?: string }) => {
      const order = data?.order
      if (data?.action !== 'created' || !order?.id) return
      const ok = countsForLauncher({
        ordersOpen: useNotificationStore.getState().ordersOpen,
        page: useOrderViewStore.getState().page,
        orderClientId: order.client_id,
        userId,
      })
      if (ok) useNotificationStore.getState().addNewOrder(order.id)
    }
    join()
    socket.on('connect', join)
    socket.on('order:updated', onUpdated)
    return () => {
      socket.off('connect', join)
      socket.off('order:updated', onUpdated)
    }
  }, [token, apiKey, isVerified, staff, muted, userId])
}
