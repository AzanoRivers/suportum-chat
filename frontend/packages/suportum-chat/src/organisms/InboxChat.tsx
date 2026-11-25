import { useCallback, useEffect, useMemo, useState } from 'react'
import { MessageSquareOff } from 'lucide-react'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/authStore'
import { useInboxStore } from '../store/inboxStore'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { Avatar } from '../atoms/Avatar'
import { Spinner } from '../atoms/Spinner'
import { RoleBadge } from '../molecules/RoleBadge'
import { DirectStatusBadge } from '../molecules/DirectStatusBadge'
import { directErrorKey } from '../lib/directErrors'
import { closeDirectChat, markDirectRead, reopenDirectChat } from '../lib/inboxApi'
import { unreadOf } from '../lib/inboxState'
import { canClose, canReopen, canSend } from '../lib/machines/directMachine'
import { ChatPanel } from './ChatPanel'

interface InboxChatProps {
  chatId: string
  apiUrl: string
  apiKey: string
  onClose: () => void
}

// Espera tras el ultimo mensaje recibido antes de confirmar la lectura: un aluvion de mensajes hace una sola llamada.
const READ_DEBOUNCE_MS = 500

type StatusAction = 'close' | 'reopen'

// Chat directo dentro del Buzon: subcabecera con el otro participante y el estado, y el mismo ChatPanel que General y
// Tickets. Un chat cerrado (o con el otro desactivado) cambia el compositor por un aviso; el staff puede cerrar y reabrir.
export function InboxChat({ chatId, apiUrl, apiKey, onClose }: InboxChatProps) {
  const { t } = useI18n()
  const role = useAuthStore((s) => s.role)
  const chat = useInboxStore((s) => s.chats.find((c) => c.id === chatId))
  const [busy, setBusy] = useState<StatusAction | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  // Los no leidos SIEMPRE suman en el servidor, aunque la sala este abierta: mientras se mira el chat se confirma la
  // lectura (al abrir y con cada mensaje que llega), con una pausa corta para no llamar por cada mensaje.
  const unread = chat ? unreadOf(chat) : 0
  useEffect(() => {
    if (unread === 0) return
    const timer = setTimeout(() => { void markDirectRead(chatId) }, READ_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [chatId, unread])

  const runStatus = useCallback(async (action: StatusAction) => {
    setBusy(action)
    setFeedback(null)
    const result = await (action === 'close' ? closeDirectChat(chatId) : reopenDirectChat(chatId))
    setBusy(null)
    if (!result.ok) setFeedback({ type: 'error', message: t(directErrorKey(result.code)) })
  }, [chatId, t])

  const status = chat?.status
  const otherActive = chat?.other.is_active ?? true
  const showClose = status !== undefined && canClose({ role, chatStatus: status }).ok
  const showReopen = status !== undefined && canReopen({ role, chatStatus: status }).ok

  // Que impide escribir, segun la maquina: chat cerrado u otro participante desactivado.
  const notice = useMemo(() => {
    if (status === undefined) return undefined
    const decision = canSend({ chatStatus: status, otherActive })
    if (decision.ok) return undefined
    if (decision.code === 'DIRECT_CLOSED') return t('inbox.closedNotice')
    if (decision.code === 'TARGET_INACTIVE') return t('inbox.otherInactiveNotice')
    return undefined
  }, [status, otherActive, t])

  const reopenAction = useMemo(
    () => (showReopen
      ? { label: t('inbox.actions.reopen'), ariaLabel: t('inbox.actions.reopenChat'), onClick: () => { void runStatus('reopen') }, busy: busy === 'reopen' }
      : undefined),
    [showReopen, busy, runStatus, t],
  )

  if (!chat) return null

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="support-subheader">
        <Avatar username={chat.other.username} size="sm" />
        <span className="support-subheader__title" title={chat.other.username}>{chat.other.username}</span>
        <RoleBadge role={chat.other.role} />
        <DirectStatusBadge status={chat.status} />
        {showClose && (
          <button
            type="button"
            className="inbox-subheader__action"
            onClick={() => { void runStatus('close') }}
            disabled={busy !== null}
            title={t('inbox.actions.close')}
            aria-label={t('inbox.actions.close')}
          >
            {busy === 'close' ? <Spinner size="sm" label={t('inbox.actions.close')} /> : <MessageSquareOff size={14} aria-hidden="true" />}
          </button>
        )}
      </div>
      {feedback && <FeedbackBanner feedback={feedback} />}
      <div className="flex-1 min-h-0 overflow-hidden">
        <ChatPanel
          roomId={chat.room_id}
          roomName={chat.other.username}
          apiUrl={apiUrl}
          apiKey={apiKey}
          onClose={onClose}
          hideHeader
          directPeer={chat.other.username}
          composerNotice={notice}
          composerNoticeAction={chat.status === 'closed' ? reopenAction : undefined}
        />
      </div>
    </div>
  )
}
