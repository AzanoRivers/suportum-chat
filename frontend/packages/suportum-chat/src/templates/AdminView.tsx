import { useCallback, useMemo } from 'react'
import { MessageCircle, Headset, Tag, Package, Users, Settings } from 'lucide-react'
import { useI18n } from '../i18n'
import { SlideStack } from '../organisms/SlideStack'
import { useOpenOrderFromState } from '../hooks/useOpenOrderFromState'
import { useBackHandler } from '../hooks/useBackHandler'
import { useAuthStore } from '../store/authStore'
import { useTicketStore } from '../store/ticketStore'
import { useOrderStore } from '../store/orderStore'
import { useUserStore } from '../store/userStore'
import { ChatPanel } from '../organisms/ChatPanel'
import { TicketList } from '../organisms/TicketList'
import { TicketDetail } from '../organisms/TicketDetail'
import { TicketActions } from '../organisms/TicketActions'
import { OrdersList } from '../organisms/OrdersList'
import { OrderDetail } from '../organisms/OrderDetail'
import { AdminUsers } from '../organisms/AdminUsers'
import { UserDetail } from '../organisms/UserDetail'
import { SettingsHub } from '../organisms/SettingsHub'
import { ADMIN_APP_IDS } from '../lib/launcherApps'
import { canSeeApp, orderAppsForRole } from '../lib/machines/directMachine'
import { SupportApp } from './SupportApp'
import { OsShell } from './OsShell'
import { INBOX_APP } from './InboxApp'
import { NOTES_APP } from './NotesApp'
import { WALLET_APP } from './WalletApp'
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

function OrderAdminApp({ apiUrl, apiKey, onClose, setBackHandler, initialState }: AppRenderProps) {
  useOpenOrderFromState(initialState)
  const { role } = useAuthStore()
  const { selectedOrder, selectOrder } = useOrderStore()
  const backToList = useCallback(() => selectOrder(null), [selectOrder])
  useBackHandler(setBackHandler, selectedOrder ? backToList : null)
  const safeRole = role === 'admin' ? 'admin' : 'agent'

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

// Usuarios es solo del admin: ademas de que el launcher no lo ofrece a otros roles, la app se defiende al renderizar
// (defensa en profundidad con la maquina de acceso por rol) y no monta nada si el rol no lo ve.
function UsersAdminApp(props: AppRenderProps) {
  const role = useAuthStore((s) => s.role)
  if (!canSeeApp(role, 'users')) return null
  return <UsersAdminContent {...props} />
}

function UsersAdminContent({ apiUrl, apiKey, onNavigateTo, setBackHandler }: AppRenderProps) {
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
          onOpenChat={(chatId) => {
            selectUser(null)
            onNavigateTo?.('inbox', { chatId })
          }}
        />
      ) : null}
    />
  )
}

const ADMIN_DEFS: Record<(typeof ADMIN_APP_IDS)[number], AppDef> = {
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
    render: (p) => <TicketAdminApp {...p} />,
  },
  orders: {
    id: 'orders',
    icon: Package,
    labelKey: 'orders.title',
    color: '#00F5B0',
    render: (p) => <OrderAdminApp {...p} />,
  },
  users: {
    id: 'users',
    icon: Users,
    labelKey: 'users.title',
    color: '#38BDF8',
    render: (p) => <UsersAdminApp {...p} />,
  },
  inbox: INBOX_APP,
  notes: NOTES_APP,
  wallet: WALLET_APP,
  settings: {
    id: 'settings',
    icon: Settings,
    labelKey: 'settings.tab',
    color: '#94A3B8',
    render: ({ apiUrl, setBackHandler, setSubtitle }) => <SettingsHub apiUrl={apiUrl} setBackHandler={setBackHandler} setSubtitle={setSubtitle} />,
  },
}

// Orden y filtro final contra la politica del contrato (appsForRole): el launcher no ofrece lo que el rol no ve.
const ADMIN_APPS: AppDef[] = ADMIN_APP_IDS.map((id) => ADMIN_DEFS[id])

export function AdminView({ apiUrl, apiKey, onClose }: AdminViewProps) {
  const role = useAuthStore((s) => s.role)
  const apps = useMemo(() => orderAppsForRole(role, ADMIN_APPS), [role])
  return (
    <OsShell
      apps={apps}
      apiUrl={apiUrl}
      apiKey={apiKey}
      onClose={onClose}
    />
  )
}
