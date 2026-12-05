import { useState, useEffect, useRef } from 'react'
import { useAuthStore } from '../store/authStore'
import { useSessionNoticeStore } from '../store/sessionNoticeStore'
import { useModalLockStore, selectModalOpen } from '../store/modalLockStore'
import { isNoticeBlocking } from '../lib/sessionExpiry'
import { consumeAuthAnimation } from '../lib/authAnimation'
import { useActiveKeyStore } from '../store/activeKeyStore'
import { noticeMaintenance, useMaintenanceStore } from '../store/maintenanceStore'
import { showMaintenanceDialog, showMaintenanceStrip } from '../lib/maintenance'
import { resolveApiKey } from '../lib/socketKey'
import { verifyProject, type VerifyStatus } from '../lib/api'
import { retryOnNetworkError } from '../lib/retry'
import { LoginView } from '../organisms/LoginView'
import { RegisterView } from '../organisms/RegisterView'
import { SetupWizard } from '../organisms/SetupWizard'
import { LoadingScreen } from '../organisms/LoadingScreen'
import { SessionExpiredOverlay } from '../organisms/SessionExpiredOverlay'
import { ErrorPlaceholder } from '../molecules/ErrorPlaceholder'
import { ProjectNotFoundPlaceholder } from '../molecules/ProjectNotFoundPlaceholder'
import { DomainBlockedPlaceholder } from '../molecules/DomainBlockedPlaceholder'
import { MaintenanceStrip } from '../molecules/MaintenanceStrip'
import { MaintenanceDialog } from '../organisms/MaintenanceDialog'
import { ClientView } from './ClientView'
import { AgentView } from './AgentView'
import { AdminView } from './AdminView'

interface WidgetShellProps {
  apiUrl: string
  apiKey: string
  onClose: () => void
  onSetupComplete?: (apiKey: string) => void
  onProjectReset?: () => void
}

function WidgetFooter() {
  return (
    <div className="widget-footer widget-footer-bar">
      <span className="rainbow-brand widget-footer-brand">SuportumChat</span>
      <span className="widget-footer-by">by</span>
      <a
        href="https://azanolabs.com"
        target="_blank"
        rel="noopener noreferrer"
        className="widget-footer-link"
      >
        AzanoLabs
      </a>
    </div>
  )
}

// 'not_found' y 'blocked' vienen de la respuesta de negocio de /projects/verify
// (b09). 'error' es distinto: fallo de red/backend caido al llamar verify, no
// debe confundirse con ninguno de los dos anteriores (ver f09 seccion 6).
type ShellStatus = 'checking' | 'setup' | 'ready' | 'not_found' | 'blocked' | 'error'

export function WidgetShell({ apiUrl, apiKey: initialApiKey, onClose, onSetupComplete, onProjectReset }: WidgetShellProps) {
  const { token, isVerified, role } = useAuthStore()
  // Con el aviso de sesion vencida abierto, el contenido de debajo queda inerte (sin foco, clics ni lectores de pantalla)
  const noticeBlocking = useSessionNoticeStore((s) => isNoticeBlocking(s.phase))
  // Un dialogo modal abierto (p. ej. borrar un chat) tambien deja inerte el contenido de debajo
  const modalOpen = useModalLockStore(selectModalOpen)
  const maintenanceEnabled = useMaintenanceStore((s) => s.enabled)
  const maintenanceOpen = useMaintenanceStore((s) => s.open)
  const maintenanceDialog = showMaintenanceDialog({ open: maintenanceOpen, role })
  const shellBlocked = noticeBlocking || modalOpen || maintenanceDialog
  const [currentApiKey, setCurrentApiKey] = useState(initialApiKey)
  // Clave vigente tras regenerarla desde Ajustes: las vistas (y sus sockets) usan esta.
  const activeApiKey = resolveApiKey(currentApiKey, useActiveKeyStore((s) => s.override))
  const [shellStatus, setShellStatus] = useState<ShellStatus>('checking')
  const [showSetup, setShowSetup] = useState(false)
  const [showRegister, setShowRegister] = useState(false)

  // true solo cuando el cambio de token fue iniciado explícitamente por el usuario
  const [transitionEnabled, setTransitionEnabled] = useState(false)
  const isMountedRef = useRef(false)

  // Estado del shell segun la respuesta de /projects/verify.
  const applyVerifyStatus = (status: VerifyStatus, maintenance?: boolean) => {
    // /projects/verify avisa si hay mantenimiento: la ventana se abre sobre el login (no cierra ninguna sesion; si era un token de
    // client o agent, el primer 503 lo expulsa, ver enterMaintenance).
    if (maintenance === true) noticeMaintenance()
    // Importante: 'not_found' NUNCA dispara onProjectReset() ni 'setup'.
    // La key esta mal, pero corregirla es manual del lado del integrador
    // (ver f09 seccion 2): no se auto-limpia nada guardado.
    if (status === 'ready') {
      setShellStatus('ready')
    } else if (status === 'not_found') {
      setShellStatus('not_found')
    } else if (status === 'domain_mismatch') {
      setShellStatus('blocked')
    } else {
      setShellStatus('error')
    }
  }

  useEffect(() => {
    let cancelled = false

    async function check() {
      if (!initialApiKey) {
        // Sin apiKey de entrada: no hay nada que verificarle al backend, es
        // directamente el flujo de setup (sin cambios respecto al comportamiento previo).
        onProjectReset?.()
        setShellStatus('setup')
        return
      }

      const result = await verifyProject(apiUrl, initialApiKey)
      if (cancelled) return

      applyVerifyStatus(result.status, result.maintenance)
    }

    void check()
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Boton de la pantalla de error: hasta 3 intentos en 3 s, sin salir de esa pantalla (el boton lleva su loader).
  const retryVerify = async () => {
    const result = await retryOnNetworkError(
      () => verifyProject(apiUrl, initialApiKey),
      (r) => r.status === 'connection_error' && !r.rateLimited,
    )
    applyVerifyStatus(result.status, result.maintenance)
  }

  // Habilita la transición solo cuando el cambio de token fue user-initiated
  useEffect(() => {
    if (!isMountedRef.current) {
      isMountedRef.current = true
      return
    }
    if (consumeAuthAnimation()) {
      setTransitionEnabled(true)
    }
  }, [token])

  const handleApiKeyReceived = (newApiKey: string) => {
    setCurrentApiKey(newApiKey)
    onSetupComplete?.(newApiKey)
  }

  const handleSetupComplete = (newApiKey: string) => {
    setCurrentApiKey(newApiKey)
    setShowSetup(false)
    setShellStatus('ready')
  }

  // Estados que ocupan toda la pantalla sin transición
  if (shellStatus === 'checking') {
    return (
      <div className="widget-shell__full">
        <div className="widget-shell__full-body">
          <LoadingScreen apiUrl={apiUrl} />
        </div>
        <WidgetFooter />
      </div>
    )
  }

  if (shellStatus === 'setup' || showSetup) {
    return (
      <div className="widget-shell__full">
        <div className="widget-shell__full-body">
          <SetupWizard
            apiUrl={apiUrl}
            onApiKeyReceived={handleApiKeyReceived}
            onComplete={handleSetupComplete}
            onClose={onClose}
          />
        </div>
        <WidgetFooter />
      </div>
    )
  }

  if (shellStatus === 'not_found') {
    return (
      <div className="widget-shell__full">
        <div className="widget-shell__full-body">
          <ProjectNotFoundPlaceholder />
        </div>
        <WidgetFooter />
      </div>
    )
  }

  if (shellStatus === 'blocked') {
    return (
      <div className="widget-shell__full">
        <div className="widget-shell__full-body">
          <DomainBlockedPlaceholder />
        </div>
        <WidgetFooter />
      </div>
    )
  }

  if (shellStatus === 'error') {
    return (
      <div className="widget-shell__full">
        <div className="widget-shell__full-body">
          <ErrorPlaceholder code="NETWORK_ERROR" onRetry={retryVerify} />
        </div>
        <WidgetFooter />
      </div>
    )
  }

  const maintenanceStrip = showMaintenanceStrip({ enabled: maintenanceEnabled, role })

  // Estado ready: dos paneles que se deslizan entre sí
  const isInApp = !!token

  let appContent: React.ReactNode
  if (!isVerified) {
    appContent = <LoadingScreen apiUrl={apiUrl} />
  } else if (role === 'client') {
    appContent = <ClientView apiUrl={apiUrl} apiKey={activeApiKey} onClose={onClose} />
  } else if (role === 'agent') {
    appContent = <AgentView apiUrl={apiUrl} apiKey={activeApiKey} onClose={onClose} />
  } else if (role === 'admin') {
    appContent = <AdminView apiUrl={apiUrl} apiKey={activeApiKey} onClose={onClose} />
  } else {
    appContent = <LoadingScreen apiUrl={apiUrl} />
  }

  return (
    <div className="widget-shell">
      {maintenanceStrip && <MaintenanceStrip />}
      <div className="widget-shell__body">

        {/* Panel auth: login <> registro (siempre montado) */}
        <div
          className={['widget-slide-panel widget-auth-panel', isInApp ? 'is-app' : '', transitionEnabled ? 'animated' : ''].filter(Boolean).join(' ')}
          inert={shellBlocked}
          aria-hidden={shellBlocked ? true : undefined}
        >
          {/* Sub-paneles login y registro se deslizan entre sí */}
          <div className="widget-auth-subpanels">
            <div className={['widget-sub-panel widget-login-panel', showRegister ? 'is-hidden' : ''].join(' ')}>
              <LoginView
                apiUrl={apiUrl}
                apiKey={currentApiKey}
                onRegister={() => setShowRegister(true)}
                onClose={onClose}
              />
            </div>
            <div className={['widget-sub-panel widget-register-panel', showRegister ? 'is-visible' : ''].join(' ')}>
              <RegisterView
                apiUrl={apiUrl}
                apiKey={currentApiKey}
                onBack={() => setShowRegister(false)}
                active={showRegister && !isInApp}
                onClose={onClose}
              />
            </div>
          </div>
        </div>

        {/* Panel app: home / views autenticadas (siempre montado) */}
        <div
          className={['widget-slide-panel widget-app-panel', isInApp ? 'is-app' : '', transitionEnabled ? 'animated' : ''].filter(Boolean).join(' ')}
          inert={shellBlocked}
          aria-hidden={shellBlocked ? true : undefined}
        >
          {appContent}
        </div>

        {/* Aviso de sesion vencida: cubre ambos paneles mientras el widget es visible */}
        <SessionExpiredOverlay />

        {/* Mantenimiento: ventana modal encima del login (o de la app tras una expulsion), con Ok */}
        <MaintenanceDialog />

      </div>
      <WidgetFooter />
    </div>
  )
}
