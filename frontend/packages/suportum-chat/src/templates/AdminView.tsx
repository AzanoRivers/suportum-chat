import { useCallback } from 'react'
import { MessageCircle, Headset, Tag, Package, Users, Settings } from 'lucide-react'
import { useI18n } from '../i18n'
import { SlideStack } from '../organisms/SlideStack'
import { useBackHandler } from '../hooks/useBackHandler'
import { useAuthStore } from '../store/authStore'
import { useTicketStore } from '../store/ticketStore'
import { useOrderStore } from '../store/orderStore'
import { useUserStore } from '../store/userStore'
import { ChatPanel } from '../organisms/ChatPanel'
import { TicketList } from '../organisms/TicketList'
import { TicketDetail } from '../organisms/TicketDetail'
import { TicketActions } from '../organisms/TicketActions'
import { OrdersBoard } from '../organisms/OrdersBoard'
import { OrderDetail } from '../organisms/OrderDetail'
import { AdminUsers } from '../organisms/AdminUsers'
import { UserDetail } from '../organisms/UserDetail'
import { AdminSettings } from '../organisms/AdminSettings'
import { SupportApp } from './SupportApp'
import { OsShell } from './OsShell'
import type { AppDef, AppRenderProps } from '../organisms/AppLauncher'

interface AdminViewProps {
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

function TicketAdminApp({ apiUrl, apiKey, onClose, setBackHandler }: AppRenderProps) {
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

function OrderAdminApp({ apiUrl, apiKey, onClose, setBackHandler }: AppRenderProps) {
  const { role } = useAuthStore()
  const { selectedOrder, selectOrder } = useOrderStore()
  const backToList = useCallback(() => selectOrder(null), [selectOrder])
  useBackHandler(setBackHandler, selectedOrder ? backToList : null)
  const safeRole = role === 'admin' ? 'admin' : 'agent'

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

function UsersAdminApp({ apiUrl, apiKey, onNavigateTo, setBackHandler }: AppRenderProps) {
  const { selectedUser, selectUser } = useUserStore()
  const backToList = useCallback(() => selectUser(null), [selectUser])
  useBackHandler(setBackHandler, selectedUser ? backToList : null)

  return (
    <SlideStack
      detailKey={selectedUser?.id}
      list={<AdminUsers apiUrl={apiUrl} apiKey={apiKey} />}
      detail={selectedUser ? (
        <UserDetail
          user={selectedUser}
          apiUrl={apiUrl}
          onDone={backToList}
          onStartDirectChat={(roomId, roomName) => {
            selectUser(null)
            onNavigateTo?.('support', { directRoom: { id: roomId, name: roomName } })
          }}
        />
      ) : null}
    />
  )
}

const ADMIN_APPS: AppDef[] = [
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
    render: (p) => <TicketAdminApp {...p} />,
  },
  {
    id: 'orders',
    icon: Package,
    labelKey: 'orders.title',
    color: '#00F5B0',
    render: (p) => <OrderAdminApp {...p} />,
  },
  {
    id: 'users',
    icon: Users,
    labelKey: 'users.title',
    color: '#38BDF8',
    render: (p) => <UsersAdminApp {...p} />,
  },
  {
    id: 'settings',
    icon: Settings,
    labelKey: 'settings.tab',
    color: '#94A3B8',
    render: ({ apiUrl }) => <AdminSettings apiUrl={apiUrl} />,
  },
]

export function AdminView({ apiUrl, apiKey, onClose }: AdminViewProps) {
  return (
    <OsShell
      apps={ADMIN_APPS}
      apiUrl={apiUrl}
      apiKey={apiKey}
      onClose={onClose}
    />
  )
}
