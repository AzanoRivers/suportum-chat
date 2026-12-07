import { useRef, useState, useEffect } from 'react'
import { Power, Globe } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useI18n, type Locale } from '../i18n'
import { selectNewOrderCount, useNotificationStore } from '../store/notificationStore'
import { selectInboxDot, useInboxStore } from '../store/inboxStore'
import { NotifyDot } from '../atoms/NotifyDot'
import { TooltipBubble } from '../molecules/TooltipBubble'
import { RoleBadge } from '../molecules/RoleBadge'
import { SparkLayer } from '../molecules/SparkLayer'
import { useSparkBurst } from '../hooks/useSparkBurst'
import { useHoverTooltip } from '../hooks/useHoverTooltip'
import { isStaffOnlyApp } from '../lib/launcherApps'
import { isRoleId } from '../lib/roleNames'
import { formatBadgeCount } from '../lib/orderIntake'
import { tipKeysForRole, type TooltipContent } from '../lib/tooltip'
import { clearLauncherEntrance, peekLauncherEntrance } from '../lib/authAnimation'
import { LANG_SPARKS_COUNT, langSparksCleanupMs, shouldFireLangSparks } from '../lib/langSparks'
import { SOFT_STEP_MS, entranceCleanupMs, entranceStepMs, glitchDir, iconDelayMs, ENTRANCE_START_MS } from '../lib/launcherEntrance'

export interface AppRenderProps {
  apiUrl: string
  apiKey: string
  onClose: () => void
  onNavigateTo?: (appId: string, initialState?: unknown) => void
  initialState?: unknown
  /** La app registra aqui un manejador para que "atras" del escritorio navegue dentro de ella; null lo quita. */
  setBackHandler?: (handler: (() => void) | null) => void
  /** La app publica aqui un subtitulo para la cabecera del escritorio ("Ajustes / Roles"); null lo quita. */
  setSubtitle?: (subtitle: string | null) => void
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
  /** Contador de novedades sobre el icono (ordenes nuevas). 0 = sin insignia; tiene prioridad sobre el punto. */
  badgeCount?: number
  /** Handlers y aria-describedby del tooltip de hover (hooks/useHoverTooltip). */
  tip: ReturnType<ReturnType<typeof useHoverTooltip>['bind']>
}

function IconBtn({ icon: Icon, label, color, index, count, entrance, onClick, danger, badge, badgeLabel, badgeCount = 0, tip }: IconBtnProps) {
  // El escalonado va por CSS: JS solo publica variables (retraso, direccion del salto y color de la app)
  const delay = entrance === 'glitch' ? iconDelayMs(index, count) : entrance === 'soft' ? index * SOFT_STEP_MS : 0
  const entranceClass = entrance === 'glitch' ? 'app-icon-btn--glitch' : entrance === 'soft' ? 'app-icon-appear' : ''
  return (
    <button
      type="button"
      onClick={onClick}
      {...tip}
      className={['app-icon-btn', entranceClass, danger ? 'app-icon-btn--danger' : ''].filter(Boolean).join(' ')}
      style={{ '--app-color': color, '--icon-delay': `${delay}ms`, '--glitch-dir': glitchDir(index) } as React.CSSProperties}
    >
      <div className="app-icon-box">
        <Icon size={26} strokeWidth={1.6} className="app-icon-inner" />
        {badgeCount > 0
          ? <span className="app-icon-count" role="img" aria-label={`${badgeLabel ?? ''} ${badgeCount}`.trim()}>{formatBadgeCount(badgeCount)}</span>
          : badge && <NotifyDot className="app-icon-dot" label={badgeLabel} />}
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
  const supportIconDot = useNotificationStore((s) => s.supportIconDot)
  const generalIconDot = useNotificationStore((s) => s.generalIconDot)
  // Punto del Buzon: derivado de los no leidos que guarda el servidor (se apaga cuando todos estan en 0).
  const inboxIconDot = useInboxStore(selectInboxDot)
  // Ordenes nuevas sin ver (solo el staff las acumula): insignia con numero sobre el icono de Ordenes.
  const newOrderCount = useNotificationStore(selectNewOrderCount)
  const count = apps.length + 1
  // Glitch solo si hubo login o registro reciente (lectura pura, segura en StrictMode). Si no, aparicion suave.
  const [entrance, setEntrance] = useState<EntranceMode>(() => (peekLauncherEntrance() ? 'glitch' : 'soft'))
  const rootRef = useRef<HTMLDivElement>(null)
  // Chispas y racha de clics sobre el fondo (todo lo que no sea un control). onStreak: gancho del easter egg futuro, hoy sin usar.
  const sparkCanvasRef = useRef<HTMLCanvasElement>(null)
  const sparkPointer = useSparkBurst({ containerRef: rootRef, canvasRef: sparkCanvasRef })
  // Sin tooltip mientras los iconos animan su entrada
  const tooltip = useHoverTooltip({ containerRef: rootRef, disabled: entrance !== null })
  // Una app sin clave launcher.tips.<id> no muestra tooltip (t devuelve la propia clave si falta)
  const tipFor = (id: string, title: string, color: string): TooltipContent | null => {
    for (const key of tipKeysForRole(id, role)) {
      const text = t(key as Parameters<typeof t>[0])
      if (text && text !== key) return { title, text, color, suffix: isStaffOnlyApp(id) ? t('launcher.supportOnly') : undefined }
    }
    return null
  }

  // La senal se limpia al montar: volver al home desde otra vista o remontar no repite el glitch
  useEffect(() => { clearLauncherEntrance() }, [])

  // Al terminar la cascada se limpia el estado: se quitan las clases, will-change y animaciones residuales
  useEffect(() => {
    if (!entrance) return
    const id = setTimeout(() => setEntrance(null), entranceCleanupMs(entrance, count))
    return () => clearTimeout(id)
  }, [entrance, count])

  // Chispas al cambiar idioma: 0 = apagado. Cada disparo incrementa el contador y su paridad alterna el nombre de la
  // animacion (a/b), asi se reinicia sin remontar los botones. Un unico temporizador, limpiado al re-disparar y al desmontar.
  const [sparkTick, setSparkTick] = useState(0)
  const sparkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (sparkTimerRef.current) clearTimeout(sparkTimerRef.current) }, [])
  const pickLocale = (id: Locale) => {
    if (!shouldFireLangSparks(locale, id)) return
    setLocale(id)
    if (sparkTimerRef.current) clearTimeout(sparkTimerRef.current)
    setSparkTick((n) => n + 1)
    sparkTimerRef.current = setTimeout(() => { sparkTimerRef.current = null; setSparkTick(0) }, langSparksCleanupMs())
  }
  const sparkClass = sparkTick > 0 ? ['app-lang--sparks', sparkTick % 2 === 0 ? 'app-lang--b' : 'app-lang--a'] : []

  const liteDelay = entrance === 'glitch' ? ENTRANCE_START_MS + (count - 1) * entranceStepMs(count) : 0

  return (
    <div ref={rootRef} className="app-launcher widget-bg" {...sparkPointer}>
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
          {isRoleId(role) && <RoleBadge role={role} className="app-user-role" />}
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
            badge={(app.id === 'support' && supportIconDot) || (app.id === 'chat' && generalIconDot) || (app.id === 'inbox' && inboxIconDot)}
            badgeLabel={t(app.id === 'orders' ? 'orders.newBadge' : 'widget.newMessages')}
            badgeCount={app.id === 'orders' ? newOrderCount : 0}
            tip={tooltip.bind(app.id, tipFor(app.id, t(app.labelKey as Parameters<typeof t>[0]), app.color))}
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
          tip={tooltip.bind('signOut', tipFor('signOut', t('auth.signOut'), '#FF5A7A'))}
        />
      </div>

      {/* Language selector footer */}
      <div
        className={['app-footer', entrance === 'glitch' ? 'app-glitch-lite' : '', ...sparkClass].filter(Boolean).join(' ')}
        style={{ '--icon-delay': `${liteDelay}ms`, '--glitch-dir': -1 } as React.CSSProperties}
      >
        <Globe size={13} className="app-footer-icon" />
        <span className="app-footer-label">{locale === 'es' ? 'Lenguaje' : 'Language'}</span>
        <div className="app-lang-pills">
          {LOCALES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => pickLocale(id)}
              className={['app-lang-btn', locale === id ? 'app-lang-btn--active' : ''].filter(Boolean).join(' ')}
            >
              {label}
              <span className="app-lang-sparks" aria-hidden="true">
                {Array.from({ length: LANG_SPARKS_COUNT }, (_, i) => <span key={i} className="app-lang-spark" />)}
              </span>
            </button>
          ))}
        </div>
      </div>

      <SparkLayer canvasRef={sparkCanvasRef} />

      {tooltip.tip && <TooltipBubble tip={tooltip.tip} />}
    </div>
  )
}
