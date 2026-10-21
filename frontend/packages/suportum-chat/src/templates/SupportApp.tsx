import { useCallback, useEffect, useRef, useState } from 'react'
import { useSupport } from '../hooks/useSupport'
import { useNotificationStore } from '../store/notificationStore'
import { ConnectionGate } from '../organisms/ConnectionGate'
import { SupportHome } from '../organisms/SupportHome'
import { SupportChat, type SupportChatTarget } from '../organisms/SupportChat'
import type { AppRenderProps } from '../organisms/AppLauncher'
import type { Ticket } from '../store/ticketStore'

const SLIDE_MS = 270

// App "Soporte" (mismo comportamiento para client, agent y admin): historial de los chats
// que el usuario creo, solicitud de uno nuevo con asunto y vista de chat que se desliza
// encima de la lista. El boton atras del escritorio vuelve a la lista (setBackHandler),
// no al launcher.
export function SupportApp({ apiUrl, apiKey, onClose, initialState, setBackHandler }: AppRenderProps) {
  const support = useSupport(apiKey)

  // Abrir Soporte quita el punto del icono del escritorio.
  useEffect(() => {
    const { setSupportOpen } = useNotificationStore.getState()
    setSupportOpen(true)
    return () => setSupportOpen(false)
  }, [])

  // Un chat directo (desde Usuarios) llega como initialState.directRoom.
  const directRoom = (initialState as { directRoom?: { id: string; name: string } } | null | undefined)?.directRoom
  const initialTarget: SupportChatTarget | null = directRoom
    ? { kind: 'direct', id: directRoom.id, name: directRoom.name }
    : null

  const [target, setTarget] = useState<SupportChatTarget | null>(initialTarget)
  // El chat sigue montado mientras se desliza hacia afuera.
  const [rendered, setRendered] = useState<SupportChatTarget | null>(initialTarget)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
  }, [])

  const openTarget = useCallback((next: SupportChatTarget) => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    setRendered(next)
    // Un frame para que el panel parta fuera de pantalla antes de la transicion.
    requestAnimationFrame(() => setTarget(next))
  }, [])

  const goHome = useCallback(() => {
    setTarget(null)
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => setRendered(null), SLIDE_MS + 30)
  }, [])

  // Dentro de un chat, "atras" del escritorio vuelve a la lista de Soporte.
  useEffect(() => {
    setBackHandler?.(target ? goHome : null)
    return () => setBackHandler?.(null)
  }, [target, goHome, setBackHandler])

  // El chat se creo con el primer mensaje: pasa de borrador a chat real sin deslizar de nuevo.
  const handleCreated = useCallback((ticket: Ticket) => {
    const next: SupportChatTarget = { kind: 'ticket', id: ticket.id }
    setRendered(next)
    setTarget(next)
  }, [])

  const targetKey = rendered
    ? rendered.kind === 'draft' ? `draft:${rendered.title}` : `${rendered.kind}:${rendered.id}`
    : 'none'

  return (
    <div className="support-app">
      <div className={['support-pane support-pane--home', target ? 'is-away' : ''].filter(Boolean).join(' ')}>
        <ConnectionGate
          hasLoaded={support.hasLoaded}
          failed={support.failed}
          isLoading={support.isLoading}
          onRetry={() => void support.reload()}
        >
        <SupportHome
          chats={support.chats}
          limits={support.limits}
          canCreate={support.canCreate}
          isLoading={support.isLoading}
          hasLoaded={support.hasLoaded}
          onOpenChat={(id) => openTarget({ kind: 'ticket', id })}
          onStartRequest={(title) => openTarget({ kind: 'draft', title })}
        />
        </ConnectionGate>
      </div>

      <div className={['support-pane support-pane--chat', target ? 'is-active' : ''].filter(Boolean).join(' ')}>
        {rendered && (
          <SupportChat
            key={targetKey}
            target={rendered}
            apiUrl={apiUrl}
            apiKey={apiKey}
            onClose={onClose}
            onCreate={support.createChat}
            onCreated={handleCreated}
            onBack={goHome}
          />
        )}
      </div>
    </div>
  )
}
