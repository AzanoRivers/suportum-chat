import { useEffect, useMemo } from 'react'
import { Lock } from 'lucide-react'
import { ConnectionBanner } from '../molecules/ConnectionBanner'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { useI18n } from '../i18n'
import { useChat } from '../hooks/useChat'
import { getAvailableCommands } from '../lib/chatCommands'
import { useAuthStore } from '../store/authStore'
import { useVirtualKeyboard } from '../hooks/useVirtualKeyboard'
import { ChatHeader } from './ChatHeader'
import { MessageList } from './MessageList'
import { MessageInput } from '../molecules/MessageInput'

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

      {!composerNotice && <FeedbackBanner feedback={commandFeedback} />}

      {composerNotice ? (
        <div className="chat-composer-notice" role="status">
          <Lock size={15} className="chat-composer-notice__icon" />
          <span>{composerNotice}</span>
        </div>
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
