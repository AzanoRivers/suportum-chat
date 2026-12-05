import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlarmClock, Headset, Mail, Tag, User, Link2, type LucideIcon } from 'lucide-react'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { CopyButton } from '../atoms/CopyButton'
import { ConfirmDialog } from '../molecules/ConfirmDialog'
import { DataList, type DataListItem } from '../molecules/DataList'
import { OrderPriorityMark } from '../molecules/OrderPriorityMark'
import { OrderSourceMark } from '../molecules/OrderSourceMark'
import { OrderProgress } from '../molecules/OrderProgress'
import { OrderStatusBadge } from '../molecules/OrderStatusBadge'
import { OrderEstimateSection, OrderExtraSection, OrderPaymentStateSection } from './OrderExecutionSections'
import { useMinuteClock } from '../hooks/useMinuteClock'
import { useOrderActions } from '../hooks/useOrders'
import { useSamePaymentCount } from '../hooks/useSamePaymentCount'
import { activeElementOf } from '../lib/domScope'
import { fillName, runConfirmAction, type ConfirmOutcome } from '../lib/confirmDialog'
import { formatChatDate } from '../lib/dateFormat'
import {
  extraDetails,
  formatAmount,
  isGuestOrder,
  isOverdue,
  isPaid,
  readAmount,
  readDueAt,
  readExternalText,
  readItems,
  readNotes,
  readPayment,
  readPriority,
  readReference,
  readSource,
  type OrderStatus,
} from '../lib/orderDetails'
import { relativeTime } from '../lib/relativeTime'
import { useAuthStore } from '../store/authStore'
import type { Order } from '../store/orderStore'

type UserRole = 'client' | 'agent' | 'admin'

interface OrderDetailProps {
  order: Order
  role: UserRole
}

const TRANSITIONS: Record<UserRole, Partial<Record<OrderStatus, OrderStatus[]>>> = {
  agent: {
    pending: ['active'],
    active: ['taken'],
    taken: ['completed', 'cancelled'],
  },
  admin: {
    pending: ['active', 'cancelled'],
    active: ['taken', 'cancelled'],
    taken: ['completed', 'cancelled'],
  },
  client: {
    pending: ['cancelled'],
  },
}

const actionKeyForStatus: Partial<Record<OrderStatus, string>> = {
  active: 'orders.actions.markActive',
  taken: 'orders.actions.takeOrder',
  completed: 'orders.actions.complete',
  cancelled: 'orders.actions.cancel',
}

const FACT_ICONS: Partial<Record<string, LucideIcon>> = { client: User, buyer: Mail, externalRef: Link2, agent: Headset, type: Tag }

// Detalle de una orden para los tres roles: cabecera con el acento del estado, linea de progreso, datos clave,
// notas, detalles y acciones al pie. Todo valor de `details` se pinta como texto de React (nunca HTML).
export function OrderDetail({ order, role }: OrderDetailProps) {
  const { t, locale } = useI18n()
  const userId = useAuthStore((s) => s.userId)
  const { updateOrderStatus } = useOrderActions()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [pendingCancel, setPendingCancel] = useState<{ opener: HTMLElement | null } | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const transitions = TRANSITIONS[role][order.status] ?? []
  const reference = readReference(order)
  const priority = readPriority(order.details)
  const amount = readAmount(order.details)
  const notes = readNotes(order.details)
  const dueAt = readDueAt(order.details)
  const now = useMinuteClock()
  const overdue = isOverdue(order, now)
  const source = readSource(order)
  const guest = isGuestOrder(order)
  const payment = readPayment(order.details)
  const items = readItems(order.details)
  const buyerEmail = readExternalText(order.customer_email)
  const paymentId = readExternalText(order.payment_id, 200) ?? payment?.id ?? null
  const externalOrderId = readExternalText(order.external_order_id, 120)
  // El id de pago es texto libre del comercio y no es unico: se pregunta al servidor si se repite (solo ordenes del sitio).
  const samePayment = useSamePaymentCount(order.id, paymentId, source === 'api')
  const extras = extraDetails(order.details, { yes: t('orders.detail.yes'), no: t('orders.detail.no') })

  // Un codigo sin texto propio cae al mensaje generico: nunca se muestra el codigo crudo.
  const errorText = useCallback((code: string): string => {
    const key = `errors.${code}`
    const text = t(key)
    return text === key ? t('errors.INTERNAL_ERROR') : text
  }, [t])

  // Un agent que toma la orden se asigna a si mismo en la misma peticion (el servidor solo lo permite a un agent).
  const runStatus = useCallback((status: OrderStatus): Promise<ConfirmOutcome> => {
    const agentId = status === 'taken' && role === 'agent' && userId ? userId : undefined
    return runConfirmAction(() => updateOrderStatus(order.id, status, agentId))
  }, [role, userId, updateOrderStatus, order.id])

  const apply = async (status: OrderStatus) => {
    setFeedback(null)
    setBusy(true)
    const outcome = await runStatus(status)
    if (!mounted.current) return
    setBusy(false)
    if (!outcome.ok) setFeedback({ type: 'error', message: errorText(outcome.code) })
  }

  const requestCancel = () => {
    setFeedback(null)
    const active = activeElementOf(bodyRef.current)
    setPendingCancel({ opener: active instanceof HTMLElement ? active : null })
  }
  const confirmCancel = useCallback(() => runStatus('cancelled'), [runStatus])
  const closeCancel = useCallback(() => setPendingCancel(null), [])
  const cancelFallbackFocus = useCallback((): HTMLElement | null => bodyRef.current, [])

  const dateValue = (iso: string) => (
    <>
      {formatChatDate(iso, locale)}
      <span className="data-list__hint">{relativeTime(iso, t)}</span>
    </>
  )

  const facts: { id: string; label: string; value: ReactNode; empty?: boolean; warn?: boolean }[] = [
    {
      id: 'client',
      label: t('orders.clientLabel'),
      value: guest
        ? <>{order.client_name}<span className="data-list__hint">{t('orders.guest')}</span></>
        : order.client_name,
    },
    {
      id: 'agent',
      label: t('orders.agentLabel'),
      value: order.agent_name ?? t('orders.unassigned'),
      empty: !order.agent_name,
    },
    { id: 'type', label: t('orders.typeLabel'), value: order.type },
    { id: 'created', label: t('orders.createdLabel'), value: dateValue(order.created_at) },
    { id: 'updated', label: t('orders.updatedLabel'), value: dateValue(order.updated_at) },
  ]
  if (buyerEmail) facts.push({ id: 'buyer', label: t('orders.buyerLabel'), value: buyerEmail })
  const copyFact = (id: string, label: string, value: string, copyLabel: string) => ({
    id,
    label,
    value: (
      <span className="order-detail__copyrow">
        <span className="order-detail__copytext">{value}</span>
        <CopyButton value={value} label={copyLabel} copiedLabel={t('orders.copied')} />
      </span>
    ),
  })
  facts.push(copyFact('reference', t('orders.referenceLabel'), reference, t('orders.copyReference')))
  if (paymentId) facts.push(copyFact('paymentId', t('orders.paymentIdLabel'), paymentId, t('orders.copyPaymentId')))
  if (externalOrderId) facts.push({ id: 'externalOrder', label: t('orders.externalOrderLabel'), value: externalOrderId })
  if (dueAt) {
    facts.push({
      id: 'due',
      label: t('orders.dueLabel'),
      warn: overdue,
      value: (
        <>
          {formatChatDate(dueAt, locale)}
          {overdue && (
            <span className="order-detail__overdue">
              <AlarmClock size={12} aria-hidden="true" />
              {t('orders.overdue')}
            </span>
          )}
        </>
      ),
    })
  }
  const paymentStatusText = payment?.status
    ? (payment.status.toLowerCase() === 'paid' ? t('orders.payment.paid') : payment.status)
    : null
  const paymentItems: DataListItem[] = []
  if (payment?.provider) paymentItems.push({ id: 'provider', label: t('orders.payment.provider'), value: payment.provider })
  if (paymentStatusText) paymentItems.push({ id: 'status', label: t('orders.payment.status'), value: paymentStatusText })
  if (amount) paymentItems.push({ id: 'amount', label: t('orders.amountLabel'), value: formatAmount(amount, locale) })
  const extraItems: DataListItem[] = extras.map((item) => ({ id: item.key, label: item.label, value: item.value }))

  return (
    <div className="order-detail">
      <div className={`order-detail__head status-accent--${order.status}`}>
        <div className="order-detail__top">
          <span className="order-detail__ref" title={reference}>{reference}</span>
          <OrderStatusBadge status={order.status} />
          <OrderPriorityMark priority={priority} />
          <OrderSourceMark source={source} paid={isPaid(order.details)} />
        </div>
        <h2 className="order-detail__title">{order.title}</h2>
        {amount && (
          <span className="order-detail__amount" title={t('orders.amountLabel')}>{formatAmount(amount, locale)}</span>
        )}
      </div>

      <div ref={bodyRef} className="order-detail__body smooth-scroll" tabIndex={-1}>
        <OrderProgress status={order.status} hasAgent={Boolean(order.agent_id)} />

        <section className="order-detail__section">
          <h3 className="order-detail__label">{t('orders.detail.keyData')}</h3>
          <dl className="order-detail__facts">
            {facts.map((fact) => {
              const Icon = FACT_ICONS[fact.id]
              return (
                <div
                  key={fact.id}
                  className={['order-detail__fact', fact.warn ? 'order-detail__fact--warn' : ''].filter(Boolean).join(' ')}
                >
                  <dt className="order-detail__fact-label">
                    {Icon && <Icon size={12} aria-hidden="true" />}
                    {fact.label}
                  </dt>
                  <dd className={['order-detail__fact-value', fact.empty ? 'order-detail__fact-value--empty' : ''].filter(Boolean).join(' ')}>
                    {fact.value}
                  </dd>
                </div>
              )
            })}
          </dl>
          {samePayment > 0 && (
            <p className="order-detail__hint" role="note">
              {t(samePayment === 1 ? 'orders.paymentIdRepeatedOne' : 'orders.paymentIdRepeated').replace('{n}', String(samePayment))}
            </p>
          )}
        </section>

        <OrderEstimateSection order={order} role={role} now={now} />
        <OrderPaymentStateSection order={order} role={role} />

        {paymentItems.length > 0 && (
          <section className="order-detail__section">
            <h3 className="order-detail__label">{t('orders.payment.title')}</h3>
            <DataList items={paymentItems} />
          </section>
        )}

        {items.length > 0 && (
          <section className="order-detail__section">
            <h3 className="order-detail__label">{t('orders.items.title')}</h3>
            <ul className="order-items">
              {items.map((item, index) => (
                <li key={`${item.sku ?? item.name ?? ''}:${index}`} className="order-items__row">
                  <span className="order-items__main">
                    <span className="order-items__name">{item.name ?? item.sku}</span>
                    {item.name && item.sku && <span className="order-items__sku">{item.sku}</span>}
                  </span>
                  <span className="order-items__qty">
                    {item.quantity !== null && `x${item.quantity}`}
                  </span>
                  <span className="order-items__price">
                    {item.unitAmount !== null && formatAmount({ amount: item.unitAmount, currency: amount?.currency ?? null }, locale)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {notes && (
          <section className="order-detail__section">
            <h3 className="order-detail__label">{t('orders.detail.notes')}</h3>
            <p className="order-detail__notes">{notes}</p>
          </section>
        )}

        {extraItems.length > 0 && (
          <section className="order-detail__section">
            <h3 className="order-detail__label">{t('orders.detail.details')}</h3>
            <DataList items={extraItems} />
          </section>
        )}

        <OrderExtraSection order={order} />
      </div>

      {(feedback || transitions.length > 0) && (
        <div className="order-detail__foot">
          {feedback && <FeedbackBanner feedback={feedback} />}
          {transitions.length > 0 && (
            <div className="order-detail__actions">
              {transitions.map((status) => {
                const labelKey = actionKeyForStatus[status]
                if (!labelKey) return null
                const danger = status === 'cancelled'
                return (
                  <button
                    key={status}
                    type="button"
                    disabled={busy}
                    className={['order-detail__btn', danger ? 'order-detail__btn--danger' : 'order-detail__btn--primary'].join(' ')}
                    onClick={() => (danger ? requestCancel() : void apply(status))}
                  >
                    {t(labelKey)}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {pendingCancel && (
        <ConfirmDialog
          title={t('orders.cancel.title')}
          description={fillName(t('orders.cancel.body'), reference, t('orders.cancel.someone'))}
          confirmLabel={t('orders.cancel.confirm')}
          cancelLabel={t('orders.cancel.cancel')}
          busyLabel={t('orders.cancel.busy')}
          errorText={t('orders.cancel.error')}
          tone="danger"
          onConfirm={confirmCancel}
          onClosed={closeCancel}
          returnFocusTo={pendingCancel.opener}
          fallbackFocus={cancelFallbackFocus}
        />
      )}
    </div>
  )
}
