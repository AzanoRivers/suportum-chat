import { useEffect, useRef, useState } from 'react'
import { apiClient } from '../lib/api'
import { useAuthStore } from '../store/authStore'
import { useChatStore, type Message } from '../store/chatStore'
import { useNotificationStore } from '../store/notificationStore'
import { isDirectSocketError } from '../lib/directErrors'
import { useSocket } from './useSocket'
import { useSocketStatus } from './useSocketStatus'

// Respuesta del servidor a un comando de accion (/changestatus, /ban, /unban), solo para quien lo ejecuto.
export interface CommandResult {
  command: string
  ok: boolean
  code?: string
  status?: string
  statuses?: string[]
  /** Usuario al que se aplico (o intento aplicar) /ban o /unban. */
  user?: string
  /** Vencimiento del bloqueo (ISO), o null si es permanente. */
  until?: string | null
  /** Largo maximo del motivo, cuando el servidor lo rechaza por largo (REASON_TOO_LONG). */
  max_length?: number
}

export function useChat(roomId: string, apiUrl: string, apiKey: string) {
  const socket = useSocket(apiKey)
  const connection = useSocketStatus(socket)
  const token = useAuthStore((s) => s.token)
  const {
    addMessage, setHistory, prependHistory, setLoadingMore, setTyping, removeMessage, clearRoom,
    messagesByRoom, typingByRoom, hasMoreByRoom, loadingMoreByRoom,
  } = useChatStore()

  const messages = messagesByRoom[roomId] ?? []
  const hasMore = hasMoreByRoom[roomId] ?? false
  const isLoadingMore = loadingMoreByRoom[roomId] ?? false
  const typingUsers = typingByRoom[roomId] ?? []
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [commandResult, setCommandResult] = useState<CommandResult | null>(null)
  // Codigo del ultimo error de envio del servidor (chat directo cerrado, destinatario desactivado...), o null.
  const [sendError, setSendError] = useState<string | null>(null)

  // Mientras el chat esta montado el usuario lo esta viendo: sus avisos se descartan y los
  // nuevos mensajes de esta sala no cuentan como sin leer.
  useEffect(() => {
    const { setActiveRoom, markRead } = useNotificationStore.getState()
    setActiveRoom(roomId)
    markRead(roomId)
    return () => setActiveRoom(null)
  }, [roomId])

  useEffect(() => {
    if (!socket) return

    socket.emit('room:join', { room_id: roomId })

    const onMessageNew = (msg: Message) => {
      if (msg.room_id === roomId) {
        addMessage(roomId, msg)
      }
    }

    const onMessageHistory = (data: { room_id: string; messages: Message[]; has_more?: boolean }) => {
      if (data.room_id === roomId) {
        setHistory(roomId, data.messages, data.has_more ?? false)
      }
    }

    const onMessageHistoryMore = (data: { room_id: string; messages: Message[]; has_more?: boolean }) => {
      if (data.room_id === roomId) {
        prependHistory(roomId, data.messages, data.has_more ?? false)
      }
    }

    const onTyping = (data: { username: string; active: boolean }) => {
      setTyping(roomId, data.username, data.active)
    }

    const onMessageDeleted = (data: { message_id: string; room_id: string }) => {
      if (data.room_id === roomId) removeMessage(roomId, data.message_id)
    }

    // El servidor rechaza un envio con `error {code}`: solo los errores de los chats directos se muestran aqui.
    const onError = (data: { code?: string }) => {
      if (isDirectSocketError(data?.code)) setSendError(data.code)
    }

    socket.on('message:new', onMessageNew)
    socket.on('message:history', onMessageHistory)
    socket.on('message:history_more', onMessageHistoryMore)
    socket.on('typing', onTyping)
    socket.on('message:deleted', onMessageDeleted)
    socket.on('command:result', setCommandResult)
    socket.on('error', onError)

    return () => {
      socket.emit('room:leave', { room_id: roomId })
      socket.off('message:new', onMessageNew)
      socket.off('message:history', onMessageHistory)
      socket.off('message:history_more', onMessageHistoryMore)
      socket.off('typing', onTyping)
      socket.off('message:deleted', onMessageDeleted)
      socket.off('command:result', setCommandResult)
      socket.off('error', onError)

      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current)
        typingTimeoutRef.current = null
      }

      // Al salir de la sala se descarta lo cargado: al volver siempre se parte de la
      // ultima pagina y desde el final, sin reutilizar un historial largo ya expandido.
      clearRoom(roomId)
    }
  }, [socket, roomId, addMessage, setHistory, prependHistory, setTyping, removeMessage, clearRoom])

  // Pide la pagina anterior al mensaje mas viejo cargado. Un solo pedido a la vez.
  const loadMore = () => {
    if (!socket || !hasMore || isLoadingMore || messages.length === 0) return
    setLoadingMore(roomId, true)
    socket.emit('message:load_more', { room_id: roomId, before_id: messages[0].id })
  }

  const sendMessage = (content: string) => {
    socket?.emit('message:send', { room_id: roomId, content })
  }

  const sendImage = async (file: File, caption?: string): Promise<void> => {
    if (!token) return
    const form = new FormData()
    form.append('file', file)
    if (caption) form.append('content', caption)
    // apiClient renueva el access token (15 min) ante AUTH_TOKEN_EXPIRED y reintenta.
    // El mensaje llega por socket (message:new), la respuesta HTTP no se usa.
    try {
      await apiClient.postForm(`/api/v1/upload/${roomId}`, form)
    } catch {
      // ApiError ya limpia la sesion si el refresh falla; no se propaga al input.
    }
  }

  const handleTyping = () => {
    if (!socket) return
    socket.emit('typing:start', { room_id: roomId })
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current)
    typingTimeoutRef.current = setTimeout(() => {
      socket.emit('typing:stop', { room_id: roomId })
    }, 1500)
  }

  const deleteMessage = (messageId: string) => {
    socket?.emit('message:delete', { room_id: roomId, message_id: messageId })
  }

  return {
    messages,
    typingUsers,
    sendMessage,
    sendImage,
    handleTyping,
    deleteMessage,
    commandResult,
    clearCommandResult: () => setCommandResult(null),
    sendError,
    clearSendError: () => setSendError(null),
    hasMore,
    isLoadingMore,
    loadMore,
    isConnected: connection.isConnected,
    connectionPhase: connection.phase,
    reconnect: connection.retry,
  }
}
