import { memo, type CSSProperties } from 'react'
import { Clock, CalendarPlus, Headset, User } from 'lucide-react'
import { useI18n } from '../i18n'
import { OrderPriorityMark } from './OrderPriorityMark'
import { OrderSourceMark } from './OrderSourceMark'
import { OrderEstimateMark } from './OrderEstimateMark'
import { PaymentStateMark } from './PaymentStateMark'
import { readEstimatedAt, readPaymentState } from '../lib/orderExecution'
import { formatNumericDateTime } from '../lib/dateFormat'
import { formatAmount, isGuestOrder, isOverdue, isPaid, readAmount, readPriority, readReference, readSource } from '../lib/orderDetails'
import { relativeTime } from '../lib/relativeTime'
import type { Order } from '../store/orderStore'

interface OrderCardProps {
  order: Order
  /** Debe ser estable (el store): la tarjeta es memo y solo se redibuja si cambia su orden. */
  onOpen: (order: Order) => void
  /** Posicion en la lista: escalona la entrada inicial y la transicion de la grilla. */
  index?: number
  /** Activa la entrada escalonada (solo en la primera carga de la lista). */
  animate?: boolean
  /** La orden acaba de cambiar por tiempo real: pulsacion breve del acento. */
  fresh?: boolean
  /** Instante (ms) con el que se calculan vencida y tiempos relativos. Cambia una vez por minuto (tick de la lista). */
  now: number
  /** Solo agent y admin: pinta el estado de pago interno (el client nunca lo recibe ni lo ve). */
  showPayment?: boolean
}

// Tarjeta de una orden en la grilla. El color sale del estado (status-accent--<estado>).
// La unica propiedad inline es --i (custom property con la posicion: escalona la entrada y la transicion de la grilla).
export const OrderCard = memo(function OrderCard({ order, onOpen, index = 0, animate = false, fresh = false, now, showPayment = false }: OrderCardProps) {
  const { t, locale } = useI18n()
  const style = { '--i': index } as CSSProperties
  const reference = readReference(order)
  const priority = readPriority(order.details)
  const amount = readAmount(order.details)
  const overdue = isOverdue(order, now)
  const source = readSource(order)
  const guest = isGuestOrder(order)
  const payState = showPayment ? readPaymentState(order) : null
  const hasEstimate = readEstimatedAt(order) !== null
  const agent = order.agent_name ?? t('orders.unassigned')
  const createdText = relativeTime(order.created_at, t, now)
  const updatedText = relativeTime(order.updated_at, t, now)

  return (
    <button
      type="button"
      onClick={() => onOpen(order)}
      style={style}
      data-order-id={order.id}
      className={[
        'order-card',
        `status-accent--${order.status}`,
        animate ? 'order-card--enter' : '',
        fresh ? 'order-card--fresh' : '',
        overdue ? 'order-card--overdue' : '',
      ].filter(Boolean).join(' ')}
    >
      <span className="order-card__head">
        <span className="order-status">
          <span className="order-status__dot" aria-hidden="true" />
          <span className="order-status__text">{t(`orders.status.${order.status}`)}</span>
        </span>
        <OrderPriorityMark priority={priority} quiet />
      </span>
      <span className="order-card__refrow">
        <span className="order-card__ref" title={reference}>{reference}</span>
        <OrderSourceMark source={source} paid={isPaid(order.details)} />
      </span>
      <span className="order-card__title">{order.title}</span>
      <span className="order-card__chips">
        <span className="order-chip" title={`${t('orders.typeLabel')}: ${order.type}`}>{order.type}</span>
        {amount && <span className="order-card__amount">{formatAmount(amount, locale)}</span>}
        {payState && <PaymentStateMark state={payState} />}
      </span>
      <span className="order-card__people">
        <span className="order-person" title={`${t('orders.clientLabel')}: ${order.client_name}`}>
          <User size={12} className="order-meta__icon" aria-hidden="true" />
          <span className="order-meta__text">{order.client_name}</span>
          {guest && <span className="order-person__guest">{t('orders.guest')}</span>}
        </span>
        <span
          className={['order-person', order.agent_name ? '' : 'order-person--empty'].filter(Boolean).join(' ')}
          title={`${t('orders.agentLabel')}: ${agent}`}
        >
          <Headset size={12} className="order-meta__icon" aria-hidden="true" />
          <span className="order-meta__text">{agent}</span>
        </span>
      </span>
      <span className="order-card__dates">
        <span className="order-card__date" title={`${t('orders.createdLabel')}: ${formatNumericDateTime(order.created_at)}`}>
          <CalendarPlus size={12} className="order-meta__icon" aria-hidden="true" />
          <span className="order-meta__text">{t('orders.createdLabel')}: {createdText}</span>
        </span>
        <span className="order-card__date" title={`${t('orders.updatedLabel')}: ${formatNumericDateTime(order.updated_at)}`}>
          <Clock size={12} className="order-meta__icon" aria-hidden="true" />
          <span className="order-meta__text">{t('orders.updatedLabel')}: {updatedText}</span>
        </span>
        {hasEstimate && <OrderEstimateMark order={order} now={now} compact />}
        {overdue && <span className="order-card__overdue">{t('orders.overdue')}</span>}
      </span>
    </button>
  )
})
