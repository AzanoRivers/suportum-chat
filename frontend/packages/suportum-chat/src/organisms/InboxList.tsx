import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Inbox } from 'lucide-react'
import { ConnectionGate } from './ConnectionGate'
import { InboxFilters } from './InboxFilters'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/authStore'
import { useInboxStore, type DirectChat } from '../store/inboxStore'
import { useInboxViewStore } from '../store/inboxViewStore'
import { Spinner } from '../atoms/Spinner'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { InboxCard } from '../molecules/InboxCard'
import { StartChatMenu } from '../molecules/StartChatMenu'
import { DirectDeleteDialog, type DeleteOutcome } from '../molecules/DirectDeleteDialog'
import { Pagination } from '../molecules/Pagination'
import { useListTransition } from '../hooks/useListTransition'
import { useScrollTopOnChange } from '../hooks/useScrollTopOnChange'
import { clampPage, sliceAt } from '../lib/pagination'
import { directErrorKey } from '../lib/directErrors'
import { useScopeRoot } from '../atoms/ScopeRootContext'
import { activeElementOf, eventPath, pathFindMatch } from '../lib/domScope'
import { addScopedListener } from '../lib/scopeEvents'
import { closeDirectChat, fetchInbox, openDirectChat, removeDirectChat, reopenDirectChat, type DirectSearchUser } from '../lib/inboxApi'
import { sortByActivity } from '../lib/inboxState'
import { buildInboxSearchIndex, countUnreadChats, filterChats, searchChats } from '../lib/inboxView'
import type { InboxAction } from '../lib/inboxActions'

interface InboxListProps {
  onOpen: (chatId: string) => void
}

// Duracion de la entrada escalonada completa: pasado ese tiempo las tarjetas ya no se animan.
const INTRO_MS = 900
// Se recuerda entre montajes (abrir un chat y volver) para que la entrada solo ocurra en la primera carga.
// A proposito no se reinicia entre sesiones: la entrada es solo para el primer vistazo del modulo.
let introPlayed = false

// Lista del Buzon: los chats directos del usuario como tarjetas en grilla, con filtros por estado y no leidos,
// busqueda y paginacion en cliente. Mismo patron que Usuarios y Tickets. Orden fijo por actividad reciente.
function InboxListContent({ onOpen }: InboxListProps) {
  const { t } = useI18n()
  const userId = useAuthStore((s) => s.userId)
  const role = useAuthStore((s) => s.role)
  const chats = useInboxStore((s) => s.chats)
  const isLoading = useInboxStore((s) => s.isLoading)
  const statusFilter = useInboxViewStore((s) => s.statusFilter)
  const onlyUnread = useInboxViewStore((s) => s.onlyUnread)
  const resetFilters = useInboxViewStore((s) => s.resetFilters)
  const page = useInboxViewStore((s) => s.page)
  const pageSize = useInboxViewStore((s) => s.pageSize)
  const setPage = useInboxViewStore((s) => s.setPage)
  const changePage = useInboxViewStore((s) => s.changePage)
  const viewChange = useInboxViewStore((s) => s.viewChange)
  const search = useInboxViewStore((s) => s.search)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [intro, setIntro] = useState(!introPlayed)
  // Aviso de un fallo al cerrar, reabrir o borrar (por ejemplo, el otro participante ya lo habia cerrado)
  const [listFeedback, setListFeedback] = useState<Feedback | null>(null)

  // Al abrir el Buzon se revalida en silencio (los eventos del socket ya lo mantienen, esto cubre lo perdido).
  useEffect(() => { void fetchInbox() }, [])

  const hasChats = chats.length > 0
  const unreadCount = useMemo(() => countUnreadChats(chats), [chats])

  // Texto buscable por chat: depende de la lista, no de la busqueda (cada tecla solo hace includes).
  const searchIndex = useMemo(() => buildInboxSearchIndex(chats), [chats])
  const filtered = useMemo(
    () => sortByActivity(filterChats(searchChats(chats, searchIndex, search), { status: statusFilter, onlyUnread })),
    [chats, searchIndex, search, statusFilter, onlyUnread],
  )

  // La pagina se re-acota si la lista se achica (filtrar, borrar, cambios en vivo): se pinta la valida y el
  // store se sincroniza despues.
  const safePage = clampPage(page, filtered.length, pageSize)
  useEffect(() => {
    if (safePage !== page) setPage(safePage)
  }, [safePage, page, setPage])
  const pageItems = useMemo(() => sliceAt(filtered, safePage, pageSize), [filtered, safePage, pageSize])
  useScrollTopOnChange(scrollRef, `${safePage}:${pageSize}`)
  const grid = useListTransition(pageItems, viewChange, !intro)

  useEffect(() => {
    if (!intro || isLoading || !hasChats) return
    const timer = setTimeout(() => {
      introPlayed = true
      setIntro(false)
    }, INTRO_MS)
    return () => clearTimeout(timer)
  }, [intro, isLoading, hasChats])

  // Tarjeta seleccionada (tactil): una a la vez. Tocar fuera de ella la deselecciona.
  const scope = useScopeRoot()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const toggleSelect = useCallback((id: string) => {
    setSelectedId((cur) => (cur === id ? null : id))
  }, [])
  useEffect(() => {
    if (selectedId === null) return
    const onPointerDown = (e: PointerEvent) => {
      const card = pathFindMatch(eventPath(e), '[data-chat-id]') as Element | null
      if (card?.getAttribute('data-chat-id') !== selectedId) setSelectedId(null)
    }
    return addScopedListener(scope, 'pointerdown', onPointerDown, { page: true })
  }, [selectedId, scope])

  const showFailure = useCallback((code: string) => {
    setListFeedback({ type: 'error', message: t(directErrorKey(code)) })
  }, [t])

  // Borrar para mi (oculta el chat solo para quien borra). Aislado en su propia funcion: lo llama el dialogo al confirmar
  // y le devuelve el resultado para mostrar el error dentro del propio dialogo.
  const performDelete = useCallback(async (chat: DirectChat): Promise<DeleteOutcome> => {
    const result = await removeDirectChat(chat.id)
    return result.ok ? { ok: true } : { ok: false, code: result.code }
  }, [])

  // Punto de entrada del borrado: abre el dialogo de advertencia (solo uno a la vez). Se recuerda el elemento con foco para
  // devolvérselo al cerrar (puede haberse desmontado: el menu de la tarjeta se cierra al elegir).
  const [pendingDelete, setPendingDelete] = useState<{ chat: DirectChat; opener: HTMLElement | null } | null>(null)
  const requestDelete = useCallback((chat: DirectChat) => {
    setPendingDelete((cur) => {
      if (cur) return cur
      const active = activeElementOf(scrollRef.current)
      return { chat, opener: active instanceof HTMLElement ? active : null }
    })
  }, [])
  const closeDelete = useCallback(() => setPendingDelete(null), [])
  const confirmDelete = useCallback(
    () => (pendingDelete ? performDelete(pendingDelete.chat) : Promise.resolve<DeleteOutcome>({ ok: true })),
    [pendingDelete, performDelete],
  )
  // Si el opener ya no existe, el foco va a la tarjeta (cancelar) o, borrada esta, al area de la lista.
  const fallbackFocus = useCallback((): HTMLElement | null => {
    const id = pendingDelete?.chat.id
    const card = id ? scrollRef.current?.querySelector<HTMLElement>(`[data-chat-id="${CSS.escape(id)}"]`) : null
    return card ?? scrollRef.current
  }, [pendingDelete])

  // Iniciar chat directo (solo staff): abre o recupera el chat con la persona elegida y lo muestra en el Buzon.
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)
  const handlePick = useCallback((user: DirectSearchUser) => {
    if (startingRef.current) return
    startingRef.current = true
    setStarting(true)
    setListFeedback(null)
    void openDirectChat(user.id).then((result) => {
      startingRef.current = false
      setStarting(false)
      if (result.ok) onOpen(result.chat.id)
      else showFailure(result.code)
    })
  }, [onOpen, showFailure])

  const handleAction = useCallback((action: InboxAction, chat: DirectChat) => {
    setListFeedback(null)
    if (action === 'delete') { requestDelete(chat); return }
    const run = action === 'close' ? closeDirectChat : reopenDirectChat
    void run(chat.id).then((result) => {
      if (!result.ok) showFailure(result.code)
    })
  }, [requestDelete, showFailure])

  const handleOpen = useCallback((chat: DirectChat) => onOpen(chat.id), [onOpen])

  return (
    <div className="users-view" data-menu-bounds>
      <InboxFilters
        shown={filtered.length}
        total={chats.length}
        unreadCount={unreadCount}
        actionSlot={({ open, onOpenChange }) => (
          <StartChatMenu role={role} open={open} onOpenChange={onOpenChange} onPick={handlePick} starting={starting} />
        )}
      />

      {listFeedback && (
        <div className="px-3 pt-2 flex-none">
          <FeedbackBanner feedback={listFeedback} />
        </div>
      )}

      <div ref={scrollRef} className="users-scroll smooth-scroll" data-menu-bounds tabIndex={-1}>
        {isLoading && !hasChats && (
          <div className="tickets-state">
            <Spinner size="md" />
          </div>
        )}

        {!isLoading && !hasChats && (
          <div className="tickets-state">
            <Inbox size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t('inbox.empty')}</span>
          </div>
        )}

        {hasChats && grid.shown.length === 0 && (
          <div className="tickets-state tx-fade-in">
            <Inbox size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t('inbox.noMatch')}</span>
            <button type="button" className="tickets-link tickets-link--solid" onClick={resetFilters}>
              {t('inbox.filters.clearAll')}
            </button>
          </div>
        )}

        {grid.shown.length > 0 && (
          <div className={`users-grid ${grid.className}`} style={{ '--tx-step': grid.step } as CSSProperties}>
            {grid.shown.map((chat, index) => (
              <InboxCard
                key={chat.id}
                chat={chat}
                role={role}
                userId={userId}
                index={index}
                animate={intro && safePage === 1}
                selected={selectedId === chat.id}
                onOpen={handleOpen}
                onToggleSelect={toggleSelect}
                onAction={handleAction}
              />
            ))}
          </div>
        )}
      </div>

      <Pagination page={safePage} total={filtered.length} pageSize={pageSize} onPage={changePage} />

      {pendingDelete && (
        <DirectDeleteDialog
          name={pendingDelete.chat.other.username}
          role={role}
          onConfirm={confirmDelete}
          onClosed={closeDelete}
          returnFocusTo={pendingDelete.opener}
          fallbackFocus={fallbackFocus}
        />
      )}
    </div>
  )
}

export function InboxList(props: InboxListProps) {
  const hasLoaded = useInboxStore((s) => s.hasLoaded)
  const failed = useInboxStore((s) => s.failed)
  const isLoading = useInboxStore((s) => s.isLoading)
  return (
    <ConnectionGate
      hasLoaded={hasLoaded}
      failed={failed}
      isLoading={isLoading}
      onRetry={() => void fetchInbox()}
    >
      <InboxListContent {...props} />
    </ConnectionGate>
  )
}
