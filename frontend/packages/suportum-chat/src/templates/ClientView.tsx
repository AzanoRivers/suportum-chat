import { MessageCircle, Headset, Package, User } from 'lucide-react'
import { useI18n } from '../i18n'
import { ChatPanel } from '../organisms/ChatPanel'
import { ClientOrders } from '../organisms/ClientOrders'
import { ProfilePanel } from '../organisms/ProfilePanel'
import { SupportApp } from './SupportApp'
import { OsShell } from './OsShell'
import type { AppDef } from './OsShell'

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

const CLIENT_APPS: AppDef[] = [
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
    id: 'orders',
    icon: Package,
    labelKey: 'orders.title',
    color: '#00F5B0',
    render: ({ apiUrl, apiKey }) => <ClientOrders apiUrl={apiUrl} apiKey={apiKey} />,
  },
  {
    id: 'profile',
    icon: User,
    labelKey: 'users.profile.title',
    color: '#C084FC',
    render: ({ apiUrl }) => <ProfilePanel apiUrl={apiUrl} />,
  },
]

export function ClientView({ apiUrl, apiKey, onClose }: ClientViewProps) {
  return (
    <OsShell
      apps={CLIENT_APPS}
      apiUrl={apiUrl}
      apiKey={apiKey}
      onClose={onClose}
    />
  )
}
