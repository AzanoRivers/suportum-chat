import { memo, useState, useRef, useEffect } from 'react'
import { ChevronDown, Trash2 } from 'lucide-react'
import { useI18n } from '../i18n'
import { ImageAttachment } from './ImageAttachment'
import { useScopeRoot } from '../atoms/ScopeRootContext'
import { eventPath, getScopeRoot, isEventFromScope, pathIncludes, rootNodeOf, selectionTextOf } from '../lib/domScope'
import { addScopedListener } from '../lib/scopeEvents'
import { type Message } from '../store/chatStore'

interface MessageBubbleProps {
  message: Message
  isOwn: boolean
  isFirstInGroup: boolean
  isLastInGroup: boolean
  /** Solo se pasa si el rol puede borrar (ver lib/messageActions). Sin el, no hay chevron ni espacio reservado. */
  onDelete?: (messageId: string) => void
  /** Mensaje seleccionado (tactil): hace visible el chevron. Lo controla la lista, uno a la vez. */
  selected?: boolean
  onToggleSelect?: (messageId: string) => void
}

function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

export const MessageBubble = memo(function MessageBubble({
  message, isOwn, isFirstInGroup, isLastInGroup, onDelete, selected = false, onToggleSelect,
}: MessageBubbleProps) {
  const { t } = useI18n()
  const initial = message.username ? message.username.charAt(0).toUpperCase() : '?'
  const isAdmin = message.role === 'admin'
  const time = formatTime(message.created_at)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dropdownAlign, setDropdownAlign] = useState<'left' | 'right'>('left')
  const menuRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const scope = useScopeRoot()

  useEffect(() => {
    if (!menuOpen) return
    const onMouseDown = (e: MouseEvent) => {
      if (!pathIncludes(eventPath(e), menuRef.current)) setMenuOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (!isEventFromScope(e, getScopeRoot(menuRef.current))) return
      setMenuOpen(false)
      btnRef.current?.focus()
    }
    const offMouse = addScopedListener(scope, 'mousedown', onMouseDown, { page: true })
    const offKey = addScopedListener(scope, 'keydown', onKeyDown)
    return () => { offMouse(); offKey() }
  }, [menuOpen, scope])

  // Tocar la burbuja la selecciona o deselecciona. Si el usuario esta seleccionando texto no se interfiere.
  const handleBubbleClick = () => {
    if (!onDelete || !onToggleSelect) return
    if (selectionTextOf(rootNodeOf(menuRef.current ?? btnRef.current))) return
    onToggleSelect(message.id)
  }

  const handleMenuToggle = () => {
    if (!menuOpen && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect()
      const spaceRight = window.innerWidth - rect.right
      setDropdownAlign(spaceRight >= 160 ? 'left' : 'right')
    }
    setMenuOpen((v) => !v)
  }

  const rowClass = [
    'msg-row',
    isOwn ? 'msg-row--own' : 'msg-row--other',
    isFirstInGroup ? 'msg-row--first-in-group' : '',
  ].filter(Boolean).join(' ')

  const bubbleClass = [
    'msg-bubble',
    isOwn ? 'msg-bubble--own' : 'msg-bubble--other',
    isLastInGroup ? 'msg-bubble--tail' : '',
  ].filter(Boolean).join(' ')

  return (
    <div className={rowClass} data-msg-id={message.id}>
      {!isOwn && (
        <div className={['msg-avatar-slot', isLastInGroup ? '' : 'msg-avatar-slot--ghost'].filter(Boolean).join(' ')}>
          <span className="msg-avatar">{initial}</span>
        </div>
      )}

      <div className={bubbleClass} onClick={handleBubbleClick}>
        {isFirstInGroup && (
          <>
            <div className="msg-name-row">
              {isAdmin && (
                <span className="msg-badge-support">
                  {t('chat.adminBadge' as Parameters<typeof t>[0])}
                </span>
              )}
              <span className={isOwn ? 'msg-username msg-username--own' : 'msg-username msg-username--other'}>
                {message.username}
              </span>
            </div>
            <div className="msg-bubble-sep" />
          </>
        )}

        {message.attachment && (
          <ImageAttachment
            url={message.attachment.url}
            width={message.attachment.width}
            height={message.attachment.height}
            caption={message.content}
          />
        )}

        <div className="msg-body">
          {message.content && (
            <span className="msg-content">{message.content}</span>
          )}
          <span className="msg-time">{time}</span>
        </div>
      </div>

      {onDelete && (
        <div
          ref={menuRef}
          className={['msg-menu-wrap', isOwn ? 'msg-menu-wrap--own' : ''].filter(Boolean).join(' ')}
        >
          <button
            ref={btnRef}
            type="button"
            className={[
              'msg-menu-btn',
              menuOpen ? 'msg-menu-btn--open' : '',
              selected ? 'msg-menu-btn--shown' : '',
            ].filter(Boolean).join(' ')}
            onClick={handleMenuToggle}
            aria-label={t('accessibility.messageOptions')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <ChevronDown size={13} />
          </button>
          {menuOpen && (
            <div role="menu" className={`msg-menu-dropdown msg-menu-dropdown--${dropdownAlign}`}>
              <button
                type="button"
                role="menuitem"
                className="msg-menu-item msg-menu-item--danger"
                onClick={() => { setMenuOpen(false); onDelete(message.id) }}
              >
                <Trash2 size={13} />
                {t('chat.deleteMessage' as Parameters<typeof t>[0])}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
})
