import { useCallback, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, KeyRound, RefreshCw } from 'lucide-react'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { ConfirmDialog } from '../molecules/ConfirmDialog'
import { CopyField } from '../molecules/CopyField'
import { SettingsSection } from '../molecules/SettingsSection'
import { SettingsSwitch } from '../molecules/SettingsSwitch'
import { activeElementOf } from '../lib/domScope'
import type { ConfirmOutcome } from '../lib/confirmDialog'
import { needsDisableConfirm, type ToggleResult } from '../lib/domainGuard'
import { maskApiKey, rotateFailureMessage, rotateWarningKey, type RotateResult } from '../lib/projectKey'

interface ProjectKeySectionProps {
  /** Clave publica actual del proyecto (`sproj_...`). Tras rotar, quien monta la seccion pasa la nueva. */
  apiKey: string
  /** Regenera la clave. Nunca lanza: devuelve el resultado. */
  onRotate: () => Promise<RotateResult>
  /** Validar el dominio del sitio (activo por defecto). */
  enforceDomain: boolean
  /** Cambia la validacion de dominio de forma optimista. Nunca lanza: devuelve el resultado. */
  onEnforceDomainChange: (next: boolean) => Promise<ToggleResult>
}

// Seccion "Clave del widget" de Ajustes (solo admin): la clave publica enmascarada con Mostrar/Ocultar y Copiar, y el boton
// para regenerarla con confirmacion. La clave nueva vive solo en el estado de la pantalla: no se persiste en ningun
// almacenamiento. El widget en curso sigue funcionando porque usa JWT; los demas sitios dejan de cargar hasta actualizarla.
export function ProjectKeySection({ apiKey, onRotate, enforceDomain, onEnforceDomainChange }: ProjectKeySectionProps) {
  const { t } = useI18n()
  const [revealed, setRevealed] = useState(true)
  const [pending, setPending] = useState<{ opener: HTMLElement | null } | null>(null)
  const [failure, setFailure] = useState<{ key: string; minutes: number | null } | null>(null)
  const [warningCode, setWarningCode] = useState<string | null>(null)
  const [pendingDisable, setPendingDisable] = useState<{ opener: HTMLElement | null } | null>(null)
  const [domainFailed, setDomainFailed] = useState(false)
  const [domainBusy, setDomainBusy] = useState(false)
  const domainSwitchRef = useRef<HTMLButtonElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const rotateBtnRef = useRef<HTMLButtonElement>(null)

  const requestRotate = () => {
    const active = activeElementOf(rootRef.current)
    setFailure(null)
    setPending({ opener: active instanceof HTMLElement ? active : null })
  }

  const confirmRotate = useCallback(async (): Promise<ConfirmOutcome> => {
    const result = await onRotate()
    if (!result.ok) {
      setFailure(rotateFailureMessage(result))
      return { ok: false, code: result.code }
    }
    setFailure(null)
    setWarningCode(result.warningCode)
    // La clave nueva se muestra completa para copiarla enseguida.
    setRevealed(true)
    return { ok: true }
  }, [onRotate])

  const applyDomain = useCallback(async (next: boolean): Promise<ConfirmOutcome> => {
    setDomainFailed(false)
    setDomainBusy(true)
    const result = await onEnforceDomainChange(next)
    setDomainBusy(false)
    if (!result.ok) setDomainFailed(true)
    return result
  }, [onEnforceDomainChange])

  const toggleDomain = () => {
    const next = !enforceDomain
    if (needsDisableConfirm(next)) {
      const active = activeElementOf(rootRef.current)
      setPendingDisable({ opener: active instanceof HTMLElement ? active : null })
      return
    }
    void applyDomain(next)
  }
  const confirmDisable = useCallback(() => applyDomain(false), [applyDomain])
  const closeDisable = useCallback(() => setPendingDisable(null), [])
  const domainFallbackFocus = useCallback((): HTMLElement | null => domainSwitchRef.current, [])

  const closeRotate = useCallback(() => setPending(null), [])
  const fallbackFocus = useCallback((): HTMLElement | null => rotateBtnRef.current, [])

  const errorText = failure
    ? t(failure.key).replace('{n}', String(failure.minutes ?? ''))
    : t('settings.key.rotateError')

  const notice = useMemo<Feedback | null>(
    () => (warningCode ? { type: 'warning', message: t(rotateWarningKey(warningCode)) } : null),
    [warningCode, t],
  )

  return (
    <div ref={rootRef}>
      <SettingsSection title={t('settings.key.title')} description={t('settings.key.note')} icon={KeyRound} tone="critical">
        <div className="project-key__row">
          <CopyField
            value={apiKey}
            display={revealed ? apiKey : maskApiKey(apiKey)}
            label={t('settings.copyKey')}
            copiedLabel={t('integrations.public.copied')}
            failedLabel={t('integrations.dialog.copyFailed')}
          />
          <button
            type="button"
            className="project-key__toggle"
            aria-pressed={revealed}
            aria-label={t(revealed ? 'settings.key.hide' : 'settings.key.show')}
            title={t(revealed ? 'settings.key.hide' : 'settings.key.show')}
            onClick={() => setRevealed((r) => !r)}
          >
            {revealed ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          </button>
        </div>

        <FeedbackBanner feedback={notice} effect="none" />

        <button
          ref={rotateBtnRef}
          type="button"
          className="integrations__btn integrations__btn--danger project-key__rotate"
          disabled={pending !== null}
          onClick={requestRotate}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>{t('settings.key.rotate')}</span>
        </button>
        <p className="settings-field__hint">{t('settings.key.help')}</p>

        <div className="project-key__domain">
          <SettingsSwitch
            label={t('settings.domain.title')}
            description={t(enforceDomain ? 'settings.domain.helpOn' : 'settings.domain.helpOff')}
            checked={enforceDomain}
            onChange={toggleDomain}
            disabled={domainBusy}
            error={domainFailed ? t('settings.domain.error') : ''}
            buttonRef={domainSwitchRef}
          />
        </div>
      </SettingsSection>

      {pendingDisable && (
        <ConfirmDialog
          title={t('settings.domain.dialog.title')}
          description={t('settings.domain.dialog.body')}
          confirmLabel={t('settings.domain.dialog.confirm')}
          cancelLabel={t('settings.domain.dialog.cancel')}
          busyLabel={t('settings.domain.dialog.busy')}
          errorText={t('settings.domain.error')}
          tone="danger"
          onConfirm={confirmDisable}
          onClosed={closeDisable}
          returnFocusTo={pendingDisable.opener}
          fallbackFocus={domainFallbackFocus}
        />
      )}

      {pending && (
        <ConfirmDialog
          title={t('settings.key.dialog.title')}
          description={t('settings.key.dialog.body')}
          confirmLabel={t('settings.key.dialog.confirm')}
          cancelLabel={t('settings.key.dialog.cancel')}
          busyLabel={t('settings.key.dialog.busy')}
          errorText={errorText}
          tone="danger"
          onConfirm={confirmRotate}
          onClosed={closeRotate}
          returnFocusTo={pending.opener}
          fallbackFocus={fallbackFocus}
        />
      )}
    </div>
  )
}
