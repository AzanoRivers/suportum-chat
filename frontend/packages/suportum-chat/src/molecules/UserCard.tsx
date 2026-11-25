import { memo, useCallback, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Ban, CalendarPlus, ExternalLink, MoreVertical, Pencil, ShieldCheck, UserX } from 'lucide-react'
import { useI18n } from '../i18n'
import { Avatar } from '../atoms/Avatar'
import { RoleBadge } from './RoleBadge'
import { useMenuDismiss } from '../hooks/useMenuDismiss'
import { formatNumericDateTime } from '../lib/dateFormat'
import { pickMenuSide, type MenuSide } from '../lib/menuPlacement'
import { relativeTime } from '../lib/relativeTime'
import { resolveCardTap, withOpenItem, type UserAction } from '../lib/userActions'
import { userVisualState } from '../lib/userView'
import type { User } from '../store/userStore'

interface UserCardProps {
  user: User
  /** Acciones permitidas (lib/userActions). Vacia: sin boton de opciones ni espacio reservado. */
  actions: UserAction[]
  /** Tarjeta seleccionada por toque (solo una a la vez, la controla la lista): hace visible el boton. */
  selected: boolean
  /** Posicion en la lista: escalona la entrada inicial y la transicion de la grilla. */
  index: number
  /** Activa la entrada escalonada (solo en la primera carga de la lista). */
  animate: boolean
  onOpen: (user: User) => void
  onToggleSelect: (userId: string) => void
  onAction: (action: UserAction, user: User) => void
  onHistory: (user: User) => void
}

// Alto aproximado de un item del menu y de su relleno, para decidir si abre hacia arriba o abajo.
const MENU_ITEM_PX = 40
const MENU_PADDING_PX = 8

const ACTION_ICONS = { open: ExternalLink, edit: Pencil, ban: Ban, unban: ShieldCheck, deactivate: UserX } as const

function canHover(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

// Tarjeta de una persona en la grilla de Usuarios. El color sale del estado (user-accent--<estado>).
// La unica propiedad inline es --i (custom property con la posicion: escalona la entrada y la transicion de la grilla).
export const UserCard = memo(function UserCard({
  user, actions, selected, index, animate, onOpen, onToggleSelect, onAction, onHistory,
}: UserCardProps) {
  const { t } = useI18n()
  const state = userVisualState(user)
  const isBanned = state === 'banned'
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
    if (tap === 'select') onToggleSelect(user.id)
    else onOpen(user)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onOpen(user)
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

  const banDetail = isBanned
    ? [
        user.banned_until
          ? t('users.banned.until').replace('{date}', formatNumericDateTime(user.banned_until))
          : t('users.banned.permanent'),
        user.banned_by_username ? t('users.banned.by').replace('{admin}', user.banned_by_username) : '',
      ].filter(Boolean).join(' ')
    : ''

  const style = { '--i': index } as CSSProperties
  const stateLabel = isBanned
    ? t('users.banned.badge')
    : user.is_active ? t('users.status.active') : t('users.status.inactive')
  const createdText = relativeTime(user.created_at, t)

  return (
    <div
      role="button"
      tabIndex={0}
      data-user-id={user.id}
      style={style}
      onClick={handleCardClick}
      onKeyDown={handleKeyDown}
      className={[
        'user-card',
        `user-accent--${state}`,
        !user.is_active ? 'user-card--inactive' : '',
        selected ? 'user-card--selected' : '',
        menuOpen ? 'user-card--menu-open' : '',
        animate ? 'user-card--enter' : '',
      ].filter(Boolean).join(' ')}
    >
      <div className="user-card__head">
        <span className="user-status">
          {isBanned
            ? <Ban size={12} className="user-status__icon" aria-hidden="true" />
            : <span className="user-status__dot" aria-hidden="true" />}
          <span className="user-status__text">{stateLabel}</span>
        </span>
        {isBanned && !user.is_active && (
          <span className="user-card__note">{t('users.status.inactive')}</span>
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
              aria-label={t('users.options')}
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
                        action === 'deactivate' || action === 'ban' ? 'user-menu__item--danger' : '',
                        action === 'open' ? 'user-menu__item--touch-only' : '',
                      ].filter(Boolean).join(' ')}
                      onClick={() => {
                        setMenuOpen(false)
                        if (action === 'open') onOpen(user)
                        else onAction(action, user)
                      }}
                    >
                      <Icon size={14} aria-hidden="true" />
                      {t(`users.actions.${action}`)}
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
          <Avatar username={user.username} size="sm" />
          <span className="user-card__name" title={user.username}>{user.username}</span>
        </div>
        <div className="user-card__role"><RoleBadge role={user.role} /></div>
        <span className="user-card__email" title={user.email}>{user.email}</span>
        {isBanned && (
          <div className="user-card__ban">
            <span>{banDetail}</span>
            {user.banned_reason && (
              <span className="user-card__reason">
                {t('users.banned.reasonShown').replace('{reason}', user.banned_reason)}
              </span>
            )}
          </div>
        )}
        {(user.ban_count ?? 0) > 0 && (
          <button
            type="button"
            className="user-card__history"
            onClick={(e) => { e.stopPropagation(); onHistory(user) }}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {t('users.banned.history.link').replace('{n}', String(user.ban_count))}
          </button>
        )}
        {createdText && (
          <span className="user-card__date" title={`${t('users.created')}: ${formatNumericDateTime(user.created_at)}`}>
            <CalendarPlus size={12} className="user-card__date-icon" aria-hidden="true" />
            <span className="user-card__date-text">{t('users.created')}: {createdText}</span>
          </span>
        )}
      </div>
    </div>
  )
})
