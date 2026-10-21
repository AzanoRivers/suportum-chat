import { AlertCircle } from 'lucide-react'
import { useI18n } from '../i18n'
import { Spinner } from '../atoms/Spinner'

interface ConnectionBannerProps {
  variant: 'reconnecting' | 'error'
  onRetry?: () => void
}

// Franja de estado de conexion sobre un contenido que ya esta en pantalla.
export function ConnectionBanner({ variant, onRetry }: ConnectionBannerProps) {
  const { t } = useI18n()

  if (variant === 'error') {
    return (
      <div className="connection-banner connection-banner--error" role="alert">
        <AlertCircle size={14} className="connection-banner__icon" />
        <span className="connection-banner__text">{t('errors.NETWORK_ERROR')}</span>
        {onRetry && (
          <button type="button" className="connection-banner__action" onClick={onRetry}>
            {t('common.retry')}
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="connection-banner" role="status">
      <Spinner size="sm" label={t('chat.connectionLost')} />
      <span className="connection-banner__text">{t('chat.connectionLost')}</span>
    </div>
  )
}
