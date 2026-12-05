import { Timer } from 'lucide-react'
import { useI18n } from '../i18n'
import { formatNumericDateTime } from '../lib/dateFormat'
import { estimateText, isLate, readEstimatedAt } from '../lib/orderExecution'
import type { Order } from '../store/orderStore'

interface OrderEstimateMarkProps {
  order: Pick<Order, 'status' | 'estimated_at'>
  /** Instante (ms) del reloj de minuto de la vista que la contiene. */
  now: number
  /** Una sola linea corta para la tarjeta. */
  compact?: boolean
}

// Entrega estimada de una orden: tiempo restante y, si ya paso sin terminar, la marca "Retrasada" (naranja, distinta de la
// "Vencida" roja de la fecha limite del comercio). Sin fecha no pinta nada. Visible para los tres roles.
export function OrderEstimateMark({ order, now, compact = false }: OrderEstimateMarkProps) {
  const { t } = useI18n()
  const iso = readEstimatedAt(order)
  if (iso === null) return null
  const late = isLate(order, now)
  const text = estimateText(iso, now, t)
  return (
    <span
      className={['order-estimate', compact ? 'order-estimate--compact' : '', late ? 'order-estimate--late' : ''].filter(Boolean).join(' ')}
      title={`${t('orders.estimate.label')}: ${formatNumericDateTime(iso)}`}
    >
      <Timer size={12} className="order-meta__icon" aria-hidden="true" />
      <span className="order-estimate__text">
        {compact ? `${t('orders.estimate.short')}: ${text}` : text}
      </span>
      {late && <span className="order-estimate__late" title={t('orders.estimate.lateTitle')}>{t('orders.estimate.late')}</span>}
    </span>
  )
}
