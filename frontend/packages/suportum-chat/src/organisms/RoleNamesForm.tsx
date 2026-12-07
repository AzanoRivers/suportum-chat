import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { RotateCcw, UserCog } from 'lucide-react'
import { translateIn, useI18n, type Locale } from '../i18n'
import { Spinner } from '../atoms/Spinner'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { ConfirmDialog, type ConfirmOutcome } from '../molecules/ConfirmDialog'
import { RoleBadge } from '../molecules/RoleBadge'
import { RoleNameRow } from '../molecules/RoleNameRow'
import { SettingsField } from '../molecules/SettingsField'
import { SettingsSection } from '../molecules/SettingsSection'
import { useRoleNamesStore } from '../store/roleNamesStore'
import { fetchRoleNames, resetRoleNames, saveRoleNames } from '../lib/roleNamesApi'
import { activeElementOf } from '../lib/domScope'
import { fillTemplate } from '../lib/template'
import {
  ROLE_IDS,
  ROLE_LOCALES,
  ROLE_NAME_MAX,
  buildRoleNamesPatch,
  canSaveRoleNames,
  draftFromNames,
  hasCustomNames,
  previewName,
  validateRoleNames,
  type RoleDraft,
  type RoleId,
} from '../lib/roleNames'

function errorText(t: (key: string) => string, code: string): string {
  const key = `errors.${code}`
  const text = t(key)
  return text === key ? t('errors.INTERNAL_ERROR') : text
}

// Microapp "Roles" de Ajustes (solo admin): una matriz compacta, rol por fila e idioma por columna (RoleNameRow), con el nombre por
// defecto de cada idioma de placeholder y un contador de 24 caracteres por celda; vista previa en vivo con una fila por idioma y
// las insignias de color; Guardar (solo con cambios y sin errores) y Restablecer con confirmacion. La validacion del cliente repite
// la del backend (largo, `<` `>`, repetidos DENTRO de cada idioma); el servidor responde ROLE_NAME_INVALID o ROLE_NAME_DUPLICATE
// por si algo se escapa. Los nombres guardados viven en roleNamesStore: al guardar, todo el widget cambia.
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

  const change = (id: RoleId, locale: Locale, text: string) => {
    setDraft({ ...value, [id]: { ...value[id], [locale]: text } })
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
        <div className="role-names__matrix">
          <div className="role-names__head" aria-hidden="true">
            <span />
            {ROLE_LOCALES.map((locale) => (
              <span key={locale} className="role-names__col">{t(`settings.roles.languages.${locale}`)}</span>
            ))}
          </div>
          {ROLE_IDS.map((id) => (
            <RoleNameRow
              key={id}
              role={id}
              values={value[id]}
              issues={issues[id]}
              disabled={saving}
              onChange={(locale, text) => change(id, locale, text)}
            />
          ))}
        </div>
        <p className="settings-field__hint">{fillTemplate(t('settings.roles.hint'), { max })}</p>
        <SettingsField label={t('settings.roles.preview')}>
          <div className="role-names__previews" role="group" aria-label={t('settings.roles.preview')}>
            {ROLE_LOCALES.map((locale) => {
              const language = t(`settings.roles.languages.${locale}`)
              const tIn = (key: string) => translateIn(locale, key)
              return (
                <div
                  key={locale}
                  className="role-names__preview-row"
                  role="group"
                  aria-label={fillTemplate(t('settings.roles.previewFor'), { language })}
                >
                  <span className="role-names__lang">{language}</span>
                  <div className="role-names__preview">
                    {ROLE_IDS.map((id) => (
                      <RoleBadge key={id} role={id} label={previewName(id, locale, value, issues, tIn)} />
                    ))}
                  </div>
                </div>
              )
            })}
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
