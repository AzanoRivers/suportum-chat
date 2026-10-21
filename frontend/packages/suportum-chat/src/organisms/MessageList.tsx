import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Spinner } from '../atoms/Spinner'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/authStore'
import { type Message } from '../store/chatStore'
import { MessageBubble } from '../molecules/MessageBubble'
import { TypingIndicator } from '../molecules/TypingIndicator'
import { DateDivider } from '../molecules/DateDivider'
import { StatusMarker } from '../molecules/StatusMarker'

interface MessageListProps {
  messages: Message[]
  typingUsers: string[]
  onDeleteMessage?: (messageId: string) => void
  /** Hay mensajes mas viejos en el servidor. */
  hasMore?: boolean
  isLoadingMore?: boolean
  onLoadMore?: () => void
}

// Distancia al borde (px) para considerar que el usuario esta "al final" / "al inicio".
const BOTTOM_THRESHOLD = 80
const TOP_THRESHOLD = 120

type ListItem =
  | { type: 'date'; date: string; key: string }
  | { type: 'status'; status: string; key: string }
  | { type: 'message'; message: Message; key: string; isFirstInGroup: boolean; isLastInGroup: boolean }

function buildList(messages: Message[]): ListItem[] {
  const items: ListItem[] = []
  let lastDateKey = ''
  let prevUserId = ''

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    const dateKey = msg.created_at.slice(0, 10)

    if (dateKey !== lastDateKey) {
      items.push({ type: 'date', date: msg.created_at, key: `date-${dateKey}` })
      lastDateKey = dateKey
      prevUserId = ''
    }

    // Marca de cambio de estado: no es un mensaje de nadie y corta los grupos de mensajes.
    if (msg.content_type === 'system') {
      items.push({ type: 'status', status: msg.content, key: `msg-${msg.id}` })
      prevUserId = ''
      continue
    }

    const isFirstInGroup = msg.user_id !== prevUserId
    const nextMsg = messages[i + 1]
    const nextDateKey = nextMsg?.created_at.slice(0, 10)
    const isLastInGroup = !nextMsg || nextMsg.content_type === 'system'
      || nextMsg.user_id !== msg.user_id || nextDateKey !== dateKey

    items.push({ type: 'message', message: msg, key: `msg-${msg.id}`, isFirstInGroup, isLastInGroup })
    prevUserId = msg.user_id
  }

  return items
}

export function MessageList({
  messages, typingUsers, onDeleteMessage, hasMore = false, isLoadingMore = false, onLoadMore,
}: MessageListProps) {
  const { t } = useI18n()
  const userId = useAuthStore((s) => s.userId)
  const role = useAuthStore((s) => s.role)
  const listRef = useRef<HTMLDivElement>(null)
  const items = useMemo(() => buildList(messages), [messages])

  const atBottomRef = useRef(true)
  const prevRef = useRef({ firstId: '', lastId: '', scrollHeight: 0 })
  const onLoadMoreRef = useRef(onLoadMore)
  onLoadMoreRef.current = onLoadMore

  const maybeLoadMore = () => {
    const el = listRef.current
    if (!el || !hasMore || isLoadingMore || !onLoadMoreRef.current) return
    if (el.scrollTop <= TOP_THRESHOLD) onLoadMoreRef.current()
  }

  // Posicionamiento del scroll segun lo que cambio en la lista.
  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const prev = prevRef.current
    const firstId = messages[0]?.id ?? ''
    const lastId = messages[messages.length - 1]?.id ?? ''

    if (!lastId) {
      // Sala vacia o reiniciada: la proxima carga cuenta como inicial.
      prev.firstId = ''
      prev.lastId = ''
      return
    }

    if (!prev.lastId) {
      // Carga inicial: directo al final, sin animacion de recorrido.
      el.scrollTop = el.scrollHeight
      atBottomRef.current = true
    } else if (firstId !== prev.firstId && lastId === prev.lastId) {
      // Se antepuso una pagina vieja: mantener en pantalla lo que se estaba leyendo.
      el.scrollTop += el.scrollHeight - prev.scrollHeight
    } else if (lastId !== prev.lastId) {
      // Mensaje nuevo: seguir solo si ya se estaba al final o lo envio el usuario.
      const last = messages[messages.length - 1]
      if (atBottomRef.current || last.user_id === userId) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      }
    }

    prev.firstId = firstId
    prev.lastId = lastId
  }, [messages, userId])

  // Altura previa al proximo cambio (incluye indicador de escritura, etc.).
  useLayoutEffect(() => {
    if (listRef.current) prevRef.current.scrollHeight = listRef.current.scrollHeight
  })

  // Si el contenido no llena el panel (o se llego arriba), pedir la pagina anterior.
  useEffect(() => {
    maybeLoadMore()
  }, [messages.length, hasMore, isLoadingMore])

  const handleScroll = () => {
    const el = listRef.current
    if (!el) return
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_THRESHOLD
    maybeLoadMore()
  }

  return (
    <div ref={listRef} className="msg-list" onScroll={handleScroll}>
      {isLoadingMore && (
        <div className="msg-list__loading">
          <span className="msg-list__loading-pill">
            <Spinner size="sm" label={t('common.loading')} />
          </span>
        </div>
      )}
      {items.map((item) =>
        item.type === 'date' ? (
          <DateDivider key={item.key} date={item.date} />
        ) : item.type === 'status' ? (
          <StatusMarker key={item.key} status={item.status} />
        ) : (
          <MessageBubble
            key={item.key}
            message={item.message}
            isOwn={item.message.user_id === userId}
            isFirstInGroup={item.isFirstInGroup}
            isLastInGroup={item.isLastInGroup}
            onDelete={role === 'admin' ? onDeleteMessage : undefined}
          />
        )
      )}
      <TypingIndicator usernames={typingUsers} />
    </div>
  )
}
