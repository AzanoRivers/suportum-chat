import { useI18n } from '../i18n'
import { Avatar } from '../atoms/Avatar'
import { NotifyDot } from '../atoms/NotifyDot'
import { RoleBadge } from './RoleBadge'
import { UserActions } from './UserActions'
import { formatNumericDateTime } from '../lib/dateFormat'
import type { User } from '../store/userStore'

interface UserRowProps {
  user: User
  onClick: () => void
  onEdit: () => void
  onDeactivate: () => void
  onBan?: () => void
  onUnban?: () => void
  /** Abre el historial de bloqueos. El enlace solo aparece si la persona fue bloqueada alguna vez. */
  onHistory?: () => void
  /** Hay mensajes sin leer en el chat directo con esta persona. */
  hasUnread?: boolean
  isCurrentUser: boolean
  isAdmin: boolean
}

export function UserRow({ user, onClick, onEdit, onDeactivate, onBan, onUnban, onHistory, hasUnread = false, isCurrentUser, isAdmin }: UserRowProps) {
  const { t } = useI18n()
  const isBanned = user.banned === true
  // Un admin no se puede bloquear: no se ofrece el boton (el servidor tambien lo rechaza).
  const canBan = user.role !== 'admin'
  const banDetail = isBanned
    ? [
        user.banned_until
          ? t('users.banned.until').replace('{date}', formatNumericDateTime(user.banned_until))
          : t('users.banned.permanent'),
        user.banned_by_username ? t('users.banned.by').replace('{admin}', user.banned_by_username) : '',
      ].filter(Boolean).join(' ')
    : ''
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onClick() }}
      className={[
        'flex items-center gap-3 px-3 py-2 min-h-14 cursor-pointer',
        'border-b border-(--color-border-subtle) hover:bg-(--color-bg-elevated) transition-colors',
        !user.is_active ? 'opacity-60' : '',
      ].join(' ')}
    >
      <Avatar username={user.username} size="sm" />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-(--color-text-primary) truncate">{user.username}</span>
          <RoleBadge role={user.role} />
          {hasUnread && <NotifyDot label={t('widget.newMessages')} />}
          {isBanned && <span className="badge badge--banned">{t('users.banned.badge')}</span>}
        </div>
        <span className="text-xs text-(--color-text-muted) truncate block">{user.email}</span>
        {banDetail && <span className="text-xs text-(--color-status-cancelled) block">{banDetail}</span>}
        {isBanned && user.banned_reason && (
          <span className="text-xs text-(--color-text-secondary) block">
            {t('users.banned.reasonShown').replace('{reason}', user.banned_reason)}
          </span>
        )}
        {onHistory && (user.ban_count ?? 0) > 0 && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onHistory() }}
            className="text-xs text-(--color-accent) underline underline-offset-2 mt-0.5"
          >
            {t('users.banned.history.link').replace('{n}', String(user.ban_count))}
          </button>
        )}
      </div>
      <div className="flex items-center gap-2 flex-none">
        <span className="text-xs text-(--color-text-muted)">
          {user.is_active ? t('users.status.active') : t('users.status.inactive')}
        </span>
        {isAdmin && !isCurrentUser && (
          <UserActions
            onEdit={onEdit}
            onDeactivate={onDeactivate}
            isActive={user.is_active}
            isBanned={isBanned}
            onBan={canBan ? onBan : undefined}
            onUnban={onUnban}
          />
        )}
      </div>
    </div>
  )
}
