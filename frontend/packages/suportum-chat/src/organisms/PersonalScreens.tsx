import { useContext, useMemo, useState } from 'react'
import { Bell, Palette } from 'lucide-react'
import { useI18n, type Locale } from '../i18n'
import { useTheme } from '../providers/ThemeProvider'
import { usePersistence } from '../providers/PersistenceContext'
import { SettingsFrame } from '../molecules/SettingsFrame'
import { SettingsSection } from '../molecules/SettingsSection'
import { SettingsField } from '../molecules/SettingsField'
import { SettingsSwitch } from '../molecules/SettingsSwitch'
import { ChoiceGroup, type ChoiceOption } from '../molecules/ChoiceGroup'
import { PositionPicker } from '../molecules/PositionPicker'
import { ThemePicker } from './ThemePicker'
import { DefaultPositionContext } from '../atoms/DefaultPositionContext'
import { usePersonalPosition } from '../hooks/usePersonalPosition'
import { POSITION_GRID } from '../lib/appearanceUi'
import { fillTemplate } from '../lib/template'
import { isChatSoundEnabled, setChatSoundEnabled } from '../lib/chatAlert'
import { serializeSoundPref } from '../lib/soundPref'
import { STORAGE_KEYS, writeStorage } from '../lib/safeStorage'
import { useAuthStore } from '../store/authStore'
import type { Position } from '../lib/projectResponse'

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
  return (
    <SettingsFrame title={t('settings.screens.personalAppearance')}>
      <SettingsSection title={t('settings.personal.appearance.title')} description={t('settings.personal.appearance.description')} icon={Palette}>
        <SettingsField label={t('settings.theme')} hint={t('settings.appearance.hints.themePersonal')}>
          <ThemePicker label={t('settings.theme')} value={theme} onChange={setTheme} />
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
