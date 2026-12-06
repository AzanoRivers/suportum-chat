import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { RotateCcw, UserCog } from 'lucide-react'
import { useI18n } from '../i18n'
import { Input } from '../atoms/Input'
import { Spinner } from '../atoms/Spinner'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { ConfirmDialog, type ConfirmOutcome } from '../molecules/ConfirmDialog'
import { RoleBadge } from '../molecules/RoleBadge'
import { SettingsField } from '../molecules/SettingsField'
import { SettingsSection } from '../molecules/SettingsSection'
import { useRoleNamesStore } from '../store/roleNamesStore'
import { fetchRoleNames, resetRoleNames, saveRoleNames } from '../lib/roleNamesApi'
import { activeElementOf } from '../lib/domScope'
import { fillTemplate } from '../lib/template'
import {
  NO_ROLE_NAMES,
  ROLE_IDS,
  ROLE_NAME_MAX,
  buildRoleNamesPatch,
  canSaveRoleNames,
  draftFromNames,
  hasCustomNames,
  issueKey,
  nameLength,
  previewName,
  roleName,
  validateRoleNames,
  type RoleDraft,
  type RoleId,
} from '../lib/roleNames'

function errorText(t: (key: string) => string, code: string): string {
  const key = `errors.${code}`
  const text = t(key)
  return text === key ? t('errors.INTERNAL_ERROR') : text
}

// Microapp "Roles" de Ajustes (solo admin): tres campos con el nombre por defecto de placeholder, contador de 24 caracteres,
// vista previa en vivo con las insignias de color, Guardar (solo con cambios y sin errores) y Restablecer con confirmacion.
// La validacion del cliente repite la del backend (largo, `<` `>`, repetidos); el servidor responde ROLE_NAME_INVALID o
// ROLE_NAME_DUPLICATE por si algo se escapa. Los nombres guardados viven en roleNamesStore: al guardar, todo el widget cambia.
export function RoleNamesForm() {
  const { t } = useI18n()
  const names = useRoleNamesStore((s) => s.names)
  const loaded = useRoleNamesStore((s) => s.loaded)
  const failed = useRoleNamesStore((s) => s.failed)
  const [draft, setDraft] = useState<RoleDraft | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<'saved' | 'reset' | null>(null)
  const [pending, setPending] = useState<{ opener: HTMLElement | null } | null>(null)
  const rootRef = useRef<HTMLFormElement>(null)
  const resetBtnRef = useRef<HTMLButtonElement>(null)

  // La carga la lanza useRoleNamesSync al iniciar sesion; si aun no llego (la sesion se acaba de verificar) se pide aqui.
  useEffect(() => {
    if (!loaded && !failed) void fetchRoleNames()
  }, [loaded, failed])

  const value = draft ?? draftFromNames(names)
  const issues = validateRoleNames(value)
  const canSave = canSaveRoleNames(names, value)

  const feedback = useMemo<Feedback | null>(() => {
    if (error) return { type: 'error', message: error }
    if (done) return { type: 'success', message: t(done === 'saved' ? 'settings.roles.saved' : 'settings.roles.resetDone') }
    return null
  }, [error, done, t])

  const closeReset = useCallback(() => setPending(null), [])
  const resetFallbackFocus = useCallback((): HTMLElement | null => resetBtnRef.current ?? rootRef.current, [])
  const confirmReset = useCallback(async (): Promise<ConfirmOutcome> => {
    const result = await resetRoleNames()
    if (result.ok) {
      setDraft(null)
      setError(null)
      setDone('reset')
    }
    return result
  }, [])

  if (!loaded) {
    if (failed) {
      const retry: Feedback = {
        type: 'error',
        message: t('settings.loadError'),
        action: { label: t('common.retry'), onClick: () => { void fetchRoleNames({ force: true }) } },
      }
      return <FeedbackBanner feedback={retry} effect="none" />
    }
    return <div className="settings__loading"><Spinner size="md" label={t('common.loading')} /></div>
  }

  const change = (id: RoleId, text: string) => {
    setDraft({ ...value, [id]: text })
    setDone(null)
    setError(null)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving || !canSave) return
    setSaving(true)
    setError(null)
    setDone(null)
    const result = await saveRoleNames(buildRoleNamesPatch(names, value))
    setSaving(false)
    if (result.ok) {
      setDraft(null)
      setDone('saved')
    } else {
      setError(errorText(t, result.code))
    }
  }

  const requestReset = () => {
    const active = activeElementOf(rootRef.current)
    setDone(null)
    setError(null)
    setPending({ opener: active instanceof HTMLElement ? active : null })
  }

  const max = String(ROLE_NAME_MAX)

  return (
    <form ref={rootRef} className="settings__form" onSubmit={(e) => { void submit(e) }} noValidate>
      <SettingsSection title={t('settings.roles.title')} description={t('settings.roles.description')} icon={UserCog}>
        {ROLE_IDS.map((id) => {
          const issue = issues[id]
          const inputId = `settings-role-${id}`
          const length = nameLength(value[id].trim())
          const defaultName = roleName(id, NO_ROLE_NAMES, t)
          return (
            <SettingsField key={id} label={defaultName} htmlFor={inputId}>
              <Input
                id={inputId}
                value={value[id]}
                placeholder={defaultName}
                onChange={(e) => change(id, e.target.value)}
                disabled={saving}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-describedby={`${inputId}-count`}
                error={issue ? fillTemplate(t(issueKey(issue)), { max }) : undefined}
              />
              <p
                id={`${inputId}-count`}
                className={['role-names__counter', length > ROLE_NAME_MAX ? 'role-names__counter--over' : ''].filter(Boolean).join(' ')}
              >
                {fillTemplate(t('settings.roles.counter'), { n: String(length), max })}
              </p>
            </SettingsField>
          )
        })}
        <p className="settings-field__hint">{fillTemplate(t('settings.roles.hint'), { max })}</p>
        <SettingsField label={t('settings.roles.preview')}>
          <div className="role-names__preview" role="group" aria-label={t('settings.roles.preview')}>
            {ROLE_IDS.map((id) => (
              <RoleBadge key={id} role={id} label={previewName(id, value, issues, t)} />
            ))}
          </div>
        </SettingsField>
      </SettingsSection>

      <div className="settings__savebar">
        <FeedbackBanner feedback={feedback} effect="none" />
        <button type="submit" className="settings__save" disabled={saving || !canSave}>
          {saving ? <Spinner size="sm" label={t('common.loading')} /> : t('settings.roles.save')}
        </button>
        <button
          ref={resetBtnRef}
          type="button"
          className="integrations__btn role-names__reset"
          disabled={saving || pending !== null || !hasCustomNames(names)}
          onClick={requestReset}
        >
          <RotateCcw size={14} aria-hidden="true" />
          <span>{t('settings.roles.reset')}</span>
        </button>
      </div>

      {pending && (
        <ConfirmDialog
          title={t('settings.roles.dialog.title')}
          description={t('settings.roles.dialog.body')}
          confirmLabel={t('settings.roles.dialog.confirm')}
          cancelLabel={t('settings.roles.dialog.cancel')}
          busyLabel={t('settings.roles.dialog.busy')}
          errorText={t('settings.roles.dialog.error')}
          tone="warning"
          onConfirm={confirmReset}
          onClosed={closeReset}
          returnFocusTo={pending.opener}
          fallbackFocus={resetFallbackFocus}
        />
      )}
    </form>
  )
}
