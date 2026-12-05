import { useCallback, useState } from 'react'
import { Ban, X } from 'lucide-react'
import { Button } from '../atoms/Button'
import { SignOutDialog } from '../molecules/SignOutDialog'
import { WindowControls } from '../atoms/WindowControls'
import { useI18n } from '../i18n'
import { useAuthStore } from '../store/authStore'
import { useBanStore } from '../store/banStore'
import { disconnectSocket } from '../lib/socket'
import { requestAuthAnimation } from '../lib/authAnimation'
import { formatNumericDateTime } from '../lib/dateFormat'

interface BannedAccountViewProps {
  apiUrl: string
  onClose: () => void
}

/**
 * Lo unico que ve un AGENTE bloqueado: un agente bloqueado no puede hacer absolutamente nada (ni leer, ni escribir, ni
 * gestionar chats o pedidos; el servidor tambien se lo impide), asi que en vez del panel solo se le muestra el aviso y
 * la salida para cerrar sesion. Un cliente bloqueado no pasa por aqui: sigue leyendo y solo pierde la escritura.
 */
export function BannedAccountView({ apiUrl, onClose }: BannedAccountViewProps) {
  const { t } = useI18n()
  const clearSession = useAuthStore((s) => s.clearSession)
  const until = useBanStore((s) => s.until)

  // El boton abre la confirmacion; la sesion se cierra al confirmar.
  const [asking, setAsking] = useState<{ opener: HTMLElement | null } | null>(null)
  const closeAsk = useCallback(() => setAsking(null), [])

  const signOut = () => {
    fetch(`${apiUrl}/api/v1/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => {})
    requestAuthAnimation()
    disconnectSocket()
    clearSession()
  }

  return (
    <div className="flex flex-col h-full widget-bg">
      <div className="view-header">
        <div className="view-header__accent" />
        <div className="view-header__bar">
          <span className="view-header__title">{t('chat.bannedAgentTitle')}</span>
          <WindowControls />
          <button
            type="button"
            onClick={onClose}
            aria-label={t('widget.close')}
            className="view-header__close"
          >
            <X size={15} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <div className="view-body">
        <div className="min-h-full flex flex-col items-center justify-center gap-3 px-8 py-6 text-center">
          <Ban size={32} strokeWidth={1.5} className="text-(--color-status-cancelled)" />
          <p className="text-sm font-medium text-(--color-text-primary)" role="status">
            {until
              ? t('chat.bannedAgentUntil').replace('{date}', formatNumericDateTime(until))
              : t('chat.bannedAgentPermanent')}
          </p>
          <p className="text-xs text-(--color-text-muted)">{t('chat.bannedAgentBody')}</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={(e) => setAsking({ opener: e.currentTarget })}
          >
            {t('auth.signOut')}
          </Button>
        </div>
      </div>

      {asking && <SignOutDialog onSignOut={signOut} onClosed={closeAsk} returnFocusTo={asking.opener} />}
    </div>
  )
}
