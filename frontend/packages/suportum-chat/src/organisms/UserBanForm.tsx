import { useState } from 'react'
import { useI18n } from '../i18n'
import { ApiError } from '../lib/api'
import type { User } from '../store/userStore'

// Mismos topes que el servidor (MAX_BAN_DAYS y MAX_REASON_LENGTH). Sin dias el bloqueo es permanente.
const MAX_BAN_DAYS = 3650
const MAX_REASON_LENGTH = 200
const PRESET_DAYS = [1, 7, 30]

interface UserBanFormProps {
  user: User
  /** Bloquea al usuario. `days` null = permanente. El motivo es obligatorio. Puede fallar con ApiError. */
  onBan: (days: number | null, reason: string) => Promise<void>
  onDone: () => void
  onCancel: () => void
}

export function UserBanForm({ user, onBan, onDone, onCancel }: UserBanFormProps) {
  const { t } = useI18n()
  // Texto de los dias: vacio = permanente
  const [days, setDays] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    const rawDays = days.trim()
    let parsedDays: number | null = null
    if (rawDays !== '') {
      const valid = /^\d+$/.test(rawDays) && Number(rawDays) >= 1 && Number(rawDays) <= MAX_BAN_DAYS
      if (!valid) {
        setError(t('users.banned.invalidDays'))
        return
      }
      parsedDays = Number(rawDays)
    }

    // El servidor aplica la misma regla: sin motivo no se bloquea a nadie
    const cleanReason = reason.split(/\s+/).filter(Boolean).join(' ')
    if (!cleanReason) {
      setError(t('users.banned.reasonRequired'))
      return
    }

    setIsSubmitting(true)
    try {
      await onBan(parsedDays, cleanReason)
      onDone()
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'INTERNAL_ERROR'
      setError(t(`errors.${code}`))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <form onSubmit={(e) => { void handleSubmit(e) }} className="p-4 space-y-3">
      <h3 className="text-sm font-medium text-(--color-text-primary)">
        {t('users.banned.formTitle').replace('{user}', user.username)}
      </h3>
      <p className="text-xs text-(--color-text-muted)">{t('users.banned.formHint')}</p>
      {error && <p className="text-xs text-(--color-status-cancelled)" role="alert">{error}</p>}

      <div>
        <label htmlFor="ban-days" className="text-xs text-(--color-text-muted) block mb-1">
          {t('users.banned.daysLabel')}
        </label>
        <input
          id="ban-days"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={days}
          onChange={(e) => { setDays(e.target.value); setError(null) }}
          placeholder={t('users.banned.daysPlaceholder')}
          className="w-full px-3 py-2.5 text-base bg-(--color-bg-elevated) border border-(--color-border-default) rounded-sm text-(--color-text-primary) placeholder:text-(--color-text-muted) focus:outline-none focus:border-(--color-accent)"
        />
        <div className="flex flex-wrap gap-1.5 mt-2">
          {PRESET_DAYS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => { setDays(String(d)); setError(null) }}
              className={[
                'px-2 py-1 text-xs rounded-sm border transition-colors',
                days.trim() === String(d)
                  ? 'border-(--color-accent) text-(--color-accent)'
                  : 'border-(--color-border-default) text-(--color-text-muted)',
              ].join(' ')}
            >
              {t('users.banned.presetDays').replace('{n}', String(d))}
            </button>
          ))}
          <button
            type="button"
            onClick={() => { setDays(''); setError(null) }}
            className={[
              'px-2 py-1 text-xs rounded-sm border transition-colors',
              days.trim() === ''
                ? 'border-(--color-accent) text-(--color-accent)'
                : 'border-(--color-border-default) text-(--color-text-muted)',
            ].join(' ')}
          >
            {t('users.banned.presetPermanent')}
          </button>
        </div>
      </div>

      <div>
        <label htmlFor="ban-reason" className="text-xs text-(--color-text-muted) block mb-1">
          {t('users.banned.reasonLabel')}
        </label>
        <input
          id="ban-reason"
          type="text"
          autoComplete="off"
          required
          maxLength={MAX_REASON_LENGTH}
          value={reason}
          onChange={(e) => { setReason(e.target.value); setError(null) }}
          placeholder={t('users.banned.reasonPlaceholder')}
          className="w-full px-3 py-2.5 text-base bg-(--color-bg-elevated) border border-(--color-border-default) rounded-sm text-(--color-text-primary) placeholder:text-(--color-text-muted) focus:outline-none focus:border-(--color-accent)"
        />
        <span className="text-xs text-(--color-text-muted) block text-right mt-1">
          {reason.length}/{MAX_REASON_LENGTH}
        </span>
      </div>

      <div className="flex gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 py-2.5 text-sm text-(--color-text-muted) border border-(--color-border-default) rounded-sm"
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="flex-1 py-2.5 text-sm font-medium bg-(--color-status-cancelled) text-(--color-text-on-accent) rounded-sm disabled:opacity-50"
        >
          {isSubmitting ? t('common.loading') : t('users.banned.confirm')}
        </button>
      </div>
    </form>
  )
}
