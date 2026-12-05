import { CreditCard, Globe } from 'lucide-react'
import { useI18n } from '../i18n'

interface OrderSourceMarkProps {
  /** Solo las ordenes de origen `api` (enviadas por el sitio del comercio) llevan marcador. */
  source: 'chat' | 'api'
  /** El pago esta confirmado (`payment.status === "paid"`): se suma la insignia "Pagado". */
  paid?: boolean
}

// Marcador discreto del origen de una orden: icono de globo con "Web" y, si hay pago confirmado, "Pagado". Una orden creada
// en el chat no muestra nada. Los textos salen de orders.source.* y orders.payment.*.
export function OrderSourceMark({ source, paid = false }: OrderSourceMarkProps) {
  const { t } = useI18n()
  if (source !== 'api') return null
  return (
    <span className="order-source">
      <span className="order-source__mark" title={t('orders.source.apiTitle')}>
        <Globe size={11} aria-hidden="true" />
        <span className="order-source__text">{t('orders.source.api')}</span>
      </span>
      {paid && (
        <span className="order-source__paid" title={t('orders.payment.paidTitle')}>
          <CreditCard size={11} aria-hidden="true" />
          <span className="order-source__text">{t('orders.payment.paid')}</span>
        </span>
      )}
    </span>
  )
}
