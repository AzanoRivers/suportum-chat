import { useCallback, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Building2, Coins, Palette, Plug, TriangleAlert } from 'lucide-react'
import { useI18n, type Locale } from '../i18n'
import { useTheme } from '../providers/ThemeProvider'
import { Input } from '../atoms/Input'
import { Spinner } from '../atoms/Spinner'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { ThemePicker } from './ThemePicker'
import { ButtonStylePicker } from './ButtonStylePicker'
import { PositionPicker } from '../molecules/PositionPicker'
import { ButtonLabelField } from '../molecules/ButtonLabelField'
import { HomeTitleField } from '../molecules/HomeTitleField'
import { SettingsDivider } from '../molecules/SettingsDivider'
import { LogoUploader } from '../molecules/LogoUploader'
import { SettingsFrame } from '../molecules/SettingsFrame'
import { SettingsSection } from '../molecules/SettingsSection'
import { SettingsField } from '../molecules/SettingsField'
import { ChoiceGroup, type ChoiceOption } from '../molecules/ChoiceGroup'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { ThemeGlobalDialog } from '../molecules/ThemeGlobalDialog'
import { CurrencySelect } from '../molecules/CurrencySelect'
import { DangerZone } from './DangerZone'
import { IntegrationsPanel } from './IntegrationsPanel'
import { ProjectKeySection } from './ProjectKeySection'
import { RoleNamesForm } from './RoleNamesForm'
import { useProjectSettings, type ProjectSettingsApi } from '../hooks/useProjectSettings'
import { usePersonalTheme } from '../hooks/usePersonalTheme'
import type { Position } from '../lib/projectResponse'
import { THEMES, parseTheme, type ThemeId } from '../lib/themes'
import { normalizeButtonStyle, type ButtonStyle } from '../lib/buttonStyles'
import { DEFAULT_THEME_SCOPE, THEME_SCOPES, initialGlobalDraft, shouldSendGlobalTheme, type ThemeScope } from '../lib/themeScope'
import { activeElementOf } from '../lib/domScope'
import { fillTemplate } from '../lib/template'
import { BUTTON_LABEL_MAX } from '../lib/appearanceUi'
import {
  buildHomeTitlePayload,
  draftFromHomeTitle,
  hasHomeTitleIssues,
  validateHomeTitle,
  type HomeTitleDraft,
} from '../lib/homeTitle'
import { useAuthStore } from '../store/authStore'
import { useCurrencyStore } from '../store/currencyStore'
import { useProjectCurrency } from '../hooks/useProjectCurrency'
import { formatMinor } from '../lib/money'

const POSITIONS: Position[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left']
const LANGUAGES: Locale[] = ['en', 'es']
const NO_SERVER_INVALID: Record<Locale, boolean> = { en: false, es: false }

interface ProjectScreenProps {
  apiUrl: string
  title: string
  children: (api: ProjectSettingsApi) => ReactNode
}

// Pantalla del proyecto: carga el proyecto del admin y reparte el estado a su contenido. Con otro rol no monta nada ni pide
// nada al servidor (el backend ya impone admin). Cargando: spinner. Fallo: mensaje y boton Reintentar (nunca queda vacia).
function ProjectScreen({ apiUrl, title, children }: ProjectScreenProps) {
  const role = useAuthStore((s) => s.role)
  if (role !== 'admin') return null
  return <ProjectScreenContent apiUrl={apiUrl} title={title}>{children}</ProjectScreenContent>
}

function ProjectScreenContent({ apiUrl, title, children }: ProjectScreenProps) {
  const { t } = useI18n()
  const api = useProjectSettings(apiUrl)
  const retry = useMemo<Feedback>(
    () => ({ type: 'error', message: t('settings.loadError'), action: { label: t('common.retry'), onClick: api.reload } }),
    [t, api.reload],
  )

  if (api.isLoading && !api.project) {
    return (
      <SettingsFrame title={title}>
        <div className="settings__loading"><Spinner size="md" label={t('common.loading')} /></div>
      </SettingsFrame>
    )
  }
  if (!api.project) {
    return (
      <SettingsFrame title={title}>
        <FeedbackBanner feedback={retry} effect="none" />
      </SettingsFrame>
    )
  }
  return <SettingsFrame title={title}>{children(api)}</SettingsFrame>
}

function errorText(t: (key: string) => string, code: string): string {
  const key = `errors.${code}`
  const text = t(key)
  return text === key ? t('errors.INTERNAL_ERROR') : text
}

function SaveBar({ feedback, saving, label }: { feedback: Feedback | null; saving: boolean; label: string }) {
  const { t } = useI18n()
  return (
    <div className="settings__savebar">
      <FeedbackBanner feedback={feedback} effect="none" />
      <button type="submit" className="settings__save" disabled={saving}>
        {saving ? <Spinner size="sm" label={t('common.loading')} /> : label}
      </button>
    </div>
  )
}

// ── Clave y dominio ──────────────────────────────────────────────────
export function ProjectKeyScreen({ apiUrl }: { apiUrl: string }) {
  const { t } = useI18n()
  return (
    <ProjectScreen apiUrl={apiUrl} title={t('settings.screens.key')}>
      {(api) => (
        <ProjectKeySection
          apiKey={api.project?.api_key ?? ''}
          onRotate={api.rotateApiKey}
          enforceDomain={api.enforceDomain}
          onEnforceDomainChange={api.setEnforceDomain}
        />
      )}
    </ProjectScreen>
  )
}

// ── Apariencia del proyecto ──────────────────────────────────────────
export function ProjectAppearanceScreen({ apiUrl }: { apiUrl: string }) {
  const { t } = useI18n()
  return (
    <ProjectScreen apiUrl={apiUrl} title={t('settings.screens.appearance')}>
      {(api) => <AppearanceForm api={api} />}
    </ProjectScreen>
  )
}

function AppearanceForm({ api }: { api: ProjectSettingsApi }) {
  const { t, locale, setLocale } = useI18n()
  const { theme: appliedTheme, defaultTheme } = useTheme()
  const { project, isSaving, updateSettings } = api
  // f46: dos temas distintos. El PERSONAL (de la cuenta del admin) se guarda al instante, como en cliente y agente. El GLOBAL (de todo el
  // proyecto) es un borrador del formulario que solo viaja al guardar, tras un aviso de alcance. El interruptor arranca en Personal.
  const [scope, setScope] = useState<ThemeScope>(DEFAULT_THEME_SCOPE)
  const personalTheme = usePersonalTheme()
  const savedGlobal = parseTheme(project?.settings?.theme)
  const [theme, setTheme] = useState<ThemeId>(() => initialGlobalDraft(project?.settings?.theme, defaultTheme))
  const [themeTouched, setThemeTouched] = useState(false)
  const sendGlobalTheme = shouldSendGlobalTheme(themeTouched, theme, savedGlobal)
  // Aviso de alcance abierto (con el elemento que lo abrio, para devolverle el foco al cancelar).
  const [scopeAsk, setScopeAsk] = useState<{ opener: HTMLElement | null } | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const [position, setPosition] = useState<Position>((project?.settings?.position ?? 'bottom-right') as Position)
  // Estilo por defecto del boton (f47): siempre hay uno elegido en el selector (`beacon` si el proyecto no guardo ninguno) y viaja tal cual.
  const [buttonStyle, setButtonStyle] = useState<ButtonStyle>(() => normalizeButtonStyle(project?.settings?.button_style))
  const [buttonLabel, setButtonLabel] = useState(project?.settings?.button_label ?? '')
  const [homeTitle, setHomeTitle] = useState<HomeTitleDraft>(() => draftFromHomeTitle(project?.settings?.home_title))
  // Idiomas cuyo texto rechazo el servidor (HOME_TITLE_INVALID): se marcan hasta que ese texto cambie.
  const [homeTitleRejected, setHomeTitleRejected] = useState<Record<Locale, boolean>>(NO_SERVER_INVALID)
  const saved = project?.settings?.language
  const [language, setLanguage] = useState<Locale>(saved === 'en' || saved === 'es' ? saved : locale)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const positionOptions = useMemo<ChoiceOption<Position>[]>(
    () => POSITIONS.map((pos) => ({ value: pos, label: t(`settings.positions.${pos}`) })),
    [t],
  )
  const languageOptions = useMemo<ChoiceOption<Locale>[]>(
    () => LANGUAGES.map((lang) => ({ value: lang, label: t(`settings.languages.${lang}`) })),
    [t],
  )
  const scopeOptions = useMemo(
    () => THEME_SCOPES.map((value) => ({
      value,
      label: t(`settings.themeScope.${value}`),
      ...(value === 'global' ? { icon: TriangleAlert } : {}),
    })),
    [t],
  )
  const feedback = useMemo<Feedback | null>(() => {
    if (error) return { type: 'error', message: error }
    if (done) return { type: 'success', message: t('settings.saved') }
    return null
  }, [error, done, t])
  const personalThemeError = useMemo<Feedback | null>(
    () => (personalTheme.error ? { type: 'error', message: errorText(t, personalTheme.error) } : null),
    [personalTheme.error, t],
  )
  const homeTitleIssues = validateHomeTitle(homeTitle)
  const themeName = t(THEMES[defaultTheme].labelKey)
  // Ayuda breve del selector: el tema global actual y si la eleccion personal del admin lo tapa.
  const themeHint = scope === 'personal'
    ? t('settings.themeScope.hintPersonal')
    : [
        fillTemplate(t('settings.themeScope.hintGlobal'), { theme: themeName }),
        personalTheme.personal
          ? fillTemplate(t('settings.themeScope.hintGlobalCovered'), { personal: t(THEMES[personalTheme.personal].labelKey) })
          : t('settings.themeScope.hintGlobalVisible'),
      ].join(' ')

  // Guarda de verdad. Si el tema global cambio viaja `settings.theme`; si no, no se envia (el proyecto conserva el que tenia).
  const save = async () => {
    const result = await updateSettings({
      settings: {
        ...(sendGlobalTheme ? { theme } : {}),
        position, button_style: buttonStyle, button_label: buttonLabel, language, home_title: buildHomeTitlePayload(homeTitle),
      },
    })
    if (result.ok) {
      setDone(true)
      setThemeTouched(false)
    } else {
      if (result.code === 'HOME_TITLE_INVALID') {
        setHomeTitleRejected({ en: homeTitle.en.trim() !== '', es: homeTitle.es.trim() !== '' })
      }
      setError(errorText(t, result.code))
    }
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    setDone(false)
    setHomeTitleRejected(NO_SERVER_INVALID)
    // El servidor valida igual: aqui solo se evita enviar lo que ya se ve invalido (cada entrada muestra su mensaje).
    if (hasHomeTitleIssues(homeTitleIssues)) {
      setError(t('errors.HOME_TITLE_INVALID'))
      return
    }
    // Cambiar el tema GLOBAL afecta a todos: antes de enviar nada (tampoco el resto del formulario) se pide confirmacion.
    if (sendGlobalTheme) {
      const submitter = (e.nativeEvent as SubmitEvent).submitter
      const active = submitter ?? activeElementOf(formRef.current)
      setScopeAsk({ opener: active instanceof HTMLElement ? active : null })
      return
    }
    void save()
  }
  const closeScopeAsk = useCallback(() => setScopeAsk(null), [])

  return (
    <form ref={formRef} className="settings__form" onSubmit={submit}>
      <SettingsSection title={t('settings.sections.appearance.title')} description={t('settings.sections.appearance.description')} icon={Palette}>
        <SettingsField label={t('settings.theme')} hint={themeHint}>
          <div className="theme-scope">
            <SegmentedControl<ThemeScope>
              label={t('settings.themeScope.label')}
              options={scopeOptions}
              value={scope}
              onChange={setScope}
            />
            {scope === 'global' && (
              <p className="theme-scope__notice" role="note">
                <TriangleAlert size={14} strokeWidth={2} aria-hidden="true" />
                <span>{t('settings.themeScope.globalNotice')}</span>
              </p>
            )}
            {scope === 'personal' ? (
              <>
                <ThemePicker
                  label={t('settings.theme')}
                  value={appliedTheme}
                  onChange={personalTheme.choose}
                  reset={{ label: t('settings.themeUseProject'), disabled: personalTheme.personal === null, onClick: personalTheme.reset }}
                />
                <FeedbackBanner feedback={personalThemeError} effect="none" />
              </>
            ) : (
              <ThemePicker
                label={t('settings.theme')}
                value={theme}
                onChange={(id) => { setTheme(id); setThemeTouched(true); setDone(false) }}
              />
            )}
          </div>
        </SettingsField>
        <SettingsField label={t('settings.chatLanguage')} hint={t('settings.appearance.hints.language')}>
          <ChoiceGroup
            label={t('settings.chatLanguage')}
            name="language"
            options={languageOptions}
            value={language}
            onChange={(next) => { setLanguage(next); setLocale(next); setDone(false) }}
          />
        </SettingsField>
        <SettingsDivider label={t('settings.adminDivider')} />
        <SettingsField label={t('settings.positionDefault')} hint={t('settings.appearance.hints.position')}>
          <PositionPicker
            label={t('settings.positionDefault')}
            options={positionOptions}
            value={position}
            onChange={(next) => { setPosition(next); setDone(false) }}
          />
        </SettingsField>
        <SettingsField label={t('settings.buttonStyleDefault')} hint={t('settings.appearance.hints.buttonStyle')}>
          <ButtonStylePicker
            label={t('settings.buttonStyleDefault')}
            value={buttonStyle}
            onChange={(next) => { setButtonStyle(next); setDone(false) }}
          />
        </SettingsField>
        <SettingsField
          label={t('settings.buttonLabel')}
          htmlFor="settings-button-label"
          hint={fillTemplate(t('settings.appearance.hints.buttonLabel'), { max: String(BUTTON_LABEL_MAX), default: t('widget.defaultButtonLabel') })}
        >
          <ButtonLabelField
            id="settings-button-label"
            value={buttonLabel}
            onChange={(next) => { setButtonLabel(next); setDone(false) }}
            disabled={isSaving}
          />
        </SettingsField>
        <SettingsField label={t('settings.homeTitle')}>
          <HomeTitleField
            values={homeTitle}
            issues={homeTitleIssues}
            serverInvalid={homeTitleRejected}
            onChange={(locale, text) => {
              setHomeTitle((current) => ({ ...current, [locale]: text }))
              setHomeTitleRejected((current) => ({ ...current, [locale]: false }))
              setDone(false)
            }}
            disabled={isSaving}
          />
        </SettingsField>
      </SettingsSection>
      <SaveBar feedback={feedback} saving={isSaving} label={t('settings.save')} />
      {scopeAsk && (
        <ThemeGlobalDialog
          onApply={() => { void save() }}
          onClosed={closeScopeAsk}
          returnFocusTo={scopeAsk.opener}
        />
      )}
    </form>
  )
}

// ── Identidad ────────────────────────────────────────────────────────
export function ProjectIdentityScreen({ apiUrl }: { apiUrl: string }) {
  const { t } = useI18n()
  return (
    <ProjectScreen apiUrl={apiUrl} title={t('settings.screens.identity')}>
      {(api) => <IdentityForm apiUrl={apiUrl} api={api} />}
    </ProjectScreen>
  )
}

function IdentityForm({ apiUrl, api }: { apiUrl: string; api: ProjectSettingsApi }) {
  const { t } = useI18n()
  const { project, isSaving, updateSettings } = api
  const [name, setName] = useState(project?.name ?? '')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [logoFeedback, setLogoFeedback] = useState<Feedback | null>(null)
  const feedback = useMemo<Feedback | null>(() => {
    if (error) return { type: 'error', message: error }
    if (done) return { type: 'success', message: t('settings.saved') }
    return null
  }, [error, done, t])

  // El logo se guarda al instante: se muestra el resultado (guardado o error) bajo el campo.
  const changeLogo = async (url: string | null) => {
    setLogoFeedback(null)
    const result = await updateSettings({ settings: { logo_url: url } })
    setLogoFeedback(result.ok
      ? { type: 'success', message: t('settings.saved') }
      : { type: 'error', message: errorText(t, result.code) })
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setDone(false)
    const result = await updateSettings({ name })
    if (result.ok) setDone(true)
    else setError(errorText(t, result.code))
  }

  return (
    <form className="settings__form" onSubmit={(e) => { void submit(e) }}>
      <SettingsSection title={t('settings.sections.identity.title')} description={t('settings.sections.identity.description')} icon={Building2}>
        <SettingsField label={t('settings.projectName')} htmlFor="settings-project-name">
          <Input
            id="settings-project-name"
            value={name}
            onChange={(e) => { setName(e.target.value); setDone(false) }}
            required
            maxLength={120}
            autoComplete="off"
          />
        </SettingsField>
        <SettingsField label={t('settings.branding')}>
          <LogoUploader
            currentUrl={project?.settings?.logo_url ?? null}
            apiUrl={apiUrl}
            disabled={isSaving}
            onChange={(url) => { void changeLogo(url) }}
          />
          <FeedbackBanner feedback={logoFeedback} effect="none" />
        </SettingsField>
      </SettingsSection>
      <SaveBar feedback={feedback} saving={isSaving} label={t('settings.save')} />
    </form>
  )
}

// ── Integraciones (claves de servidor de pagos, otra cosa que la clave del widget) ──
export function ProjectIntegrationsScreen({ apiUrl }: { apiUrl: string }) {
  const { t } = useI18n()
  return (
    <ProjectScreen apiUrl={apiUrl} title={t('settings.screens.integrations')}>
      {(api) => (
        <>
          <SettingsSection title={t('settings.integrationsNote.title')} description={t('settings.integrationsNote.body')} icon={Plug}>
            <></>
          </SettingsSection>
          <IntegrationsPanel apiUrl={apiUrl} publicKey={api.project?.api_key ?? ''} />
        </>
      )}
    </ProjectScreen>
  )
}

// ── Moneda del chat ──────────────────────────────────────────────────
export function ProjectCurrencyScreen({ apiUrl }: { apiUrl: string }) {
  const { t } = useI18n()
  return (
    <ProjectScreen apiUrl={apiUrl} title={t('settings.screens.currency')}>
      {() => <CurrencyForm />}
    </ProjectScreen>
  )
}

function CurrencyForm() {
  const { t, locale } = useI18n()
  const { defaultCurrency, supported, loaded, failed } = useProjectCurrency()
  const [choice, setChoice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const value = choice ?? defaultCurrency
  const feedback = useMemo<Feedback | null>(() => {
    if (error) return { type: 'error', message: error }
    if (done) return { type: 'success', message: t('settings.saved') }
    return null
  }, [error, done, t])

  if (!loaded) {
    if (failed) {
      const retry: Feedback = {
        type: 'error',
        message: t('settings.loadError'),
        action: { label: t('common.retry'), onClick: () => { void useCurrencyStore.getState().fetchCurrency() } },
      }
      return <FeedbackBanner feedback={retry} effect="none" />
    }
    return <div className="settings__loading"><Spinner size="md" label={t('common.loading')} /></div>
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    setDone(false)
    const result = await useCurrencyStore.getState().saveDefault(value)
    setSaving(false)
    if (result.ok) {
      setChoice(null)
      setDone(true)
    } else {
      setError(errorText(t, result.code))
    }
  }

  // Ejemplo con el simbolo y los decimales de la moneda elegida, para verlos antes de guardar.
  const example = formatMinor(123456, value, locale)

  return (
    <form className="settings__form" onSubmit={(e) => { void submit(e) }}>
      <SettingsSection title={t('settings.currency.title')} description={t('settings.currency.description')} icon={Coins}>
        <SettingsField label={t('settings.currency.label')} htmlFor="settings-currency" hint={t('settings.currency.notice')}>
          <CurrencySelect
            id="settings-currency"
            value={value}
            supported={supported}
            disabled={saving}
            onChange={(code) => { setChoice(code); setDone(false); setError(null) }}
          />
          <p className="settings-field__hint">{t('settings.currency.example').replace('{amount}', example)}</p>
        </SettingsField>
      </SettingsSection>
      <SaveBar feedback={feedback} saving={saving} label={t('settings.save')} />
    </form>
  )
}

// ── Nombres de los roles ─────────────────────────────────────────────
export function ProjectRolesScreen({ apiUrl }: { apiUrl: string }) {
  const { t } = useI18n()
  return (
    <ProjectScreen apiUrl={apiUrl} title={t('settings.screens.roles')}>
      {() => <RoleNamesForm />}
    </ProjectScreen>
  )
}

// ── Danger zone (modo mantenimiento) ─────────────────────────────────
export function ProjectDangerScreen({ apiUrl }: { apiUrl: string }) {
  const { t } = useI18n()
  return (
    <ProjectScreen apiUrl={apiUrl} title={t('settings.screens.danger')}>
      {(api) => <DangerZone apiUrl={apiUrl} apiKey={api.project?.api_key ?? ''} projectName={api.project?.name ?? ''} />}
    </ProjectScreen>
  )
}
