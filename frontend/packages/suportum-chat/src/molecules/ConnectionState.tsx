import { WifiOff } from 'lucide-react'
import { useI18n } from '../i18n'
import { Spinner } from '../atoms/Spinner'

interface ConnectionStateProps {
  variant: 'retrying' | 'error'
  onRetry: () => void
}

// Estado de pantalla completa de una app que aun no pudo cargar sus datos:
// reintentando (con spinner) o error de conexion (con boton para reintentar).
export function ConnectionState({ variant, onRetry }: ConnectionStateProps) {
  const { t } = useI18n()

  if (variant === 'error') {
    return (
      <div className="connection-state" role="alert">
        <span className="connection-state__icon connection-state__icon--error">
          <WifiOff size={24} />
        </span>
        <p className="connection-state__text">{t('errors.NETWORK_ERROR')}</p>
        <button type="button" className="connection-state__action" onClick={onRetry}>
          {t('common.retry')}
        </button>
      </div>
    )
  }

  return (
    <div className="connection-state" role="status">
      <Spinner size="md" label={t('common.reconnecting')} />
      <p className="connection-state__text">{t('common.reconnecting')}</p>
    </div>
  )
}
