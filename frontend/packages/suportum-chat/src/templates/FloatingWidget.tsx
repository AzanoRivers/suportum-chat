import { useContext, useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react'
import { Maximize2, X } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useWidgetStore } from '../store/widgetStore'
import { useNotificationStore } from '../store/notificationStore'
import { useAutoRefreshOnMount } from '../hooks/useAutoRefreshOnMount'
import { useSessionVerifier } from '../hooks/useSessionVerifier'
import { useMessageAlert } from '../hooks/useMessageAlert'
import { useOrderIntakeAlert } from '../hooks/useOrderIntakeAlert'
import { useButtonLabel } from '../hooks/useButtonLabel'
import { useButtonPosition } from '../hooks/useButtonPosition'
import { useButtonStyle } from '../hooks/useButtonStyle'
import { useDirectSync } from '../hooks/useDirectSync'
import { useRoleNamesSync } from '../hooks/useRoleNamesSync'
import { useBanState } from '../hooks/useBanState'
import { useSocketAuth } from '../hooks/useSocketAuth'
import { useSessionWatch } from '../hooks/useSessionWatch'
import { useMaintenanceWatch } from '../hooks/useMaintenanceWatch'
import { useBanStore } from '../store/banStore'
import { useTicketViewStore } from '../store/ticketViewStore'
import { useDraftStore } from '../store/draftStore'
import { clearListOwner } from '../store/sessionReset'
import { BrandingKeyContext } from '../providers/BrandingKeyContext'
import { useSwipeDown } from '../hooks/useSwipeDown'
import { ChatButton } from './ChatButton'
import { WidgetShell } from './WidgetShell'
import { NotifyDot } from '../atoms/NotifyDot'
import { MinimizeContext } from '../atoms/MinimizeContext'
import { ShadowHost } from '../atoms/ShadowHost'
import { TopLayerContext } from '../atoms/TopLayerContext'
import { DefaultPositionContext } from '../atoms/DefaultPositionContext'
import { ChatButtonContext, type ChatButtonInfo } from '../atoms/ChatButtonContext'
import { useI18n, I18nProvider } from '../i18n'
import { ThemeProvider, useTheme } from '../providers/ThemeProvider'
import { PersistenceContext } from '../providers/PersistenceContext'
import { disconnectSocket } from '../lib/socket'
import { setBaseUrl } from '../lib/config'
import { setPersistence } from '../lib/safeStorage'
import { WIDGET_CSS } from '../lib/widgetCss'
import { cornerClasses, isLeftCorner, windowCornerClasses } from '../lib/buttonPosition'
import { useActiveKeyStore } from '../store/activeKeyStore'
import { resolveApiKey } from '../lib/socketKey'
import { hydrateChatSound, hydratePageSizes } from '../store/hydratePrefs'
import type { Locale } from '../i18n'
import type { ThemeInput } from '../lib/themes'

type Position = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'

interface SuportumChatProps {
  apiUrl: string
  apiKey: string
  position?: Position
  buttonLabel?: string
  /** Id de `THEME_IDS` (lib/themes.ts): `'crew-dragon'` (defecto), `'light-clean'` y los 8 de Cartum. `'dark-dragon'` es el id obsoleto de Crew Dragon: se sigue aceptando. */
  theme?: ThemeInput
  /**
   * 'en' o 'es' fuerzan ese idioma siempre. 'auto' (o no pasar la prop) detecta
   * el idioma del navegador del visitante, y si no tiene espanol entre sus
   * idiomas, cae a ingles. La seleccion manual del visitante (toggle EN/ES
   * dentro del widget) se recuerda entre sesiones salvo que se fuerce 'en'/'es' aca.
   */
  locale?: Locale | 'auto'
  userToken?: string
  /**
   * `true` (defecto): el widget recuerda tema, idioma y tamano de pagina en el localStorage de la pagina, solo con
   * claves propias `suportum:*`. `false`: no lee ni escribe nada en el storage de la pagina.
   */
  persist?: boolean
  onSetupComplete?: (apiKey: string) => void
  onProjectReset?: () => void
}

interface InnerProps {
  apiUrl: string
  apiKey: string
  /** Esquina que pide el sitio. La eleccion personal y la posicion del proyecto (Ajustes) mandan sobre ella. */
  position?: Position
  buttonLabel?: string
  userToken?: string
  onSetupComplete?: (apiKey: string) => void
  onProjectReset?: () => void
}

function SuportumChatInner({
  apiUrl,
  apiKey: propApiKey,
  position: propPosition,
  buttonLabel,
  userToken,
  onSetupComplete,
  onProjectReset,
}: InnerProps) {
  const { t } = useI18n()
  const { token, setSession } = useAuthStore()
  // Tras regenerar la clave desde Ajustes manda la nueva (el integrador sigue pasando la vieja por props): los sockets se reabren con ella.
  const apiKey = resolveApiKey(propApiKey, useActiveKeyStore((s) => s.override))
  const { isOpen, isExpanded, isMinimized, open, close, restore, minimize: storeMinimize } = useWidgetStore()
  useEffect(() => { setBaseUrl(apiUrl) }, [apiUrl])
  useEffect(() => { hydratePageSizes(); hydrateChatSound() }, [])
  useAutoRefreshOnMount(apiUrl, Boolean(apiKey))
  useSessionVerifier(apiUrl)
  useMessageAlert(apiKey)
  useOrderIntakeAlert(apiKey)
  useDirectSync(apiUrl, apiKey)
  useRoleNamesSync(apiKey)
  useBanState(apiKey)
  const checkSession = useSessionWatch()
  useSocketAuth(apiKey, checkSession)
  useMaintenanceWatch(apiUrl, apiKey)
  const hasNewMessages = useWidgetStore((s) => s.hasNewMessages)

  // Socket lifecycle: desconectar cuando se pierde el token o el apiKey,
  // y al desmontar el widget del DOM.
  useEffect(() => {
    if (!token || !apiKey) {
      disconnectSocket()
      useActiveKeyStore.getState().reset()
      useNotificationStore.getState().reset()
      useBanStore.getState().reset()
      useTicketViewStore.getState().reset()
      useDraftStore.getState().reset()
      clearListOwner()
    }
  }, [token, apiKey])
  useEffect(() => () => { disconnectSocket() }, [])

  useEffect(() => {
    if (userToken && !token) {
      setSession(userToken, null, '', '')
    }
    // Solo en mount: pre-cargar token externo si no hay sesión activa
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [enterAnim, setEnterAnim] = useState<'open' | 'restore'>('open')
  const [exitAnim, setExitAnim] = useState<'minimize' | 'close'>('minimize')
  const [isExiting, setIsExiting] = useState(false)
  const [isBarClosing, setIsBarClosing] = useState(false)
  const [barShrinking, setBarShrinking] = useState(false)
  const [barGrowing, setBarGrowing] = useState(false)
  const animTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const barAnimTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Al abrir (no mientras se escribe) el widget vuelve a quedar encima de lo que el sitio haya abierto despues en la capa superior.
  const reassertTopLayer = useContext(TopLayerContext)

  const handleOpen = () => {
    reassertTopLayer?.()
    setEnterAnim('open')
    open()
  }

  // El chat que se ve deja de contar como "visto" en cuanto empieza a ocultarse (no cuando React lo desmonta, tras
  // la animacion de salida): un mensaje llegado en ese lapso queda como sin leer y deja su punto.
  const releaseActiveRoom = () => useNotificationStore.getState().setActiveRoom(null)

  const handleMinimize = () => {
    releaseActiveRoom()
    const fromExpanded = isExpanded
    setExitAnim('minimize')
    setIsExiting(true)
    if (fromExpanded) setBarShrinking(true)
    animTimer.current = setTimeout(() => {
      storeMinimize()
      setIsExiting(false)
      if (fromExpanded) {
        barAnimTimer.current = setTimeout(() => setBarShrinking(false), 350)
      }
    }, 190)
  }

  const handleClose = () => {
    releaseActiveRoom()
    setExitAnim('close')
    setIsExiting(true)
    animTimer.current = setTimeout(() => {
      close()
      setIsExiting(false)
    }, 220)
  }

  const handleBarClose = (e: React.MouseEvent) => {
    e.stopPropagation()
    setIsBarClosing(true)
    animTimer.current = setTimeout(() => {
      close()
      setIsBarClosing(false)
    }, 200)
  }

  const handleRestore = () => {
    setEnterAnim('restore')
    if (isExpanded) {
      setBarGrowing(true)
      animTimer.current = setTimeout(() => {
        restore()
        setBarGrowing(false)
      }, 260)
    } else {
      restore()
    }
  }

  useEffect(() => () => {
    if (animTimer.current) clearTimeout(animTimer.current)
    if (barAnimTimer.current) clearTimeout(barAnimTimer.current)
  }, [])

  // Sin parpadeo: el texto visible (barra minimizada) aparece cuando la marca resolvio; el boton redondo solo lo usa como nombre accesible.
  const { label, ready: labelReady } = useButtonLabel(apiUrl, buttonLabel, t('widget.defaultButtonLabel'))
  // Sin saltos de esquina: el boton espera a que la marca diga la posicion del proyecto (salvo que el usuario ya tenga la suya).
  const { position, defaultPosition, ready: positionReady, deferred: positionDeferred } = useButtonPosition(apiUrl, propPosition)
  // Estilo del boton (f47): misma espera y misma precedencia que la esquina. Un fallo de red cae a `beacon` (el boton de siempre).
  const { style: buttonStyle, defaultStyle, ready: styleReady, deferred: styleDeferred } = useButtonStyle(apiUrl)
  // Lo que el selector de estilos necesita del boton real (vistas previas, insignia del por defecto y cola de la burbuja).
  const chatButtonInfo = useMemo<ChatButtonInfo>(() => ({ defaultStyle, label, position }), [defaultStyle, label, position])
  // La llegada con glitch es solo para la primera aparicion tras esperar la marca: reabrir, minimizar o restaurar no la repiten.
  const arrivalPlayed = useRef(false)
  // Sin salto de tema (f46): el boton tambien espera al tema (eleccion personal en cache, o la marca del proyecto) para no aparecer con
  // `crew-dragon` y cambiar despues. Mismo criterio y misma espera maxima que la esquina; sin `apiUrl` no espera.
  const { ready: themeReady } = useTheme()
  const [themeDeferred] = useState(!themeReady)
  const arrive = (positionDeferred || styleDeferred || themeDeferred) && !arrivalPlayed.current
  useEffect(() => { if (positionReady && styleReady && themeReady) arrivalPlayed.current = true }, [positionReady, styleReady, themeReady])
  const swipeHandlers = useSwipeDown(handleClose)

  if (!isOpen) {
    return positionReady && styleReady && themeReady ? <ChatButton onClick={handleOpen} position={position} label={label} arrive={arrive} buttonStyle={buttonStyle} /> : null
  }

  // Minimizado: barra compacta en desktop, botón flotante en mobile
  if (isMinimized) {
    return (
      <>
        {/* Desktop: barra minimizada. Click en toda la barra restaura el widget */}
        <div
          className={[
            'fixed z-(--suportum-z-root)',
            cornerClasses(position),
            isLeftCorner(position) ? 'bar-origin-left' : '',
            'hidden lg:flex',
            'glass-panel widget-minimized overflow-hidden',
            'lg:rounded-lg',
            'border border-(--color-border-default)',
            'shadow-[0_8px_32px_rgba(var(--rgb-base),0.7)]',
            isBarClosing  ? 'bar-close-exit'  : '',
            barShrinking  ? 'bar-shrink-enter' : '',
            barGrowing    ? 'bar-grow-exit'    : '',
          ].join(' ')}
          onClick={handleRestore}
        >
          <div className="mini-bar">
            {/* Contenedor del ícono: crece en ancho para empujar el texto a la derecha */}
            <div className="mini-bar__icon-wrap">
              <svg
                width="16" height="16" viewBox="0 0 16 16" fill="none"
                className="mini-bar__chat-icon"
                aria-hidden="true"
              >
                {/* Burbuja */}
                <path
                  d="M13 1H3C1.9 1 1 1.9 1 3v7c0 1.1.9 2 2 2h2v2.5l3-2.5h5c1.1 0 2-.9 2-2V3c0-1.1-.9-2-2-2z"
                  fill="currentColor" fillOpacity="0.85"
                />
                {/* Cara guino: aparece al pasar el cursor */}
                <g className="mini-bar__wink-face">
                  {/* Ojo izquierdo abierto */}
                  <circle cx="5" cy="5.5" r="0.75" fill="white" />
                  {/* Ojo derecho guinado */}
                  <path
                    d="M 8.5 5.5 Q 10 4.2 11.5 5.5"
                    stroke="white" strokeWidth="1" strokeLinecap="round" fill="none"
                  />
                  {/* Sonrisa */}
                  <path
                    d="M 5 8 Q 7 9.8 9 8"
                    stroke="white" strokeWidth="0.95" strokeLinecap="round" fill="none"
                  />
                </g>
              </svg>
            </div>

            <span className={['mini-bar__label', labelReady ? '' : 'mini-bar__label--pending'].filter(Boolean).join(' ')}>
              {label}
              {hasNewMessages && (
                <span className="mini-bar__alert">
                  ({t('widget.newMessages')} <NotifyDot className="mini-bar__alert-dot" />)
                </span>
              )}
            </span>

            {/* Botones agrupados a la derecha */}
            <div className="mini-bar__actions">
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); handleRestore() }}
                aria-label={t('accessibility.restore')}
                className="mini-btn"
              >
                <Maximize2 size={14} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={handleBarClose}
                aria-label={t('widget.close')}
                className="mini-btn mini-btn--close"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        </div>
        {/* Mobile: botón flotante para restaurar */}
        <div className="lg:hidden">
          <ChatButton onClick={handleRestore} position={position} label={label} buttonStyle={buttonStyle} />
        </div>
      </>
    )
  }

  const prefersReducedMotion =
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false

  let animClass = ''
  if (!prefersReducedMotion) {
    if (isExiting) {
      animClass = exitAnim === 'minimize' ? 'widget-minimize-exit' : 'widget-exit'
    } else {
      animClass = enterAnim === 'restore' ? 'widget-restore-enter' : 'widget-enter'
    }
  }

  return (
    <MinimizeContext.Provider value={handleMinimize}>
      <DefaultPositionContext.Provider value={defaultPosition}>
      <ChatButtonContext.Provider value={chatButtonInfo}>
      <div
        {...swipeHandlers}
        className={[
          'fixed inset-0 z-(--suportum-z-root) flex flex-col',
          'lg:inset-auto lg:w-[430px]',
          windowCornerClasses(position),
          'lg:rounded-lg',
          'border border-(--color-border-default)',
          'shadow-[0_24px_64px_rgba(var(--rgb-base),0.85)]',
          'overflow-hidden glass-panel widget-full-height widget-size-animate',
          isExpanded ? 'widget-expanded' : '',
          animClass,
        ].join(' ')}
      >
        <WidgetShell apiUrl={apiUrl} apiKey={apiKey} onClose={handleClose} onSetupComplete={onSetupComplete} onProjectReset={onProjectReset} />
      </div>
      </ChatButtonContext.Provider>
      </DefaultPositionContext.Provider>
    </MinimizeContext.Provider>
  )
}

export function SuportumChat({
  locale,
  theme,
  position,
  persist = true,
  ...rest
}: SuportumChatProps) {
  // `persist` viaja por contexto (por instancia: lo leen el tema y el idioma al montar, sin efectos en el render). La bandera global del
  // modulo, que usan los stores compartidos (tamano de pagina), se fija desde un efecto: con varios widgets gana el ultimo montado.
  useLayoutEffect(() => { setPersistence(persist) }, [persist])
  // 'auto' (o locale ausente) delega en I18nProvider, que resuelve en este orden:
  // seleccion manual persistida (localStorage, clave suportum:locale, solo con persist) -> idioma del navegador -> 'en'.
  // 'en'/'es' explicito fuerza ese idioma siempre, sin importar navegador ni localStorage.
  const forcedLocale = locale === 'auto' ? undefined : locale
  // Todo el widget vive en un shadow root con su CSS adentro (feature 19 fase 2): ni el CSS de la pagina lo alcanza ni el suyo
  // sale. Es un portal, asi los contextos de React del integrador que envuelven a SuportumChat se conservan.
  return (
    <ShadowHost css={WIDGET_CSS}>
      <div className="suportum-root">
        <PersistenceContext.Provider value={persist}>
          <I18nProvider initialLocale={forcedLocale}>
            {/* La marca publica se pide y se cachea por apiUrl y clave: cada widget ve la de su proyecto. */}
            <BrandingKeyContext.Provider value={rest.apiKey ?? ''}>
              <ThemeProvider initialTheme={theme} apiUrl={rest.apiUrl}>
                <SuportumChatInner position={position} {...rest} />
              </ThemeProvider>
            </BrandingKeyContext.Provider>
          </I18nProvider>
        </PersistenceContext.Provider>
      </div>
    </ShadowHost>
  )
}

export { SuportumChat as FloatingWidget }
