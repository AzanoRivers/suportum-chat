import { useCallback, useEffect, useState } from 'react'
import { useI18n } from '../i18n'
import { apiClient } from '../lib/api'
import { formatNumericDateTime } from '../lib/dateFormat'
import { Spinner } from '../atoms/Spinner'
import type { User } from '../store/userStore'

interface BanEvent {
  action: 'ban' | 'unban'
  /** Vencimiento del bloqueo (ISO), o null si es permanente. */
  until: string | null
  actor_username: string
  source: 'command' | 'users_screen'
  created_at: string
  reason: string | null
}

interface UserBanHistoryProps {
  user: User
  onClose: () => void
}

// Historial de bloqueos y desbloqueos de una persona (del mas reciente al mas antiguo). Solo admin.
export function UserBanHistory({ user, onClose }: UserBanHistoryProps) {
  const { t } = useI18n()
  const [events, setEvents] = useState<BanEvent[] | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    setEvents(null)
    try {
      const res = await apiClient.get<{ bans: BanEvent[] }>(`/api/v1/users/${user.id}/bans`)
      setEvents(res.bans)
    } catch {
      setFailed(true)
    }
  }, [user.id])

  useEffect(() => { void load() }, [load])

  const describe = (e: BanEvent): string => {
    if (e.action === 'unban') return t('users.banned.history.unban')
    if (!e.until) return t('users.banned.history.banPermanent')
    const text = t('users.banned.history.banUntil').replace('{date}', formatNumericDateTime(e.until))
    // Un bloqueo con plazo ya cumplido se marca como vencido
    return Date.parse(e.until) <= Date.now() ? `${text} (${t('users.banned.history.expired')})` : text
  }

  return (
    <div className="p-4 space-y-3 max-h-[70vh] flex flex-col">
      <h3 className="text-sm font-medium text-(--color-text-primary) flex-none">
        {t('users.banned.history.title').replace('{user}', user.username)}
      </h3>

      <div className="flex-1 min-h-0 overflow-y-auto smooth-scroll">
        {failed ? (
          <div className="flex flex-col items-center gap-2 py-6">
            <p className="text-xs text-(--color-status-cancelled)">{t('errors.NETWORK_ERROR')}</p>
            <button
              type="button"
              onClick={() => { void load() }}
              className="px-3 py-1.5 text-xs border border-(--color-border-default) rounded-sm text-(--color-text-secondary)"
            >
              {t('common.retry')}
            </button>
          </div>
        ) : events === null ? (
          <div className="flex justify-center py-6">
            <Spinner size="sm" label={t('common.loading')} />
          </div>
        ) : events.length === 0 ? (
          <p className="text-xs text-(--color-text-muted) text-center py-6">{t('users.banned.history.empty')}</p>
        ) : (
          <ul className="space-y-2">
            {events.map((e, i) => (
              <li key={`${e.created_at}-${i}`} className="border-l-2 pl-3 py-0.5 border-(--color-border-default)">
                <p className={['text-sm', e.action === 'ban' ? 'text-(--color-status-cancelled)' : 'text-(--color-accent)'].join(' ')}>
                  {describe(e)}
                </p>
                {e.reason && (
                  <p className="text-xs text-(--color-text-secondary)">
                    {t('users.banned.reasonShown').replace('{reason}', e.reason)}
                  </p>
                )}
                <p className="text-xs text-(--color-text-muted)">
                  {formatNumericDateTime(e.created_at)} {t('users.banned.by').replace('{admin}', e.actor_username)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      <button
        type="button"
        onClick={onClose}
        className="w-full py-2.5 text-sm text-(--color-text-muted) border border-(--color-border-default) rounded-sm flex-none"
      >
        {t('users.banned.history.close')}
      </button>
    </div>
  )
}
