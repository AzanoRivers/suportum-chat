import { useCallback, useState, type CSSProperties, type ReactNode } from 'react'
import { Bell, Building2, Coins, KeyRound, Palette, Plug, TriangleAlert, UserCog, UserRound } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useI18n } from '../i18n'
import { SlideStack } from './SlideStack'
import { ProfilePanel } from './ProfilePanel'
import { PersonalAppearanceScreen, ChatNotificationsScreen } from './PersonalScreens'
import {
  ProjectAppearanceScreen,
  ProjectCurrencyScreen,
  ProjectDangerScreen,
  ProjectIdentityScreen,
  ProjectIntegrationsScreen,
  ProjectKeyScreen,
  ProjectRolesScreen,
} from './ProjectScreens'
import { useBackHandler } from '../hooks/useBackHandler'
import { useAppSubtitle } from '../hooks/useAppSubtitle'
import { useAuthStore } from '../store/authStore'
import { resolveScreen, screensForRole, type SettingsScreenId } from '../lib/settingsScreens'

interface SettingsHubProps {
  apiUrl: string
  /** Manejador de "atras" del escritorio: dentro de una pantalla vuelve a la cuadricula. */
  setBackHandler?: (handler: (() => void) | null) => void
  /** Subtitulo de la cabecera del escritorio: el nombre de la pantalla abierta, o null en la cuadricula. */
  setSubtitle?: (subtitle: string | null) => void
}

interface ScreenDef {
  icon: LucideIcon
  color: string
  render: (apiUrl: string) => ReactNode
}

const SCREENS: Record<SettingsScreenId, ScreenDef> = {
  key: { icon: KeyRound, color: '#4FC3FF', render: (apiUrl) => <ProjectKeyScreen apiUrl={apiUrl} /> },
  appearance: { icon: Palette, color: '#C084FC', render: (apiUrl) => <ProjectAppearanceScreen apiUrl={apiUrl} /> },
  identity: { icon: Building2, color: '#FFC857', render: (apiUrl) => <ProjectIdentityScreen apiUrl={apiUrl} /> },
  currency: { icon: Coins, color: '#34D399', render: (apiUrl) => <ProjectCurrencyScreen apiUrl={apiUrl} /> },
  roles: { icon: UserCog, color: '#FB923C', render: (apiUrl) => <ProjectRolesScreen apiUrl={apiUrl} /> },
  integrations: { icon: Plug, color: '#00F5B0', render: (apiUrl) => <ProjectIntegrationsScreen apiUrl={apiUrl} /> },
  account: { icon: UserRound, color: '#38BDF8', render: (apiUrl) => <ProfilePanel apiUrl={apiUrl} /> },
  danger: { icon: TriangleAlert, color: '#FF5A7A', render: (apiUrl) => <ProjectDangerScreen apiUrl={apiUrl} /> },
  personalAppearance: { icon: Palette, color: '#C084FC', render: () => <PersonalAppearanceScreen /> },
  chat: { icon: Bell, color: '#FF69B4', render: () => <ChatNotificationsScreen /> },
  profile: { icon: UserRound, color: '#38BDF8', render: (apiUrl) => <ProfilePanel apiUrl={apiUrl} /> },
}

// Ajustes como microapps al estilo del home: una cuadricula de iconos y, al tocar uno, su pantalla corta con Volver (el del
// escritorio). Que ve cada rol lo decide lib/settingsScreens: el admin solo lo del proyecto, client y agent solo lo personal.
// Una pantalla de otro rol nunca se abre (resolveScreen).
export function SettingsHub({ apiUrl, setBackHandler, setSubtitle }: SettingsHubProps) {
  const { t } = useI18n()
  const role = useAuthStore((s) => s.role)
  const [screen, setScreen] = useState<SettingsScreenId | null>(null)
  const current = resolveScreen(role, screen)
  const ids = screensForRole(role)

  const back = useCallback(() => setScreen(null), [])
  useBackHandler(setBackHandler, current ? back : null)
  // Mismo texto i18n que el icono de la pantalla: la cabecera dice "Ajustes / <Pantalla>".
  useAppSubtitle(setSubtitle, current ? t(`settings.screens.${current}`) : null)

  const grid = (
    <nav className="settings-hub" aria-label={t('settings.tab')}>
      <div className="settings-hub__grid">
        {ids.map((id) => {
          const def = SCREENS[id]
          const Icon = def.icon
          return (
            <button
              key={id}
              type="button"
              className="app-icon-btn"
              style={{ '--app-color': def.color } as CSSProperties}
              onClick={() => setScreen(id)}
            >
              <div className="app-icon-box">
                <Icon size={26} strokeWidth={1.6} className="app-icon-inner" aria-hidden="true" />
              </div>
              <span className="app-icon-label">{t(`settings.screens.${id}`)}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )

  return (
    <SlideStack
      detailKey={current ?? undefined}
      list={grid}
      detail={current ? <div className="settings-hub__screen">{SCREENS[current].render(apiUrl)}</div> : null}
    />
  )
}
