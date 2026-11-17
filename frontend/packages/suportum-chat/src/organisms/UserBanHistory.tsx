import { useCallback, useEffect, useState } from 'react'
import { useI18n } from '../i18n'
import { apiClient, ApiError } from '../lib/api'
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

// Motivo con el que el servidor registra el desbloqueo al ascender a una persona bloqueada a admin.
const PROMOTION_REASON = 'promoted_to_admin'

// Historial de bloqueos y desbloqueos de una persona (del mas reciente al mas antiguo). Solo admin.
export function UserBanHistory({ user, onClose }: UserBanHistoryProps) {
  const { t } = useI18n()
  const [events, setEvents] = useState<BanEvent[] | null>(null)
  // Codigo del error del servidor (NETWORK_ERROR, FORBIDDEN, ...) o null
  const [failedCode, setFailedCode] = useState<string | null>(null)

  const load = useCallback(async () => {
    setFailedCode(null)
    setEvents(null)
    try {
      const res = await apiClient.get<{ bans: BanEvent[] }>(`/api/v1/users/${user.id}/bans`)
      setEvents(res.bans)
    } catch (err) {
      setFailedCode(err instanceof ApiError ? err.code : 'INTERNAL_ERROR')
    }
  }, [user.id])

  useEffect(() => { void load() }, [load])

  const describe = (e: BanEvent): string => {
    // El desbloqueo automatico al ascender a admin se registra con un codigo, no con un texto
    if (e.action === 'unban') {
      return e.reason === PROMOTION_REASON ? t('users.banned.history.unbanPromoted') : t('users.banned.history.unban')
    }
    if (!e.until) return t('users.banned.history.banPermanent')
    const text = t('users.banned.history.banUntil').replace('{date}', formatNumericDateTime(e.until))
    // Un bloqueo con plazo ya cumplido se marca como vencido
    return Date.parse(e.until) <= Date.now() ? `${text} (${t('users.banned.history.expired')})` : text
  }

  return (
    <div className="p-4 space-y-3 max-h-[70dvh] flex flex-col">
      <h3 className="text-sm font-medium text-(--color-text-primary) flex-none">
        {t('users.banned.history.title').replace('{user}', user.username)}
      </h3>

      <div className="flex-1 min-h-0 overflow-y-auto smooth-scroll">
        {failedCode ? (
          <div className="flex flex-col items-center gap-2 py-6">
            <p className="text-xs text-(--color-status-cancelled)">{t(`errors.${failedCode}`)}</p>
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
                {e.action === 'ban' && e.reason && (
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
