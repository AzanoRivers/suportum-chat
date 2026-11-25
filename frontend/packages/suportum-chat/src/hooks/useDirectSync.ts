import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useBanStore } from '../store/banStore'
import { useInboxStore, type DirectChat } from '../store/inboxStore'
import { claimListOwner } from '../store/sessionReset'
import { getSocket } from '../lib/socket'
import { fetchInbox } from '../lib/inboxApi'

/**
 * Sincronizacion global del Buzon, montada en FloatingWidget junto a useMessageAlert: vive aunque el widget este cerrado
 * o minimizado (el socket y la sala personal siguen activos). Con la sesion verificada carga los chats en silencio
 * (de ahi sale el punto de no leidos del icono), aplica direct:updated (upsert) y direct:removed (quitar) y vuelve a
 * pedir la lista al reconectar, porque lo ocurrido sin conexion no llega por socket. Al cerrar sesion el reset de
 * sessionReset lo limpia todo.
 */
export function useDirectSync(apiUrl: string, apiKey: string): void {
  const token = useAuthStore((s) => s.token)
  const isVerified = useAuthStore((s) => s.isVerified)
  const role = useAuthStore((s) => s.role)
  const userId = useAuthStore((s) => s.userId)
  const banned = useBanStore((s) => s.banned)
  // Un agente bloqueado no puede hacer nada (ve solo el aviso): tampoco se sincroniza su Buzon.
  const mutedByBan = banned && role === 'agent'

  useEffect(() => {
    if (!token || !apiKey || !isVerified || mutedByBan) return
    // Si cambio el usuario o el proyecto se descartan los datos del anterior antes de pedir los nuevos.
    claimListOwner(apiUrl)
    void fetchInbox()

    const socket = getSocket(token, apiKey)
    const onUpdated = (data: { chat?: DirectChat }) => {
      if (data?.chat?.id) useInboxStore.getState().upsertChat(data.chat)
    }
    const onRemoved = (data: { id?: string }) => {
      if (data?.id) useInboxStore.getState().removeChat(data.id)
    }
    const onConnect = () => { void fetchInbox() }

    socket.on('direct:updated', onUpdated)
    socket.on('direct:removed', onRemoved)
    socket.on('connect', onConnect)
    return () => {
      socket.off('direct:updated', onUpdated)
      socket.off('direct:removed', onRemoved)
      socket.off('connect', onConnect)
    }
  }, [token, apiKey, apiUrl, isVerified, mutedByBan, userId])
}
