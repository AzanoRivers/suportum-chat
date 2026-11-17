import { useEffect, useMemo } from 'react'
import { ConnectionBanner } from '../molecules/ConnectionBanner'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { useI18n } from '../i18n'
import { useChat, type CommandResult } from '../hooks/useChat'
import { useBanNotice } from '../hooks/useBanState'
import { formatNumericDateTime } from '../lib/dateFormat'
import { getAvailableCommands } from '../lib/chatCommands'
import { useAuthStore } from '../store/authStore'
import { useVirtualKeyboard } from '../hooks/useVirtualKeyboard'
import { ChatHeader } from './ChatHeader'
import { MessageList } from './MessageList'
import { MessageInput } from '../molecules/MessageInput'
import { ComposerNotice } from '../molecules/ComposerNotice'

// Texto de la respuesta a /ban y /unban (el nombre del usuario lo trae el servidor).
function moderationFeedback(result: CommandResult, t: (key: string) => string): Feedback {
  const user = result.user ?? ''
  const fill = (key: string, date = '') => t(key).replace('{user}', user).replace('{date}', date)
  if (result.ok) {
    if (result.command === 'unban') return { type: 'success', message: fill('chat.unbanDone') }
    return result.until
      ? { type: 'success', message: fill('chat.banDoneUntil', formatNumericDateTime(result.until)) }
      : { type: 'success', message: fill('chat.banDonePermanent') }
  }
  switch (result.code) {
    case 'USER_NOT_FOUND':
      return { type: 'error', message: fill('chat.banUserNotFound') }
    case 'CANNOT_BAN_ADMIN':
      return { type: 'warning', message: t('chat.banCannotBanAdmin') }
    case 'NOT_BANNED':
      return { type: 'warning', message: fill('chat.unbanNotBanned') }
    case 'AMBIGUOUS_USER':
      return { type: 'warning', message: fill('chat.banAmbiguousUser') }
    case 'FORBIDDEN':
      return { type: 'error', message: t('chat.banForbidden') }
    case 'REASON_REQUIRED':
      return { type: 'warning', message: t('chat.banReasonRequired') }
    case 'REASON_TOO_LONG':
      return { type: 'error', message: t('chat.banReasonTooLong').replace('{max}', String(result.max_length ?? '')) }
    case 'INVALID_ARGS':
      return { type: 'error', message: t(result.command === 'unban' ? 'chat.unbanUsage' : 'chat.banUsage') }
    default:
      return { type: 'error', message: t('chat.commandFailed') }
  }
}

interface ChatPanelProps {
  roomId: string
  roomName: string
  apiUrl: string
  apiKey: string
  onClose: () => void
  onBack?: () => void
  hideHeader?: boolean
  /** Si se indica, reemplaza al input (p. ej. chat de Soporte finalizado). */
  composerNotice?: string
}

export function ChatPanel({
  roomId, roomName, apiUrl, apiKey, onClose, onBack, hideHeader, composerNotice,
}: ChatPanelProps) {
  const {
    messages, typingUsers, sendMessage, sendImage, handleTyping, deleteMessage,
    hasMore, isLoadingMore, loadMore, isConnected, connectionPhase, reconnect,
    commandResult, clearCommandResult,
  } = useChat(roomId, apiUrl, apiKey)
  const { t } = useI18n()
  useVirtualKeyboard()
  const role = useAuthStore((s) => s.role)
  // Usuario bloqueado (/ban): el aviso reemplaza al campo de texto en cualquier chat.
  const banNotice = useBanNotice()
  const notice = banNotice ?? composerNotice
  const commands = useMemo(() => getAvailableCommands(role, roomId), [role, roomId])

  // El resultado de un comando se muestra unos segundos sobre el input.
  useEffect(() => {
    if (!commandResult) return
    const timer = setTimeout(clearCommandResult, 6000)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commandResult])

  const commandFeedback: Feedback | null = useMemo(() => {
    if (!commandResult) return null
    if (commandResult.command === 'ban' || commandResult.command === 'unban') {
      return moderationFeedback(commandResult, t)
    }
    if (commandResult.ok) {
      const label = t(`tickets.status.${commandResult.status}`)
      return { type: 'success', message: `${t('chat.statusChanged')}: ${label}` }
    }
    if (commandResult.code === 'INVALID_STATUS') {
      const available = (commandResult.statuses ?? []).join(', ')
      return { type: 'error', message: `${t('chat.statusInvalid')} ${available}` }
    }
    if (commandResult.code === 'NOT_A_SUPPORT_CHAT') {
      return { type: 'warning', message: t('chat.commandNotInSupport') }
    }
    return { type: 'error', message: t('chat.commandFailed') }
  }, [commandResult, t])

  return (
    <div className="chat-panel">
      {!hideHeader && <ChatHeader roomName={roomName} onClose={onClose} onBack={onBack} apiUrl={apiUrl} />}

      {connectionPhase !== 'ok' && <ConnectionBanner variant={connectionPhase} onRetry={reconnect} />}

      <MessageList
        messages={messages}
        typingUsers={typingUsers}
        onDeleteMessage={deleteMessage}
        hasMore={hasMore}
        isLoadingMore={isLoadingMore}
        onLoadMore={loadMore}
      />

      {!notice && <FeedbackBanner feedback={commandFeedback} />}

      {notice ? (
        <ComposerNotice text={notice} />
      ) : (
        <MessageInput
          onSend={sendMessage}
          onSendImage={sendImage}
          onTyping={handleTyping}
          disabled={!isConnected}
          commands={commands}
        />
      )}
    </div>
  )
}
