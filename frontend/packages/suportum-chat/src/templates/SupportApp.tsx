import { useCallback, useEffect, useState } from 'react'
import { useSupport } from '../hooks/useSupport'
import { useBackHandler } from '../hooks/useBackHandler'
import { useNotificationStore } from '../store/notificationStore'
import { ConnectionGate } from '../organisms/ConnectionGate'
import { SlideStack } from '../organisms/SlideStack'
import { SupportHome } from '../organisms/SupportHome'
import { SupportChat, type SupportChatTarget } from '../organisms/SupportChat'
import type { AppRenderProps } from '../organisms/AppLauncher'
import type { Ticket } from '../store/ticketStore'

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

  const openTarget = useCallback((next: SupportChatTarget) => setTarget(next), [])
  const goHome = useCallback(() => setTarget(null), [])

  // Dentro de un chat, "atras" del escritorio vuelve a la lista de Soporte.
  useBackHandler(setBackHandler, target ? goHome : null)

  // El chat se creo con el primer mensaje: pasa de borrador a chat real sin deslizar de nuevo.
  const handleCreated = useCallback((ticket: Ticket) => {
    setTarget({ kind: 'ticket', id: ticket.id })
  }, [])

  const targetKey = target
    ? target.kind === 'draft' ? `draft:${target.title}` : `${target.kind}:${target.id}`
    : undefined

  return (
    <SlideStack
      detailKey={targetKey}
      list={(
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
      )}
      detail={target ? (
        <SupportChat
          target={target}
          apiUrl={apiUrl}
          apiKey={apiKey}
          onClose={onClose}
          onCreate={support.createChat}
          onCreated={handleCreated}
          onBack={goHome}
        />
      ) : null}
    />
  )
}
