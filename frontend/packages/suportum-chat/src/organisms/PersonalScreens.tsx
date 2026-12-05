import { useMemo, useState } from 'react'
import { Bell, Palette } from 'lucide-react'
import { useI18n, type Locale } from '../i18n'
import { useTheme } from '../providers/ThemeProvider'
import { usePersistence } from '../providers/PersistenceContext'
import { SettingsFrame } from '../molecules/SettingsFrame'
import { SettingsSection } from '../molecules/SettingsSection'
import { SettingsField } from '../molecules/SettingsField'
import { SettingsSwitch } from '../molecules/SettingsSwitch'
import { ChoiceGroup, type ChoiceOption } from '../molecules/ChoiceGroup'
import { isChatSoundEnabled, setChatSoundEnabled } from '../lib/chatAlert'
import { serializeSoundPref } from '../lib/soundPref'
import { STORAGE_KEYS, writeStorage } from '../lib/safeStorage'
import { useAuthStore } from '../store/authStore'
import type { ThemeId } from '../lib/projectResponse'

const THEMES: ThemeId[] = ['dark-dragon', 'light-clean']
const LANGUAGES: Locale[] = ['en', 'es']

function isPersonalRole(role: string | null): boolean {
  return role === 'client' || role === 'agent'
}

// Preferencias personales de este dispositivo (client y agent). Se aplican al instante, sin boton Guardar, y se guardan solo en
// el almacenamiento propio del widget (suportum:*, apagable con persist={false}). Nada viaja al servidor. El admin no las ve.

/** Tema e idioma de este dispositivo. */
export function PersonalAppearanceScreen() {
  const role = useAuthStore((s) => s.role)
  if (!isPersonalRole(role)) return null
  return <PersonalAppearanceContent />
}

function PersonalAppearanceContent() {
  const { t, locale, setLocale } = useI18n()
  const { theme, setTheme } = useTheme()
  const themeOptions = useMemo<ChoiceOption<ThemeId>[]>(
    () => THEMES.map((id) => ({ value: id, label: t(`settings.themes.${id}`) })),
    [t],
  )
  const languageOptions = useMemo<ChoiceOption<Locale>[]>(
    () => LANGUAGES.map((lang) => ({ value: lang, label: t(`settings.languages.${lang}`) })),
    [t],
  )
  return (
    <SettingsFrame title={t('settings.screens.personalAppearance')}>
      <SettingsSection title={t('settings.personal.appearance.title')} description={t('settings.personal.appearance.description')} icon={Palette}>
        <SettingsField label={t('settings.theme')}>
          <ChoiceGroup label={t('settings.theme')} name="personal-theme" options={themeOptions} value={theme as ThemeId} onChange={setTheme} />
        </SettingsField>
        <SettingsField label={t('settings.language')}>
          <ChoiceGroup label={t('settings.language')} name="personal-language" options={languageOptions} value={locale} onChange={setLocale} />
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
