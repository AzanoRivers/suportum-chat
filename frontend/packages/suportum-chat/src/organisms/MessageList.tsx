import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown } from 'lucide-react'
import { Spinner } from '../atoms/Spinner'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/authStore'
import { useTodayKey } from '../hooks/useTodayKey'
import { formatDayLabel, localDayKey } from '../lib/dayLabel'
import { canDeleteMessage } from '../lib/messageActions'
import { useScopeRoot } from '../atoms/ScopeRootContext'
import { eventPath, pathFindMatch } from '../lib/domScope'
import { addScopedListener } from '../lib/scopeEvents'
import { type Message } from '../store/chatStore'
import { MessageBubble } from '../molecules/MessageBubble'
import { TypingIndicator } from '../molecules/TypingIndicator'
import { DateDivider } from '../molecules/DateDivider'
import { StatusMarker } from '../molecules/StatusMarker'
import { ConfirmDialog, type ConfirmOutcome } from '../molecules/ConfirmDialog'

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
// Distancia al final (px) desde la que aparece la flecha de "ir al mas reciente". Mayor que BOTTOM_THRESHOLD
// para que no parpadee cuando el usuario solo se separa un poco del final.
const JUMP_THRESHOLD = 240

type ListItem =
  | { type: 'date'; dayKey: string; key: string }
  | { type: 'status'; status: string; username: string; key: string }
  | { type: 'message'; message: Message; key: string; isFirstInGroup: boolean; isLastInGroup: boolean }

// Dia LOCAL del mensaje. `created_at` viene en UTC: cortar el texto en 10 caracteres agruparia por dia UTC.
// Si la fecha no fuera valida se usa el texto como antes, para que el mensaje no se pierda.
function dayOf(msg: Message): string {
  return localDayKey(msg.created_at) || msg.created_at.slice(0, 10)
}

// Mensajes de otras personas llegados despues de `prevLastId` (no cuenta marcas de estado ni los propios).
// Si `prevLastId` ya no esta en la lista (se reemplazo, por ejemplo el id temporal de un envio) no cuenta nada.
function countNewFromOthers(messages: Message[], prevLastId: string, userId: string | null): number {
  const idx = messages.findIndex((m) => m.id === prevLastId)
  if (idx === -1) return 0
  let count = 0
  for (let i = idx + 1; i < messages.length; i++) {
    const m = messages[i]
    if (m.content_type !== 'system' && m.user_id !== userId) count++
  }
  return count
}

function buildList(messages: Message[]): ListItem[] {
  const items: ListItem[] = []
  let lastDateKey = ''
  let prevUserId = ''

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    const dateKey = dayOf(msg)

    if (dateKey !== lastDateKey) {
      items.push({ type: 'date', dayKey: dateKey, key: `date-${dateKey}` })
      lastDateKey = dateKey
      prevUserId = ''
    }

    // Marca de cambio de estado: no es un mensaje de nadie y corta los grupos de mensajes.
    if (msg.content_type === 'system') {
      items.push({ type: 'status', status: msg.content, username: msg.username, key: `msg-${msg.id}` })
      prevUserId = ''
      continue
    }

    const isFirstInGroup = msg.user_id !== prevUserId
    const nextMsg = messages[i + 1]
    const nextDateKey = nextMsg ? dayOf(nextMsg) : ''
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
  const todayKey = useTodayKey()

  // Permisos: sin acciones disponibles no se pasa onDelete y la burbuja no dibuja chevron.
  const canDelete = canDeleteMessage(role) && !!onDeleteMessage

  // Borrar pide confirmacion en un dialogo (uno a la vez). El borrado es por socket y no devuelve confirmacion: al
  // confirmar se emite `message:delete` y el dialogo se cierra con su transicion; el mensaje desaparece cuando llega
  // `message:deleted` (ver useChat). Se recuerda el chevron de la fila para devolverle el foco al cerrar.
  const [pendingDelete, setPendingDelete] = useState<{ id: string; opener: HTMLElement | null } | null>(null)
  const requestDelete = useCallback((messageId: string) => {
    setPendingDelete((cur) => {
      if (cur) return cur
      const opener = listRef.current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(messageId)}"] .msg-menu-btn`) ?? null
      return { id: messageId, opener }
    })
  }, [])
  const closeDelete = useCallback(() => setPendingDelete(null), [])
  const confirmDelete = useCallback((): Promise<ConfirmOutcome> => {
    if (pendingDelete) onDeleteMessage?.(pendingDelete.id)
    return Promise.resolve({ ok: true })
  }, [pendingDelete, onDeleteMessage])
  const deleteFallbackFocus = useCallback((): HTMLElement | null => listRef.current, [])
  const deleteHandler = canDelete ? requestDelete : undefined

  // Mensaje seleccionado (tactil): uno a la vez. Tocar fuera de el lo deselecciona.
  const scope = useScopeRoot()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const toggleSelect = useCallback((id: string) => {
    setSelectedId((cur) => (cur === id ? null : id))
  }, [])
  useEffect(() => {
    if (selectedId === null) return
    const onPointerDown = (e: PointerEvent) => {
      const row = pathFindMatch(eventPath(e), '[data-msg-id]') as Element | null
      if (row?.getAttribute('data-msg-id') !== selectedId) setSelectedId(null)
    }
    return addScopedListener(scope, 'pointerdown', onPointerDown, { page: true })
  }, [selectedId, scope])
  // Sin permiso de borrado no hay nada que seleccionar.
  useEffect(() => {
    if (!deleteHandler) setSelectedId(null)
  }, [deleteHandler])

  // Chip flotante con el dia de lo que se esta leyendo arriba. Conserva el ultimo dia aunque se oculte,
  // para que el texto no desaparezca a mitad del desvanecimiento.
  const [chip, setChip] = useState({ dayKey: '', visible: false })
  // Flecha flotante para volver al mensaje mas reciente cuando se esta lejos del final.
  const [showJump, setShowJump] = useState(false)
  // Mensajes de otras personas llegados mientras se lee mas arriba; se muestran como contador en la flecha.
  const [unread, setUnread] = useState(0)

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
      setUnread(0)
      return
    }

    if (!prev.lastId) {
      // Carga inicial: directo al final, sin animacion de recorrido.
      el.scrollTop = el.scrollHeight
      atBottomRef.current = true
      setUnread(0)
    } else if (firstId !== prev.firstId && lastId === prev.lastId) {
      // Se antepuso una pagina vieja: mantener en pantalla lo que se estaba leyendo.
      el.scrollTop += el.scrollHeight - prev.scrollHeight
    } else if (lastId !== prev.lastId) {
      // Mensaje nuevo: seguir solo si ya se estaba al final o lo envio el usuario.
      const last = messages[messages.length - 1]
      if (atBottomRef.current || last.user_id === userId) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      } else {
        // No se sigue el scroll: lo nuevo queda abajo sin leer. Se cuenta para el contador de la flecha.
        const fresh = countNewFromOthers(messages, prev.lastId, userId)
        if (fresh > 0) setUnread((n) => n + fresh)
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

  // Dia que queda en el borde superior: el ultimo separador cuyo borde de arriba ya cruzo el tope. El chip
  // solo se muestra si ese separador ya salio por completo de la vista (si sigue visible, la propia linea
  // de fecha ya dice el dia y el chip la duplicaria).
  const updateDayChip = () => {
    const el = listRef.current
    if (!el) return
    const top = el.getBoundingClientRect().top + 1
    const dividers = el.querySelectorAll<HTMLElement>('[data-day-key]')
    let activeKey = ''
    let activeOut = false
    for (let i = 0; i < dividers.length; i++) {
      const rect = dividers[i].getBoundingClientRect()
      if (rect.top > top) break
      activeKey = dividers[i].dataset.dayKey ?? ''
      activeOut = rect.bottom <= top
    }
    const visible = activeKey !== '' && activeOut
    setChip((prev) => {
      const dayKey = activeKey || prev.dayKey
      return prev.dayKey === dayKey && prev.visible === visible ? prev : { dayKey, visible }
    })
  }

  const updateJumpButton = () => {
    const el = listRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    const next = distance > JUMP_THRESHOLD
    setShowJump((prev) => (prev === next ? prev : next))
  }

  const updateOverlays = () => {
    updateDayChip()
    updateJumpButton()
  }

  const overlayFrameRef = useRef<number | null>(null)
  const scheduleOverlays = () => {
    if (overlayFrameRef.current !== null) return
    overlayFrameRef.current = requestAnimationFrame(() => {
      overlayFrameRef.current = null
      updateOverlays()
    })
  }

  // Salto INSTANTANEO al final: sin animacion de recorrido (behavior 'instant' tambien gana a un
  // scroll-behavior: smooth que pusiera el sitio host). Con historial largo, animar el viaje seria lento y marea.
  const jumpToLatest = () => {
    const el = listRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'instant' })
    atBottomRef.current = true
    setShowJump(false)
    setUnread(0)
  }

  const handleScroll = () => {
    const el = listRef.current
    if (!el) return
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_THRESHOLD
    // Al llegar al final se leyo todo: el contador vuelve a cero.
    if (atBottomRef.current) setUnread((n) => (n === 0 ? n : 0))
    maybeLoadMore()
    scheduleOverlays()
  }

  // Recalcular el chip cuando cambia la lista (tras posicionar el scroll) y cuando cambia el tamano del panel
  // (teclado virtual, redimensionar el widget). El scroll ya lo cubre handleScroll.
  useLayoutEffect(() => {
    updateOverlays()
  }, [items, todayKey])

  useEffect(() => {
    const el = listRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => scheduleOverlays())
    observer.observe(el)
    return () => {
      observer.disconnect()
      if (overlayFrameRef.current !== null) {
        cancelAnimationFrame(overlayFrameRef.current)
        overlayFrameRef.current = null
      }
    }
  }, [])

  // El chip nunca muestra "Hoy" (si lo que se lee es de hoy, no hace falta) ni tapa el indicador de carga.
  const chipVisible = chip.visible && chip.dayKey !== todayKey && !isLoadingMore

  // La flecha tambien aparece si llegaron mensajes sin leer, aunque se este a poca distancia del final.
  const jumpVisible = showJump || unread > 0
  const jumpLabel = unread > 0
    ? `${t('chat.scrollToLatest')} (${t('chat.newCount').replace('{n}', String(unread))})`
    : t('chat.scrollToLatest')

  return (
    <div ref={listRef} className="msg-list" onScroll={handleScroll}>
      {isLoadingMore && (
        <div className="msg-list__loading">
          <span className="msg-list__loading-pill">
            <Spinner size="sm" label={t('common.loading')} />
          </span>
        </div>
      )}
      <div className="msg-list__day" aria-hidden="true">
        <span className={`msg-list__day-chip${chipVisible ? ' msg-list__day-chip--visible' : ''}`}>
          {chip.dayKey ? formatDayLabel(chip.dayKey, todayKey, t) : ''}
        </span>
      </div>
      {items.map((item) =>
        item.type === 'date' ? (
          <DateDivider key={item.key} dayKey={item.dayKey} todayKey={todayKey} />
        ) : item.type === 'status' ? (
          <StatusMarker key={item.key} status={item.status} username={item.username} />
        ) : (
          <MessageBubble
            key={item.key}
            message={item.message}
            isOwn={item.message.user_id === userId}
            isFirstInGroup={item.isFirstInGroup}
            isLastInGroup={item.isLastInGroup}
            onDelete={deleteHandler}
            selected={selectedId === item.message.id}
            onToggleSelect={toggleSelect}
          />
        )
      )}
      <TypingIndicator usernames={typingUsers} />
      <div className="msg-list__jump" aria-hidden={!jumpVisible}>
        <button
          type="button"
          className={`msg-list__jump-btn${jumpVisible ? ' msg-list__jump-btn--visible' : ''}`}
          onClick={jumpToLatest}
          tabIndex={jumpVisible ? 0 : -1}
          aria-label={jumpLabel}
          title={jumpLabel}
        >
          <ArrowDown size={16} strokeWidth={2} />
          {unread > 0 && (
            // key = cantidad: cada mensaje nuevo remonta el contador y repite su "pop"
            <span key={unread} className="msg-list__jump-badge" aria-hidden="true">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      </div>
      {pendingDelete && (
        <ConfirmDialog
          title={t('chat.deleteDialog.title')}
          description={t('chat.deleteDialog.body')}
          confirmLabel={t('chat.deleteDialog.confirm')}
          cancelLabel={t('chat.deleteDialog.cancel')}
          busyLabel={t('chat.deleteDialog.busy')}
          errorText={t('chat.deleteDialog.error')}
          tone="danger"
          onConfirm={confirmDelete}
          onClosed={closeDelete}
          returnFocusTo={pendingDelete.opener}
          fallbackFocus={deleteFallbackFocus}
        />
      )}
    </div>
  )
}
