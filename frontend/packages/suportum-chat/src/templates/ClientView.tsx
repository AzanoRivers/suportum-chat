import { useCallback, useMemo } from 'react'
import { MessageCircle, Headset, Package, Settings } from 'lucide-react'
import { useI18n } from '../i18n'
import { ChatPanel } from '../organisms/ChatPanel'
import { OrdersList } from '../organisms/OrdersList'
import { OrderDetail } from '../organisms/OrderDetail'
import { SlideStack } from '../organisms/SlideStack'
import { useOpenOrderFromState } from '../hooks/useOpenOrderFromState'
import { useBackHandler } from '../hooks/useBackHandler'
import { useOrderStore } from '../store/orderStore'
import { SettingsHub } from '../organisms/SettingsHub'
import { SupportApp } from './SupportApp'
import { OsShell } from './OsShell'
import { INBOX_APP } from './InboxApp'
import { NOTES_APP } from './NotesApp'
import { WALLET_APP } from './WalletApp'
import { useAuthStore } from '../store/authStore'
import { CLIENT_APP_IDS } from '../lib/launcherApps'
import { orderAppsForRole } from '../lib/machines/directMachine'
import type { AppDef } from './OsShell'
import type { AppRenderProps } from '../organisms/AppLauncher'

interface ClientViewProps {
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

// Ordenes del cliente: las mismas tarjetas y filtros que el staff, sin asignacion, y el detalle en modo lectura
// (solo puede cancelar su orden si sigue pendiente).
function OrderClientApp({ apiUrl, apiKey, setBackHandler, initialState }: AppRenderProps) {
  useOpenOrderFromState(initialState)
  const selectedOrder = useOrderStore((s) => s.selectedOrder)
  const selectOrder = useOrderStore((s) => s.selectOrder)
  const backToList = useCallback(() => selectOrder(null), [selectOrder])
  useBackHandler(setBackHandler, selectedOrder ? backToList : null)

  return (
    <SlideStack
      detailKey={selectedOrder?.id}
      list={<OrdersList apiUrl={apiUrl} apiKey={apiKey} mode="client" onSelectOrder={selectOrder} />}
      detail={selectedOrder ? (
        <OrderDetail order={selectedOrder} role="client" />
      ) : null}
    />
  )
}

const CLIENT_DEFS: Record<(typeof CLIENT_APP_IDS)[number], AppDef> = {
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
  orders: {
    id: 'orders',
    icon: Package,
    labelKey: 'orders.title',
    color: '#00F5B0',
    render: (p) => <OrderClientApp {...p} />,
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
const CLIENT_APPS: AppDef[] = CLIENT_APP_IDS.map((id) => CLIENT_DEFS[id])

export function ClientView({ apiUrl, apiKey, onClose }: ClientViewProps) {
  const role = useAuthStore((s) => s.role)
  const apps = useMemo(() => orderAppsForRole(role, CLIENT_APPS), [role])
  return (
    <OsShell
      apps={apps}
      apiUrl={apiUrl}
      apiKey={apiKey}
      onClose={onClose}
    />
  )
}
