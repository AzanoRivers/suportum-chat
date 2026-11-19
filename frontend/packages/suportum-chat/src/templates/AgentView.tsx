import { useCallback } from 'react'
import { MessageCircle, Headset, Tag, Package, User } from 'lucide-react'
import { useI18n } from '../i18n'
import { SlideStack } from '../organisms/SlideStack'
import { useBackHandler } from '../hooks/useBackHandler'
import { useAuthStore } from '../store/authStore'
import { useTicketStore } from '../store/ticketStore'
import { useOrderStore } from '../store/orderStore'
import { ChatPanel } from '../organisms/ChatPanel'
import { TicketList } from '../organisms/TicketList'
import { TicketDetail } from '../organisms/TicketDetail'
import { TicketActions } from '../organisms/TicketActions'
import { OrdersBoard } from '../organisms/OrdersBoard'
import { OrderDetail } from '../organisms/OrderDetail'
import { ProfilePanel } from '../organisms/ProfilePanel'
import { SupportApp } from './SupportApp'
import { OsShell } from './OsShell'
import { BannedAccountView } from '../organisms/BannedAccountView'
import { useBanStore } from '../store/banStore'
import type { AppDef, AppRenderProps } from '../organisms/AppLauncher'

interface AgentViewProps {
  apiUrl: string
  apiKey: string
  onClose: () => void
}

const GENERAL_ROOM_ID = 'general'

function GeneralChatApp({ apiUrl, apiKey, onClose }: { apiUrl: string; apiKey: string; onClose: () => void }) {
  const { t } = useI18n()
  return (
    <ChatPanel
      roomId={GENERAL_ROOM_ID}
      roomName={t('chat.generalRoom')}
      apiUrl={apiUrl}
      apiKey={apiKey}
      onClose={onClose}
      hideHeader
    />
  )
}

function TicketAgentApp({ apiUrl, apiKey, onClose, setBackHandler }: AppRenderProps) {
  const { selectedTicket, selectTicket } = useTicketStore()
  const backToList = useCallback(() => selectTicket(null), [selectTicket])
  useBackHandler(setBackHandler, selectedTicket ? backToList : null)

  return (
    <SlideStack
      detailKey={selectedTicket?.id}
      list={<TicketList apiUrl={apiUrl} apiKey={apiKey} />}
      detail={selectedTicket ? (
        <div className="flex flex-col h-full overflow-hidden">
          <TicketDetail ticket={selectedTicket} />
          <div className="flex-1 min-h-0 overflow-hidden">
            <ChatPanel
              roomId={`ticket:${selectedTicket.id}`}
              roomName={selectedTicket.title}
              apiUrl={apiUrl}
              apiKey={apiKey}
              onClose={onClose}
              hideHeader
            />
          </div>
          <TicketActions ticket={selectedTicket} apiUrl={apiUrl} apiKey={apiKey} />
        </div>
      ) : null}
    />
  )
}

function OrderAgentApp({ apiUrl, apiKey, onClose, setBackHandler }: AppRenderProps) {
  const { role } = useAuthStore()
  const { selectedOrder, selectOrder } = useOrderStore()
  const backToList = useCallback(() => selectOrder(null), [selectOrder])
  useBackHandler(setBackHandler, selectedOrder ? backToList : null)
  const safeRole = (role === 'agent' || role === 'admin') ? role : 'agent'

  return (
    <SlideStack
      detailKey={selectedOrder?.id}
      list={<OrdersBoard apiUrl={apiUrl} apiKey={apiKey} onSelectOrder={selectOrder} />}
      detail={selectedOrder ? (
        <OrderDetail
          order={selectedOrder}
          role={safeRole}
          apiUrl={apiUrl}
          apiKey={apiKey}
        />
      ) : null}
    />
  )
}

const AGENT_APPS: AppDef[] = [
  {
    id: 'chat',
    icon: MessageCircle,
    labelKey: 'chat.general',
    color: '#4FC3FF',
    render: (p) => <GeneralChatApp {...p} />,
  },
  {
    id: 'support',
    icon: Headset,
    labelKey: 'support.title',
    color: '#FF69B4',
    render: (p) => <SupportApp {...p} />,
  },
  {
    id: 'tickets',
    icon: Tag,
    labelKey: 'tickets.title',
    color: '#FFC857',
    render: (p) => <TicketAgentApp {...p} />,
  },
  {
    id: 'orders',
    icon: Package,
    labelKey: 'orders.title',
    color: '#00F5B0',
    render: (p) => <OrderAgentApp {...p} />,
  },
  {
    id: 'profile',
    icon: User,
    labelKey: 'users.profile.title',
    color: '#C084FC',
    render: ({ apiUrl }) => <ProfilePanel apiUrl={apiUrl} />,
  },
]

export function AgentView({ apiUrl, apiKey, onClose }: AgentViewProps) {
  const banned = useBanStore((s) => s.banned)
  // Un agente bloqueado no puede hacer absolutamente nada: en vez del panel solo ve el aviso y la salida.
  if (banned) return <BannedAccountView apiUrl={apiUrl} onClose={onClose} />
  return (
    <OsShell
      apps={AGENT_APPS}
      apiUrl={apiUrl}
      apiKey={apiKey}
      onClose={onClose}
    />
  )
}
