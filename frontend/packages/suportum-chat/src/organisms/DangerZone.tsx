import { useCallback, useId, useRef, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { useI18n } from '../i18n'
import { Input } from '../atoms/Input'
import { Spinner } from '../atoms/Spinner'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { ConfirmDialog, type ConfirmOutcome } from '../molecules/ConfirmDialog'
import { SettingsSection } from '../molecules/SettingsSection'
import { SettingsField } from '../molecules/SettingsField'
import { SettingsSwitch } from '../molecules/SettingsSwitch'
import { useMaintenanceAdmin } from '../hooks/useMaintenanceAdmin'
import { activeElementOf } from '../lib/domScope'
import { MAINTENANCE_MESSAGE_MAX, projectNameMatches } from '../lib/maintenance'
import { fillTemplate } from '../lib/template'

interface DangerZoneProps {
  apiUrl: string
  apiKey: string
  projectName: string
}

function errorText(t: (key: string) => string, code: string): string {
  const key = `errors.${code}`
  const text = t(key)
  return text === key ? t('errors.INTERNAL_ERROR') : text
}

// Danger zone (solo admin): modo mantenimiento. Activar pide un mensaje opcional y escribir el nombre del proyecto; explica que
// client y agent seran expulsados. Desactivar pide un confirmar simple. Los errores salen en un FeedbackBanner sin romper el flujo.
export function DangerZone({ apiUrl, apiKey, projectName }: DangerZoneProps) {
  const { t } = useI18n()
  const uid = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const { status, isLoading, isSaving, reload, save } = useMaintenanceAdmin(apiUrl, apiKey)
  const [message, setMessage] = useState('')
  const [arming, setArming] = useState(false)
  const [typed, setTyped] = useState('')
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [disabling, setDisabling] = useState<{ opener: HTMLElement | null } | null>(null)

  const active = status?.maintenance === true
  const canActivate = projectNameMatches(typed, projectName) && !isSaving

  const onToggle = () => {
    setFeedback(null)
    if (active) {
      const el = activeElementOf(rootRef.current)
      setDisabling({ opener: el instanceof HTMLElement ? el : null })
    } else {
      setArming((v) => !v)
      setTyped('')
    }
  }

  const activate = async () => {
    if (!canActivate) return
    const result = await save(true, message)
    if (result.ok) {
      setArming(false)
      setTyped('')
      setFeedback({ type: 'success', message: t('settings.danger.maintenance.activated') })
    } else {
      setFeedback({ type: 'error', message: errorText(t, result.code) })
    }
  }

  const confirmDisable = useCallback(async (): Promise<ConfirmOutcome> => {
    const result = await save(false, '')
    if (result.ok) {
      setMessage('')
      setFeedback({ type: 'success', message: t('settings.danger.maintenance.deactivated') })
      return { ok: true }
    }
    return { ok: false, code: result.code }
  }, [save, t])

  const fallbackFocus = useCallback((): HTMLElement | null => rootRef.current, [])

  if (isLoading && status === null) {
    return <div className="settings__loading"><Spinner size="md" label={t('common.loading')} /></div>
  }
  if (status === null) {
    const retry: Feedback = {
      type: 'error',
      message: t('settings.loadError'),
      action: { label: t('common.retry'), onClick: reload },
    }
    return <FeedbackBanner feedback={retry} effect="none" />
  }

  const shownMessage = active ? (status.message ?? '') : message
  const messageId = `${uid}-message`
  const confirmId = `${uid}-confirm`

  return (
    <div ref={rootRef} tabIndex={-1} className="danger-zone">
      <SettingsSection
        tone="danger"
        icon={TriangleAlert}
        title={t('settings.danger.maintenance.title')}
        description={t('settings.danger.maintenance.description')}
      >
        <SettingsSwitch
          label={t('settings.danger.maintenance.label')}
          description={t(active ? 'settings.danger.maintenance.on' : 'settings.danger.maintenance.off')}
          checked={active}
          onChange={onToggle}
          disabled={isSaving}
        />

        <SettingsField label={t('settings.danger.maintenance.messageLabel')} htmlFor={messageId} hint={t('settings.danger.maintenance.messageHint')}>
          <Input
            id={messageId}
            value={shownMessage}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={MAINTENANCE_MESSAGE_MAX}
            disabled={active || isSaving}
            autoComplete="off"
          />
          <span className="extra-counter">{shownMessage.length}/{MAINTENANCE_MESSAGE_MAX}</span>
        </SettingsField>

        {arming && !active && (
          <div className="danger-zone__arm" role="group" aria-labelledby={`${confirmId}-title`}>
            <p id={`${confirmId}-title`} className="danger-zone__warn">{t('settings.danger.maintenance.warning')}</p>
            <SettingsField
              label={fillTemplate(t('settings.danger.maintenance.typeName'), { name: projectName })}
              htmlFor={confirmId}
            >
              <Input
                id={confirmId}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                disabled={isSaving}
              />
            </SettingsField>
            <div className="danger-zone__actions">
              <button type="button" className="danger-zone__btn" disabled={isSaving} onClick={() => { setArming(false); setTyped('') }}>
                {t('settings.danger.maintenance.cancel')}
              </button>
              <button
                type="button"
                className="danger-zone__btn danger-zone__btn--danger"
                disabled={!canActivate}
                onClick={() => { void activate() }}
              >
                {isSaving ? <Spinner size="sm" label={t('common.loading')} /> : t('settings.danger.maintenance.confirm')}
              </button>
            </div>
          </div>
        )}

        <FeedbackBanner feedback={feedback} effect="none" />
      </SettingsSection>

      {disabling && (
        <ConfirmDialog
          title={t('settings.danger.maintenance.offDialog.title')}
          description={t('settings.danger.maintenance.offDialog.body')}
          confirmLabel={t('settings.danger.maintenance.offDialog.confirm')}
          cancelLabel={t('settings.danger.maintenance.cancel')}
          busyLabel={t('settings.danger.maintenance.offDialog.busy')}
          errorText={t('settings.danger.maintenance.offDialog.error')}
          tone="warning"
          onConfirm={confirmDisable}
          onClosed={() => setDisabling(null)}
          returnFocusTo={disabling.opener}
          fallbackFocus={fallbackFocus}
        />
      )}
    </div>
  )
}
