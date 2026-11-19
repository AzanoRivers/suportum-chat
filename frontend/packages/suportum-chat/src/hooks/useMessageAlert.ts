import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useWidgetStore } from '../store/widgetStore'
import { useNotificationStore } from '../store/notificationStore'
import { useBanStore } from '../store/banStore'
import { getSocket } from '../lib/socket'
import { playChatAlert } from '../lib/chatAlert'

/**
 * Con la sesion verificada, cada message:notify del servidor (mensaje de otra persona en General, un chat
 * directo o Soporte) se registra como "sin leer" en notificationStore, salvo que el usuario ya este viendo esa
 * sala. Escucha tambien con el widget cerrado o minimizado (el socket y la sala personal siguen vivos): si no, un
 * mensaje llegado mientras estaba cerrado no dejaba el punto en el icono al volver a abrir. Con el widget
 * minimizado ademas suena y marca la barra.
 */
export function useMessageAlert(apiKey: string): void {
  const token = useAuthStore((s) => s.token)
  const isVerified = useAuthStore((s) => s.isVerified)
  const role = useAuthStore((s) => s.role)
  const banned = useBanStore((s) => s.banned)
  // Un agente bloqueado no puede hacer nada: tampoco se le avisa de mensajes nuevos
  const mutedByBan = banned && role === 'agent'

  useEffect(() => {
    if (!token || !apiKey || !isVerified || mutedByBan) return
    const socket = getSocket(token, apiKey)
    const onNotify = (data: { room_id?: string }) => {
      const roomId = data?.room_id
      if (!roomId) return
      if (!useNotificationStore.getState().notifyIncoming(roomId)) return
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
  }, [token, apiKey, isVerified, mutedByBan])
}
