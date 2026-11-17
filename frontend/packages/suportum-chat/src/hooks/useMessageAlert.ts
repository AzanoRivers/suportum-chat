import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useWidgetStore } from '../store/widgetStore'
import { useNotificationStore } from '../store/notificationStore'
import { useBanStore } from '../store/banStore'
import { getSocket } from '../lib/socket'
import { playChatAlert } from '../lib/chatAlert'

/**
 * Con el widget abierto (o minimizado) y la sesion verificada, cada message:notify del servidor
 * (mensaje de otra persona en un chat directo o de Soporte) se registra como "sin leer" en
 * notificationStore, salvo que el usuario ya este viendo esa sala. Ademas, con el widget
 * minimizado suena y marca la barra. Cerrado del todo no escucha: no mantiene un socket abierto
 * para un widget que el visitante cerro.
 */
export function useMessageAlert(apiKey: string): void {
  const token = useAuthStore((s) => s.token)
  const isVerified = useAuthStore((s) => s.isVerified)
  const isOpen = useWidgetStore((s) => s.isOpen)
  const role = useAuthStore((s) => s.role)
  const banned = useBanStore((s) => s.banned)
  // Un agente bloqueado no puede hacer nada: tampoco se le avisa de mensajes nuevos
  const mutedByBan = banned && role === 'agent'

  useEffect(() => {
    if (!token || !apiKey || !isVerified || !isOpen || mutedByBan) return
    const socket = getSocket(token, apiKey)
    const onNotify = (data: { room_id?: string }) => {
      const roomId = data?.room_id
      if (!roomId) return
      const notifications = useNotificationStore.getState()
      if (notifications.activeRoomId === roomId) return
      notifications.addUnread(roomId)
      const widget = useWidgetStore.getState()
      if (widget.isMinimized) {
        widget.markNewMessages()
        void playChatAlert()
      }
    }
    socket.on('message:notify', onNotify)
    return () => {
      socket.off('message:notify', onNotify)
    }
  }, [token, apiKey, isVerified, isOpen, mutedByBan])
}
