import { useCallback, useState } from 'react'
import { Wallet } from 'lucide-react'
import { SlideStack } from '../organisms/SlideStack'
import { WalletView } from '../organisms/WalletView'
import { WalletAccounts } from '../organisms/WalletAccounts'
import { WalletSend } from '../organisms/WalletSend'
import { useBackHandler } from '../hooks/useBackHandler'
import { orderLinkState } from '../lib/orderLink'
import { useAuthStore } from '../store/authStore'
import { useWalletViewStore } from '../store/walletViewStore'
import type { AppDef, AppRenderProps } from '../organisms/AppLauncher'

// Pantalla interna: null = wallet; 'accounts' = selector de cuenta (admin); 'send' = enviar dinero (admin).
type Screen = 'accounts' | 'send' | null

// App "Wallet" (client, agent y admin): saldo y movimientos propios. El admin ademas elige la cuenta que mira y envia dinero.
// Las pantallas internas se deslizan como en Notas; atras del escritorio vuelve al wallet y luego al home. Un movimiento con
// orden abre el detalle de esa orden en la app de Ordenes.
function WalletApp({ apiUrl, apiKey, setBackHandler, onNavigateTo }: AppRenderProps) {
  const role = useAuthStore((s) => s.role)
  const isAdmin = role === 'admin'
  const [screen, setScreen] = useState<Screen>(null)
  const setAccount = useWalletViewStore((s) => s.setAccount)

  const backToWallet = useCallback(() => setScreen(null), [])
  useBackHandler(setBackHandler, screen ? backToWallet : null)

  const openOrder = useCallback((orderId: string) => onNavigateTo?.('orders', orderLinkState(orderId)), [onNavigateTo])

  // Defensa en profundidad: las pantallas de admin no se montan para otro rol.
  const detail = isAdmin && screen === 'accounts'
    ? <WalletAccounts exportable onSelect={(account) => { setAccount(account); setScreen(null) }} />
    : isAdmin && screen === 'send'
      ? <WalletSend onDone={backToWallet} />
      : null

  return (
    <SlideStack
      detailKey={detail ? screen ?? undefined : undefined}
      list={(
        <WalletView
          apiUrl={apiUrl}
          apiKey={apiKey}
          onOpenAccounts={isAdmin ? () => setScreen('accounts') : undefined}
          onOpenSend={isAdmin ? () => setScreen('send') : undefined}
          onOpenOrder={openOrder}
        />
      )}
      detail={detail}
    />
  )
}

/** Registro de la app Wallet en el launcher: el mismo para los tres roles (la politica de acceso la fija el contrato de apps). */
export const WALLET_APP: AppDef = {
  id: 'wallet',
  icon: Wallet,
  labelKey: 'wallet.title',
  color: '#34D399',
  render: (p) => <WalletApp {...p} />,
}
