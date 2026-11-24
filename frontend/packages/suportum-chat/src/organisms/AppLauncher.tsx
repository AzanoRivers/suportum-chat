import { useRef, useState, useEffect } from 'react'
import { Power, Globe } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useI18n, type Locale } from '../i18n'
import { useWidgetStore } from '../store/widgetStore'
import { useNotificationStore } from '../store/notificationStore'
import { NotifyDot } from '../atoms/NotifyDot'
import { clearLauncherEntrance, peekLauncherEntrance } from '../lib/authAnimation'
import { SOFT_STEP_MS, entranceCleanupMs, entranceStepMs, glitchDir, iconDelayMs, ENTRANCE_START_MS } from '../lib/launcherEntrance'

export interface AppRenderProps {
  apiUrl: string
  apiKey: string
  onClose: () => void
  onNavigateTo?: (appId: string, initialState?: unknown) => void
  initialState?: unknown
  /** La app registra aqui un manejador para que "atras" del escritorio navegue dentro de ella; null lo quita. */
  setBackHandler?: (handler: (() => void) | null) => void
}

export interface AppDef {
  id: string
  icon: LucideIcon
  labelKey: string
  color: string
  render: (props: AppRenderProps) => React.ReactNode
}

interface AppLauncherProps {
  apps: AppDef[]
  username: string | null
  role: string | null
  onOpen: (appId: string) => void
  onDisconnect: () => void
}

// 'glitch': entrada VHS tras login o registro. 'soft': aparicion suave (re-expandir la ventana o sesion restaurada).
// null: sin animacion (estado en reposo, sin clases ni will-change).
type EntranceMode = 'glitch' | 'soft' | null

interface IconBtnProps {
  icon: LucideIcon
  label: string
  color: string
  index: number
  count: number
  entrance: EntranceMode
  onClick: () => void
  danger?: boolean
  /** Punto de aviso de hay algo nuevo sobre el icono. */
  badge?: boolean
  badgeLabel?: string
}

function IconBtn({ icon: Icon, label, color, index, count, entrance, onClick, danger, badge, badgeLabel }: IconBtnProps) {
  // El escalonado va por CSS: JS solo publica variables (retraso, direccion del salto y color de la app)
  const delay = entrance === 'glitch' ? iconDelayMs(index, count) : entrance === 'soft' ? index * SOFT_STEP_MS : 0
  const entranceClass = entrance === 'glitch' ? 'app-icon-btn--glitch' : entrance === 'soft' ? 'app-icon-appear' : ''
  return (
    <button
      type="button"
      onClick={onClick}
      className={['app-icon-btn', entranceClass, danger ? 'app-icon-btn--danger' : ''].filter(Boolean).join(' ')}
      style={{ '--app-color': color, '--icon-delay': `${delay}ms`, '--glitch-dir': glitchDir(index) } as React.CSSProperties}
    >
      <div className="app-icon-box">
        <Icon size={26} strokeWidth={1.6} className="app-icon-inner" />
        {badge && <NotifyDot className="app-icon-dot" label={badgeLabel} />}
      </div>

      <span className="app-icon-label">
        {label}
      </span>
    </button>
  )
}

const LOCALES: { id: Locale; label: string }[] = [
  { id: 'es', label: 'ES' },
  { id: 'en', label: 'EN' },
]

export function AppLauncher({ apps, username, role, onOpen, onDisconnect }: AppLauncherProps) {
  const { t, locale, setLocale } = useI18n()
  const { isExpanded } = useWidgetStore()
  const supportIconDot = useNotificationStore((s) => s.supportIconDot)
  const generalIconDot = useNotificationStore((s) => s.generalIconDot)
  const usersIconDot = useNotificationStore((s) => s.usersIconDot)
  const count = apps.length + 1
  // Glitch solo si hubo login o registro reciente (lectura pura, segura en StrictMode). Si no, aparicion suave.
  const [entrance, setEntrance] = useState<EntranceMode>(() => (peekLauncherEntrance() ? 'glitch' : 'soft'))
  const wasExpandedRef = useRef(isExpanded)

  // La senal se limpia al montar: volver al home desde otra vista o remontar no repite el glitch
  useEffect(() => { clearLauncherEntrance() }, [])

  // Al terminar la cascada se limpia el estado: se quitan las clases, will-change y animaciones residuales
  useEffect(() => {
    if (!entrance) return
    const id = setTimeout(() => setEntrance(null), entranceCleanupMs(entrance, count))
    return () => clearTimeout(id)
  }, [entrance, count])

  // Re-expandir o contraer la ventana re-lanza solo la entrada suave, nunca el glitch
  useEffect(() => {
    if (isExpanded === wasExpandedRef.current) return
    wasExpandedRef.current = isExpanded
    const id = setTimeout(() => setEntrance('soft'), 235)
    return () => clearTimeout(id)
  }, [isExpanded])

  const liteDelay = entrance === 'glitch' ? ENTRANCE_START_MS + (count - 1) * entranceStepMs(count) : 0

  const roleLabel = role === 'client' ? t('users.roles.client')
    : role === 'agent' ? t('users.roles.agent')
    : role === 'admin' ? t('users.roles.admin')
    : ''

  return (
    <div className="app-launcher widget-bg">
      {/* Decorativo: piso synthwave en perspectiva, solo CSS */}
      <div className="app-launcher-grid" aria-hidden="true" />

      {/* User strip */}
      {username && (
        <div
          className={['app-user-strip', entrance === 'glitch' ? 'app-glitch-lite' : ''].filter(Boolean).join(' ')}
          style={{ '--icon-delay': '0ms', '--glitch-dir': 1 } as React.CSSProperties}
        >
          <div className="app-user-avatar">
            {username.charAt(0).toUpperCase()}
          </div>
          <span className="app-user-name">
            {username}
          </span>
          {roleLabel && (
            <span className="app-user-role">
              {roleLabel}
            </span>
          )}
        </div>
      )}

      {/* Icon grid */}
      <div className="app-icon-grid">
        {apps.map((app, index) => (
          <IconBtn
            key={app.id}
            icon={app.icon}
            label={t(app.labelKey as Parameters<typeof t>[0])}
            color={app.color}
            index={index}
            count={count}
            entrance={entrance}
            onClick={() => onOpen(app.id)}
            badge={(app.id === 'support' && supportIconDot) || (app.id === 'chat' && generalIconDot) || (app.id === 'users' && usersIconDot)}
            badgeLabel={t('widget.newMessages')}
          />
        ))}

        {/* Power / Disconnect: always last */}
        <IconBtn
          icon={Power}
          label={t('auth.signOut')}
          color="#FF5A7A"
          index={apps.length}
          count={count}
            entrance={entrance}
          onClick={onDisconnect}
          danger
        />
      </div>

      {/* Language selector footer */}
      <div
        className={['app-footer', entrance === 'glitch' ? 'app-glitch-lite' : ''].filter(Boolean).join(' ')}
        style={{ '--icon-delay': `${liteDelay}ms`, '--glitch-dir': -1 } as React.CSSProperties}
      >
        <Globe size={13} className="app-footer-icon" />
        <span className="app-footer-label">{locale === 'es' ? 'Lenguaje' : 'Language'}</span>
        <div className="app-lang-pills">
          {LOCALES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setLocale(id)}
              className={['app-lang-btn', locale === id ? 'app-lang-btn--active' : ''].filter(Boolean).join(' ')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
