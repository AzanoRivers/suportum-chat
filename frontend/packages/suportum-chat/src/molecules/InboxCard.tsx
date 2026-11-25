import { memo, useCallback, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Ban, ExternalLink, Image as ImageIcon, MessageSquareOff, RotateCcw, MoreVertical, Trash2, UserX, Clock } from 'lucide-react'
import { useI18n } from '../i18n'
import { Avatar } from '../atoms/Avatar'
import { RoleBadge } from './RoleBadge'
import { DirectStatusBadge } from './DirectStatusBadge'
import { useMenuDismiss } from '../hooks/useMenuDismiss'
import { formatNumericDateTime } from '../lib/dateFormat'
import { getInboxActions, type InboxAction } from '../lib/inboxActions'
import { unreadLabel, unreadOf, type DirectChat } from '../lib/inboxState'
import { isOwnLastMessage, otherNotice, previewKind } from '../lib/inboxView'
import { pickMenuSide, type MenuSide } from '../lib/menuPlacement'
import { relativeTime } from '../lib/relativeTime'
import { resolveCardTap, withOpenItem } from '../lib/userActions'

interface InboxCardProps {
  chat: DirectChat
  /** Rol de quien mira: decide que acciones hay (staff cierra y reabre; todos borran). */
  role: string | null
  /** Quien mira: el prefijo "Tu:" de la vista previa. */
  userId: string | null
  /** Tarjeta seleccionada por toque (solo una a la vez, la controla la lista): hace visible el boton. */
  selected: boolean
  /** Posicion en la lista: escalona la entrada inicial y la transicion de la grilla. */
  index: number
  /** Activa la entrada escalonada (solo en la primera carga de la lista). */
  animate: boolean
  /** Deben ser estables (la lista los memoriza): la tarjeta es memo. */
  onOpen: (chat: DirectChat) => void
  onToggleSelect: (chatId: string) => void
  onAction: (action: InboxAction, chat: DirectChat) => void
}

// Alto aproximado de un item del menu y de su relleno, para decidir si abre hacia arriba o abajo.
const MENU_ITEM_PX = 40
const MENU_PADDING_PX = 8

const ACTION_ICONS = { open: ExternalLink, close: MessageSquareOff, reopen: RotateCcw, delete: Trash2 } as const

function canHover(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

// Tarjeta de un chat directo en la grilla del Buzon. Reutiliza la estructura y el menu de UserCard (clases user-*) y
// agrega lo propio (inbox-*). El color sale del estado (inbox-accent--open|closed) y un chat cerrado se atenua.
// La unica propiedad inline es --i (custom property con la posicion: escalona la entrada y la transicion de la grilla).
export const InboxCard = memo(function InboxCard({
  chat, role, userId, selected, index, animate, onOpen, onToggleSelect, onAction,
}: InboxCardProps) {
  const { t } = useI18n()
  const unread = unreadOf(chat)
  const closed = chat.status === 'closed'
  const actions = useMemo(() => getInboxActions({ viewerRole: role, status: chat.status }), [role, chat.status])
  const hasActions = actions.length > 0
  // "Abrir" va primero y solo se ve en tactil (CSS); el resto son las acciones permitidas.
  const menuItems = withOpenItem(actions)

  const [menuOpen, setMenuOpen] = useState(false)
  const [side, setSide] = useState<MenuSide>('down')
  const wrapRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  useMenuDismiss(menuOpen, wrapRef, btnRef, closeMenu)

  const handleCardClick = () => {
    const tap = resolveCardTap({ hasActions, selected, canHover: canHover() })
    if (tap === 'select') onToggleSelect(chat.id)
    else onOpen(chat)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onOpen(chat)
    }
  }

  const handleMenuToggle = () => {
    if (!menuOpen && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect()
      const bounds = btnRef.current.closest('[data-menu-bounds]')?.getBoundingClientRect()
      setSide(pickMenuSide({
        buttonTop: rect.top,
        buttonBottom: rect.bottom,
        boundsTop: bounds?.top ?? 0,
        boundsBottom: bounds?.bottom ?? window.innerHeight,
        menuHeight: (menuItems.length - (canHover() ? 1 : 0)) * MENU_ITEM_PX + MENU_PADDING_PX,
      }))
    }
    setMenuOpen((v) => !v)
  }

  const kind = previewKind(chat)
  const own = isOwnLastMessage(chat, userId)
  const prefix = own ? `${t('inbox.you')} ` : ''
  const notice = otherNotice(chat.other)
  const activityAt = chat.last_message_at
  const activityText = activityAt ? relativeTime(activityAt, t) : ''
  const style = { '--i': index } as CSSProperties

  return (
    <div
      role="button"
      tabIndex={0}
      data-chat-id={chat.id}
      style={style}
      onClick={handleCardClick}
      onKeyDown={handleKeyDown}
      className={[
        'user-card',
        'inbox-card',
        `inbox-accent--${chat.status}`,
        closed ? 'user-card--inactive' : '',
        unread > 0 ? 'inbox-card--unread' : '',
        selected ? 'user-card--selected' : '',
        menuOpen ? 'user-card--menu-open' : '',
        animate ? 'user-card--enter' : '',
      ].filter(Boolean).join(' ')}
    >
      <div className="user-card__head">
        <DirectStatusBadge status={chat.status} />
        {unread > 0 && (
          <span
            className="inbox-unread"
            role="img"
            aria-label={t('inbox.unreadCount').replace('{n}', String(unread))}
          >
            {unreadLabel(unread)}
          </span>
        )}
        {hasActions && (
          <div
            ref={wrapRef}
            className="user-card__menu-wrap"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <button
              ref={btnRef}
              type="button"
              className={[
                'user-card__menu-btn',
                menuOpen ? 'user-card__menu-btn--open' : '',
                selected ? 'user-card__menu-btn--shown' : '',
              ].filter(Boolean).join(' ')}
              onClick={handleMenuToggle}
              aria-label={t('inbox.options')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <MoreVertical size={16} aria-hidden="true" />
            </button>
            {menuOpen && (
              <div role="menu" className={`user-menu user-menu--${side}`}>
                {menuItems.map((action) => {
                  const Icon = ACTION_ICONS[action]
                  return (
                    <button
                      key={action}
                      type="button"
                      role="menuitem"
                      className={[
                        'user-menu__item',
                        action === 'delete' ? 'user-menu__item--danger' : '',
                        action === 'open' ? 'user-menu__item--touch-only' : '',
                      ].filter(Boolean).join(' ')}
                      onClick={() => {
                        setMenuOpen(false)
                        if (action === 'open') onOpen(chat)
                        else onAction(action, chat)
                      }}
                    >
                      <Icon size={14} aria-hidden="true" />
                      {t(`inbox.actions.${action}`)}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="user-card__body">
        <div className="user-card__who">
          <Avatar username={chat.other.username} size="sm" />
          <span className="user-card__name" title={chat.other.username}>{chat.other.username}</span>
        </div>
        <div className="user-card__role"><RoleBadge role={chat.other.role} /></div>

        <p className={['inbox-card__preview', unread > 0 ? 'inbox-card__preview--unread' : ''].filter(Boolean).join(' ')}>
          {kind === 'text' && <span className="inbox-card__preview-text">{prefix}{chat.last_message_preview}</span>}
          {kind === 'image' && (
            <span className="inbox-card__preview-text inbox-card__preview-text--image">
              {prefix && <span>{prefix}</span>}
              <ImageIcon size={12} aria-hidden="true" className="inbox-card__preview-icon" />
              <span>{t('inbox.image')}</span>
            </span>
          )}
          {kind === 'none' && <span className="inbox-card__preview-text inbox-card__preview-text--empty">{t('inbox.noMessages')}</span>}
        </p>

        {activityAt && activityText && (
          <span className="user-card__date" title={`${t('inbox.lastActivity')}: ${formatNumericDateTime(activityAt)}`}>
            <Clock size={12} className="user-card__date-icon" aria-hidden="true" />
            <span className="user-card__date-text">{activityText}</span>
          </span>
        )}

        {notice && (
          <div className="inbox-card__notice" role="note">
            {notice === 'inactive'
              ? <UserX size={12} aria-hidden="true" className="inbox-card__notice-icon" />
              : <Ban size={12} aria-hidden="true" className="inbox-card__notice-icon" />}
            <span>{t(notice === 'inactive' ? 'inbox.otherInactive' : 'inbox.otherBanned')}</span>
          </div>
        )}
      </div>
    </div>
  )
})
