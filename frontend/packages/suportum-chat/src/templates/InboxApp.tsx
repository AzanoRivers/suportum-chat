import { useCallback, useEffect, useState } from 'react'
import { Inbox } from 'lucide-react'
import { SlideStack } from '../organisms/SlideStack'
import { InboxList } from '../organisms/InboxList'
import { InboxChat } from '../organisms/InboxChat'
import { useBackHandler } from '../hooks/useBackHandler'
import { useInboxStore } from '../store/inboxStore'
import type { AppDef, AppRenderProps } from '../organisms/AppLauncher'

// App "Buzon" (client, agent y admin): los chats directos del usuario. La lista y el chat se deslizan como en Tickets y
// Usuarios. El chat se abre desde una tarjeta o desde fuera con initialState { chatId } (por ejemplo, "Iniciar chat
// directo" en el detalle de un usuario). Atras del escritorio: del chat vuelve a la lista y de la lista al home.
function InboxApp({ apiUrl, apiKey, onClose, initialState, setBackHandler }: AppRenderProps) {
  const initialChatId = (initialState as { chatId?: unknown } | null | undefined)?.chatId
  const [selectedId, setSelectedId] = useState<string | null>(typeof initialChatId === 'string' ? initialChatId : null)
  const hasLoaded = useInboxStore((s) => s.hasLoaded)
  const exists = useInboxStore((s) => s.chats.some((c) => c.id === selectedId))

  const backToList = useCallback(() => setSelectedId(null), [])
  useBackHandler(setBackHandler, selectedId ? backToList : null)

  // Si el chat abierto desaparece (lo borro en otra pestana) se vuelve a la lista, y no se reabre si reaparece.
  useEffect(() => {
    if (selectedId && hasLoaded && !exists) setSelectedId(null)
  }, [selectedId, hasLoaded, exists])

  return (
    <SlideStack
      detailKey={selectedId ?? undefined}
      list={<InboxList onOpen={setSelectedId} />}
      detail={selectedId && exists ? (
        <InboxChat chatId={selectedId} apiUrl={apiUrl} apiKey={apiKey} onClose={onClose} />
      ) : null}
    />
  )
}

/** Registro del app Buzon en el launcher: el mismo para los tres roles (la politica de acceso la fija la maquina de directos). */
export const INBOX_APP: AppDef = {
  id: 'inbox',
  icon: Inbox,
  labelKey: 'inbox.title',
  color: '#A3E635',
  render: (p) => <InboxApp {...p} />,
}
