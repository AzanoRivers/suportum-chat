import { useContext, useMemo, useState } from 'react'
import { Bell, Palette } from 'lucide-react'
import { useI18n, type Locale } from '../i18n'
import { useTheme } from '../providers/ThemeProvider'
import { usePersonalTheme } from '../hooks/usePersonalTheme'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { usePersistence } from '../providers/PersistenceContext'
import { SettingsFrame } from '../molecules/SettingsFrame'
import { SettingsSection } from '../molecules/SettingsSection'
import { SettingsField } from '../molecules/SettingsField'
import { SettingsSwitch } from '../molecules/SettingsSwitch'
import { ChoiceGroup, type ChoiceOption } from '../molecules/ChoiceGroup'
import { PositionPicker } from '../molecules/PositionPicker'
import { ThemePicker } from './ThemePicker'
import { ButtonStylePicker } from './ButtonStylePicker'
import { DefaultPositionContext } from '../atoms/DefaultPositionContext'
import { ChatButtonContext } from '../atoms/ChatButtonContext'
import { usePersonalPosition } from '../hooks/usePersonalPosition'
import { usePersonalButtonStyle } from '../hooks/usePersonalButtonStyle'
import { buttonStyleLabelKey } from '../lib/buttonStyles'
import { POSITION_GRID } from '../lib/appearanceUi'
import { fillTemplate } from '../lib/template'
import { isChatSoundEnabled, setChatSoundEnabled } from '../lib/chatAlert'
import { serializeSoundPref } from '../lib/soundPref'
import { STORAGE_KEYS, writeStorage } from '../lib/safeStorage'
import { useAuthStore } from '../store/authStore'
import type { Position } from '../lib/projectResponse'

const LANGUAGES: Locale[] = ['en', 'es']

function errorText(t: (key: string) => string, code: string): string {
  const key = `errors.${code}`
  const text = t(key)
  return text === key ? t('errors.INTERNAL_ERROR') : text
}

function isPersonalRole(role: string | null): boolean {
  return role === 'client' || role === 'agent'
}

// Preferencias personales (client y agent). Se aplican al instante, sin boton Guardar. El tema se guarda en la CUENTA (f46: se ve igual en
// todos los dispositivos; el almacenamiento propio del widget solo guarda su copia local, apagable con persist={false}). El idioma y la
// esquina y el estilo del boton siguen siendo de este dispositivo. El admin tiene su pantalla propia (ProjectScreens).

/** Tema (de la cuenta), idioma, esquina y estilo del boton. */
export function PersonalAppearanceScreen() {
  const role = useAuthStore((s) => s.role)
  if (!isPersonalRole(role)) return null
  return <PersonalAppearanceContent />
}

function PersonalAppearanceContent() {
  const { t, locale, setLocale } = useI18n()
  const { theme } = useTheme()
  const themeAccount = usePersonalTheme()
  const themeError = useMemo<Feedback | null>(
    () => (themeAccount.error ? { type: 'error', message: errorText(t, themeAccount.error) } : null),
    [themeAccount.error, t],
  )
  const languageOptions = useMemo<ChoiceOption<Locale>[]>(
    () => LANGUAGES.map((lang) => ({ value: lang, label: t(`settings.languages.${lang}`) })),
    [t],
  )
  const positionOptions = useMemo<ChoiceOption<Position>[]>(
    () => POSITION_GRID.map((pos) => ({ value: pos, label: t(`settings.positions.${pos}`) })),
    [t],
  )
  // La esquina del boton se aplica al instante (sin Guardar) y se guarda solo en este dispositivo. Sin eleccion propia rige la del proyecto.
  const defaultPosition = useContext(DefaultPositionContext)
  const { personal, choose, reset } = usePersonalPosition()
  // El estilo del boton igual (f47): al instante, solo en este dispositivo. Sin eleccion propia rige el del proyecto (o `beacon`).
  const { defaultStyle } = useContext(ChatButtonContext)
  const personalStyle = usePersonalButtonStyle()
  return (
    <SettingsFrame title={t('settings.screens.personalAppearance')}>
      <SettingsSection title={t('settings.personal.appearance.title')} description={t('settings.personal.appearance.description')} icon={Palette}>
        <SettingsField label={t('settings.theme')} hint={t('settings.appearance.hints.themePersonal')}>
          <ThemePicker
            label={t('settings.theme')}
            value={theme}
            onChange={themeAccount.choose}
            reset={{ label: t('settings.themeUseProject'), disabled: themeAccount.personal === null, onClick: themeAccount.reset }}
          />
          <FeedbackBanner feedback={themeError} effect="none" />
        </SettingsField>
        <SettingsField label={t('settings.language')} hint={t('settings.appearance.hints.languagePersonal')}>
          <ChoiceGroup label={t('settings.language')} name="personal-language" options={languageOptions} value={locale} onChange={setLocale} />
        </SettingsField>
        <SettingsField
          label={t('settings.position')}
          hint={fillTemplate(t('settings.appearance.hints.positionPersonal'), { corner: t(`settings.positions.${defaultPosition}`) })}
        >
          <PositionPicker
            label={t('settings.position')}
            options={positionOptions}
            value={personal ?? defaultPosition}
            onChange={choose}
            reset={{ label: t('settings.positionUseDefault'), disabled: personal === null, onClick: reset }}
          />
        </SettingsField>
        <SettingsField
          label={t('settings.buttonStyle')}
          hint={fillTemplate(t('settings.appearance.hints.buttonStylePersonal'), { style: t(buttonStyleLabelKey(defaultStyle)) })}
        >
          <ButtonStylePicker
            label={t('settings.buttonStyle')}
            value={personalStyle.personal ?? defaultStyle}
            onChange={personalStyle.choose}
            reset={{ label: t('settings.buttonStyleUseDefault'), disabled: personalStyle.personal === null, onClick: personalStyle.reset }}
          />
        </SettingsField>
      </SettingsSection>
    </SettingsFrame>
  )
}

/** Chat y notificaciones: sonido de mensajes. */
export function ChatNotificationsScreen() {
  const role = useAuthStore((s) => s.role)
  if (!isPersonalRole(role)) return null
  return <ChatNotificationsContent />
}

function ChatNotificationsContent() {
  const { t } = useI18n()
  const persist = usePersistence()
  const [sound, setSound] = useState(isChatSoundEnabled)
  const toggle = () => {
    const next = !sound
    setSound(next)
    setChatSoundEnabled(next)
    writeStorage(STORAGE_KEYS.sound, serializeSoundPref(next), persist)
  }
  return (
    <SettingsFrame title={t('settings.screens.chat')}>
      <SettingsSection title={t('settings.personal.sound.title')} description={t('settings.personal.sound.description')} icon={Bell}>
        <SettingsSwitch
          label={t('settings.personal.sound.label')}
          description={t('settings.personal.sound.hint')}
          checked={sound}
          onChange={toggle}
        />
      </SettingsSection>
    </SettingsFrame>
  )
}
