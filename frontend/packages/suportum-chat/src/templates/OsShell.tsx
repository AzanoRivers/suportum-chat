import { useState, useRef, useCallback, useEffect } from 'react'
import { Home, ChevronLeft, X } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useI18n } from '../i18n'
import { WindowControls } from '../atoms/WindowControls'
import { AppLauncher } from '../organisms/AppLauncher'
import { SignOutDialog } from '../molecules/SignOutDialog'
import { activeElementOf } from '../lib/domScope'
import { disconnectSocket } from '../lib/socket'
import { requestAuthAnimation } from '../lib/authAnimation'
import { resolveBackAction } from '../lib/backNav'
import { resolveHomeTitle } from '../lib/homeTitle'
import { buildWindowTitle } from '../lib/windowTitle'
import { useProjectBrandingPublic } from '../hooks/useProjectBrandingPublic'
import type { AppDef } from '../organisms/AppLauncher'

export type { AppDef }

interface OsShellProps {
  apps: AppDef[]
  apiUrl: string
  apiKey: string
  onClose: () => void
}

const SLIDE_MS = 270

export function OsShell({ apps, apiUrl, apiKey, onClose }: OsShellProps) {
  const { t, locale } = useI18n()
  const { username, role, clearSession } = useAuthStore()
  const { projectName, homeTitle } = useProjectBrandingPublic(apiUrl)

  const [activeApp, setActiveApp]         = useState<AppDef | null>(null)
  const [renderedApp, setRenderedApp]     = useState<AppDef | null>(null)
  const [renderedInitialState, setRenderedInitialState] = useState<unknown>(null)

  const shellRef         = useRef<HTMLDivElement>(null)
  // Confirmacion de "Cerrar sesion" abierta (con el elemento al que vuelve el foco si se cancela).
  const [signOutAsk, setSignOutAsk] = useState<{ opener: HTMLElement | null } | null>(null)
  const closeTimerRef    = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Manejador de "atras" de la app abierta (navegacion interna); null = volver al launcher
  const backHandlerRef   = useRef<(() => void) | null>(null)
  const setBackHandler   = useCallback((handler: (() => void) | null) => { backHandlerRef.current = handler }, [])
  // Subtitulo de la app abierta (f45, "Ajustes / Roles"): lo publica la app; null = solo el titulo principal
  const [subtitle, setSubtitleState] = useState<string | null>(null)
  const setSubtitle = useCallback((text: string | null) => setSubtitleState(text), [])

  useEffect(() => () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
  }, [])

  // Volver al launcher (solo estado del widget: no toca el historial del navegador de la pagina host)
  const goHome = useCallback(() => {
    backHandlerRef.current = null
    setSubtitleState(null)
    setActiveApp(null)
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      setRenderedApp(null)
      setRenderedInitialState(null)
    }, SLIDE_MS + 30)
  }, [])

  // Abrir app
  const openApp = useCallback((appId: string, initialState?: unknown) => {
    const app = apps.find(a => a.id === appId)
    if (!app) return
    setSubtitleState(null)
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)

    setRenderedInitialState(initialState ?? null)
    setRenderedApp(app)
    // Un frame de delay para que el panel comience en translateX(100%) antes de la transición
    requestAnimationFrame(() => setActiveApp(app))
  }, [apps])

  // Atras del header: primero la navegacion interna de la app, luego el launcher
  const handleBack = useCallback(() => {
    const action = resolveBackAction(activeApp !== null, backHandlerRef.current !== null)
    if (action === 'inner') backHandlerRef.current?.()
    else if (action === 'launcher') goHome()
  }, [activeApp, goHome])

  // Cerrar sesión: el boton del launcher solo abre la confirmacion; la sesion se cierra al confirmar.
  const askSignOut = useCallback(() => {
    const active = activeElementOf(shellRef.current)
    setSignOutAsk({ opener: active instanceof HTMLElement ? active : null })
  }, [])
  const closeSignOutAsk = useCallback(() => setSignOutAsk(null), [])
  const shellFocus = useCallback((): HTMLElement | null => shellRef.current, [])

  const handleDisconnect = useCallback(() => {
    fetch(`${apiUrl}/api/v1/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    }).catch(() => {})

    requestAuthAnimation()
    disconnectSocket()
    setSubtitleState(null)
    goHome()
    clearSession()
  }, [apiUrl, goHome, clearSession])

  // Solo el inicio es personalizable (f44): dentro de una app el titulo es el de la app. Mientras la marca carga, o sin titulo para el
  // idioma activo, queda el texto por defecto de siempre.
  const mainTitle = activeApp
    ? t(activeApp.labelKey as Parameters<typeof t>[0])
    : resolveHomeTitle(homeTitle, locale, t('widget.support'))
  const title = buildWindowTitle(mainTitle, activeApp ? subtitle : null, projectName)

  return (
    <div ref={shellRef} className="os-shell">

      {/* OS Header */}
      <header className="os-header">

        {/* Home / Back */}
        <button
          type="button"
          onClick={activeApp ? handleBack : undefined}
          aria-label={activeApp ? t('common.back') : 'Home'}
          className={['os-header-btn os-header-btn--lg', activeApp ? 'os-header-btn--back' : 'os-header-btn--home'].join(' ')}
        >
          {activeApp
            ? <ChevronLeft size={20} strokeWidth={2} />
            : <Home        size={18} strokeWidth={1.6} />
          }
        </button>

        {/* Title */}
        <span className="os-title">
          <span className="os-title__main">{title.main}</span>
          {title.sub && (
            <>{' '}<span className="os-title__sep">/</span>{' '}<span className="os-title__sub">{title.sub}</span></>
          )}
          {title.project && (
            <>{' - '}<span className="os-title__project">{title.project}</span></>
          )}
        </span>

        {/* Window controls + Close */}
        <WindowControls />
        <button
          type="button"
          onClick={onClose}
          aria-label={t('widget.close')}
          className="os-header-btn os-header-btn--md os-header-btn--close"
        >
          <X size={15} strokeWidth={1.5} />
        </button>
      </header>

      {/* Content: launcher + app panels */}
      <div className="os-content">

        {/* Launcher panel */}
        <div className={['os-panel os-launcher', activeApp ? 'is-hidden' : ''].join(' ')}>
          <AppLauncher
            apps={apps}
            username={username}
            role={role}
            onOpen={openApp}
            onDisconnect={askSignOut}
          />
        </div>

        {/* App panel */}
        <div className={['os-panel os-app', activeApp ? 'is-active' : ''].join(' ')}>
          {renderedApp && renderedApp.render({
            apiUrl,
            apiKey,
            onClose,
            onNavigateTo: openApp,
            initialState: renderedInitialState,
            setBackHandler,
            setSubtitle,
          })}
        </div>
      </div>

      {signOutAsk && (
        <SignOutDialog
          onSignOut={handleDisconnect}
          onClosed={closeSignOutAsk}
          returnFocusTo={signOutAsk.opener}
          fallbackFocus={shellFocus}
        />
      )}
    </div>
  )
}
