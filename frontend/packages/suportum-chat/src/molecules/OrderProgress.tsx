import { Ban, Check } from 'lucide-react'
import { useI18n } from '../i18n'
import { orderProgress, type OrderStatus } from '../lib/orderDetails'

interface OrderProgressProps {
  status: OrderStatus
  /** Hay agente asignado: en una orden cancelada indica hasta donde llego el recorrido. */
  hasAgent: boolean
}

// Linea de progreso pending > active > taken > completed. Solo CSS: el color de cada paso sale de order-progress__step--<estado>.
// Cancelada: el tramo recorrido y un paso final "Cancelada" en su color. El estado actual va en el aria-label de la lista.
export function OrderProgress({ status, hasAgent }: OrderProgressProps) {
  const { t } = useI18n()
  const { steps, cancelled } = orderProgress(status, hasAgent)
  const label = t('orders.detail.progress').replace('{status}', t(`orders.status.${status}`))

  return (
    <ol className="order-progress" aria-label={label}>
      {steps.map((step) => (
        <li
          key={step.id}
          className={`order-progress__step order-progress__step--${step.state} status-accent--${step.id}`}
          aria-current={step.state === 'current' ? 'step' : undefined}
        >
          <span className="order-progress__dot" aria-hidden="true">
            {step.state === 'done' && <Check size={10} strokeWidth={3} />}
          </span>
          <span className="order-progress__label">{t(step.id === 'settled' ? 'orders.progressSettled' : `orders.status.${step.id}`)}</span>
        </li>
      ))}
      {cancelled && (
        <li className="order-progress__step order-progress__step--current order-progress__step--cancelled status-accent--cancelled" aria-current="step">
          <span className="order-progress__dot" aria-hidden="true">
            <Ban size={10} strokeWidth={3} />
          </span>
          <span className="order-progress__label">{t('orders.status.cancelled')}</span>
        </li>
      )}
    </ol>
  )
}
