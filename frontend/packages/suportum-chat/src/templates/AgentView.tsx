import { useCallback, useMemo } from 'react'
import { MessageCircle, Headset, Tag, Package, Settings } from 'lucide-react'
import { useI18n } from '../i18n'
import { SlideStack } from '../organisms/SlideStack'
import { useOpenOrderFromState } from '../hooks/useOpenOrderFromState'
import { useBackHandler } from '../hooks/useBackHandler'
import { useAuthStore } from '../store/authStore'
import { useTicketStore } from '../store/ticketStore'
import { useOrderStore } from '../store/orderStore'
import { ChatPanel } from '../organisms/ChatPanel'
import { TicketList } from '../organisms/TicketList'
import { TicketDetail } from '../organisms/TicketDetail'
import { TicketActions } from '../organisms/TicketActions'
import { OrdersList } from '../organisms/OrdersList'
import { OrderDetail } from '../organisms/OrderDetail'
import { SettingsHub } from '../organisms/SettingsHub'
import { SupportApp } from './SupportApp'
import { OsShell } from './OsShell'
import { INBOX_APP } from './InboxApp'
import { NOTES_APP } from './NotesApp'
import { WALLET_APP } from './WalletApp'
import { AGENT_APP_IDS } from '../lib/launcherApps'
import { orderAppsForRole } from '../lib/machines/directMachine'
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

function OrderAgentApp({ apiUrl, apiKey, onClose, setBackHandler, initialState }: AppRenderProps) {
  useOpenOrderFromState(initialState)
  const { role } = useAuthStore()
  const { selectedOrder, selectOrder } = useOrderStore()
  const backToList = useCallback(() => selectOrder(null), [selectOrder])
  useBackHandler(setBackHandler, selectedOrder ? backToList : null)
  const safeRole = (role === 'agent' || role === 'admin') ? role : 'agent'

  return (
    <SlideStack
      detailKey={selectedOrder?.id}
      list={<OrdersList apiUrl={apiUrl} apiKey={apiKey} mode="staff" onSelectOrder={selectOrder} />}
      detail={selectedOrder ? (
        <OrderDetail
          order={selectedOrder}
          role={safeRole}
        />
      ) : null}
    />
  )
}

const AGENT_DEFS: Record<(typeof AGENT_APP_IDS)[number], AppDef> = {
  chat: {
    id: 'chat',
    icon: MessageCircle,
    labelKey: 'chat.general',
    color: '#4FC3FF',
    render: (p) => <GeneralChatApp {...p} />,
  },
  support: {
    id: 'support',
    icon: Headset,
    labelKey: 'support.title',
    color: '#FF69B4',
    render: (p) => <SupportApp {...p} />,
  },
  tickets: {
    id: 'tickets',
    icon: Tag,
    labelKey: 'tickets.title',
    color: '#FFC857',
    render: (p) => <TicketAgentApp {...p} />,
  },
  orders: {
    id: 'orders',
    icon: Package,
    labelKey: 'orders.title',
    color: '#00F5B0',
    render: (p) => <OrderAgentApp {...p} />,
  },
  inbox: INBOX_APP,
  notes: NOTES_APP,
  wallet: WALLET_APP,
  profile: {
    id: 'profile',
    icon: Settings,
    labelKey: 'settings.tab',
    color: '#C084FC',
    render: ({ apiUrl, setBackHandler, setSubtitle }) => <SettingsHub apiUrl={apiUrl} setBackHandler={setBackHandler} setSubtitle={setSubtitle} />,
  },
}

// Orden y filtro final contra la politica del contrato (appsForRole): el launcher no ofrece lo que el rol no ve.
const AGENT_APPS: AppDef[] = AGENT_APP_IDS.map((id) => AGENT_DEFS[id])

export function AgentView({ apiUrl, apiKey, onClose }: AgentViewProps) {
  const banned = useBanStore((s) => s.banned)
  const role = useAuthStore((s) => s.role)
  const apps = useMemo(() => orderAppsForRole(role, AGENT_APPS), [role])
  // Un agente bloqueado no puede hacer absolutamente nada: en vez del panel solo ve el aviso y la salida.
  if (banned) return <BannedAccountView apiUrl={apiUrl} onClose={onClose} />
  return (
    <OsShell
      apps={apps}
      apiUrl={apiUrl}
      apiKey={apiKey}
      onClose={onClose}
    />
  )
}
