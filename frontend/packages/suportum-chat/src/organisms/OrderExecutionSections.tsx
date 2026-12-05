import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { DataList } from '../molecules/DataList'
import { EstimateInput } from '../molecules/EstimateInput'
import { ExtraDetailsEditor } from '../molecules/ExtraDetailsEditor'
import { OrderEstimateMark } from '../molecules/OrderEstimateMark'
import { PaymentStateMark } from '../molecules/PaymentStateMark'
import { useOrderActions } from '../hooks/useOrders'
import { useOrderPayments } from '../hooks/useOrderPayments'
import { OrderPaymentPanel } from './OrderPaymentPanel'
import { formatChatDate } from '../lib/dateFormat'
import { formatMinor } from '../lib/money'
import { readAmount } from '../lib/orderDetails'
import { orderAmountMinor, paidProgress, showPaymentPanel } from '../lib/orderPaymentFlow'
import {
  PAYMENT_STATES,
  draftFromItems,
  readEstimatedAt,
  readExtraDetails,
  readPaymentState,
  sameExtraDetails,
  validateExtraDraft,
  type ExtraDraftError,
  type ExtraDraftRow,
} from '../lib/orderExecution'
import type { Order } from '../store/orderStore'

type UserRole = 'client' | 'agent' | 'admin'

interface SectionProps {
  order: Order
  role: UserRole
}

// Un codigo sin texto propio cae al mensaje generico: nunca se muestra el codigo crudo.
function useErrorText(): (code: string) => string {
  const { t } = useI18n()
  return useCallback((code: string): string => {
    const key = `errors.${code}`
    const text = t(key)
    return text === key ? t('errors.INTERNAL_ERROR') : text
  }, [t])
}

function useMounted(): { current: boolean } {
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  return mounted
}

/**
 * Entrega estimada: la ven los tres roles; solo agent y admin la editan. Un client sin fecha no ve la seccion.
 */
export function OrderEstimateSection({ order, role, now }: SectionProps & { now: number }) {
  const { t, locale } = useI18n()
  const { patchOrder } = useOrderActions()
  const errorText = useErrorText()
  const mounted = useMounted()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const staff = role !== 'client'
  const iso = readEstimatedAt(order)

  const pick = async (next: string | null) => {
    setFeedback(null)
    setBusy(true)
    const outcome = await patchOrder(order.id, { estimated_at: next })
    if (!mounted.current) return
    setBusy(false)
    if (!outcome.ok) setFeedback({ type: 'error', message: errorText(outcome.code) })
  }

  if (!staff && iso === null) return null
  return (
    <section className="order-detail__section">
      <h3 className="order-detail__label">{t('orders.estimate.label')}</h3>
      <div className="order-estimate-line">
        {iso !== null ? (
          <>
            <span className="order-estimate-line__date">{formatChatDate(iso, locale)}</span>
            <OrderEstimateMark order={order} now={now} />
          </>
        ) : (
          <span className="order-estimate-line__empty">{t('orders.estimate.notSet')}</span>
        )}
      </div>
      {staff && <EstimateInput value={iso} onPick={(next) => { void pick(next) }} disabled={busy} />}
      {feedback && <FeedbackBanner feedback={feedback} />}
    </section>
  )
}

/**
 * Estado de pago interno y pagos de la orden: solo agent y admin (el client nunca lo ve ni lo recibe). Muestra el estado, lo
 * pagado frente al monto de la orden y la lista de pagos. Solo el admin registra pagos, con el panel (los estados que mueven
 * dinero, Anulado y Retenido van todos por el flujo de pago: el endpoint reversa los movimientos al anular).
 */
export function OrderPaymentStateSection({ order, role }: SectionProps) {
  const { t, locale } = useI18n()
  const staff = role !== 'client'
  const payments = useOrderPayments(order.id, order.updated_at, staff)
  const sectionRef = useRef<HTMLElement>(null)
  const [payNotice, setPayNotice] = useState<Feedback | null>(null)
  // El panel desaparece cuando la orden queda pagada: el aviso y el foco viven aqui, que sigue montada.
  const onPaid = useCallback(() => {
    setPayNotice({ type: 'success', message: t('orders.payFlow.done') })
    requestAnimationFrame(() => sectionRef.current?.focus())
  }, [t])
  if (!staff) return null

  const state = readPaymentState(order)
  const amount = readAmount(order.details)
  const orderMinor = orderAmountMinor(amount)
  const list = payments.data
  const paid = list?.total ?? 0
  const progress = paidProgress(paid, orderMinor)
  const currency = amount?.currency ?? list?.currency ?? null

  return (
    <section ref={sectionRef} tabIndex={-1} className="order-detail__section order-detail__section--focus">
      <h3 className="order-detail__label">{t('orders.payState.label')}</h3>
      <div className="order-estimate-line">
        {state !== null ? <PaymentStateMark state={state} /> : <span className="order-estimate-line__empty">{t('orders.payState.none')}</span>}
        <span className="exec-note exec-note--inline">{t('orders.payState.staffOnly')}</span>
      </div>

      {list !== null && (paid > 0 || orderMinor !== null) && (
        <div className="pay-progress">
          <div className="pay-progress__text">
            {orderMinor !== null
              ? t('orders.payFlow.paidOf').replace('{paid}', formatMinor(paid, currency, locale)).replace('{total}', formatMinor(orderMinor, currency, locale))
              : t('orders.payFlow.paidOnly').replace('{paid}', formatMinor(paid, currency, locale))}
          </div>
          {orderMinor !== null && (
            <>
              <div
                className={['pay-progress__bar', progress.over ? 'pay-progress__bar--over' : ''].filter(Boolean).join(' ')}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress.ratio * 100)}
                aria-label={t('orders.payFlow.listTitle')}
              >
                <span className="pay-progress__fill" style={{ '--pay-fill': progress.ratio } as CSSProperties} />
              </div>
              {progress.remaining > 0 && (
                <div className="exec-note">{t('orders.payFlow.remaining').replace('{n}', formatMinor(progress.remaining, currency, locale))}</div>
              )}
              {progress.over && (
                <div className="exec-note">{t('orders.payFlow.over').replace('{n}', formatMinor(paid - (orderMinor ?? 0), currency, locale))}</div>
              )}
            </>
          )}
        </div>
      )}

      {payments.failed && list === null && <p className="exec-note">{t('orders.payFlow.listError')}</p>}
      {list !== null && (
        list.payments.length > 0 ? (
          <ul className="pay-list" aria-label={t('orders.payFlow.listTitle')}>
            {list.payments.map((p) => {
              const known = PAYMENT_STATES.find((s) => s === p.state)
              return (
                <li key={p.id} className="pay-list__row">
                  <span className="pay-list__main">
                    {known ? <PaymentStateMark state={known} /> : <span className="pay-list__state">{p.state}</span>}
                    {p.amount !== null && <span className="pay-list__amount">{formatMinor(p.amount, p.currency ?? currency, locale)}</span>}
                  </span>
                  <span className="pay-list__meta">{formatChatDate(p.createdAt, locale)}</span>
                  {p.note !== null && <span className="pay-list__note">{p.note}</span>}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="exec-note">{t('orders.payFlow.noPayments')}</p>
        )
      )}

      {payNotice && <FeedbackBanner feedback={payNotice} effect="none" />}
      {showPaymentPanel(role, order.status) && (
        // Hasta saber lo ya pagado el panel no se monta: prefijaria el monto completo aunque haya pagos parciales.
        list === null && !payments.failed
          ? <p className="exec-note" role="status">{t('common.loading')}</p>
          : <OrderPaymentPanel order={order} paidSoFar={paid} lockedCurrency={paid > 0 ? (list?.currency ?? currency) : null} onPaid={onPaid} />
      )}
    </section>
  )
}

/**
 * Detalles adicionales: pares etiqueta y valor como texto. Los ven y editan el client (sus ordenes), el agent y el admin,
 * siempre. Se muestran aparte de los datos de la orden (`details`, bloqueados en las ordenes del sitio).
 */
export function OrderExtraSection({ order }: { order: Order }) {
  const { t } = useI18n()
  const { patchOrder } = useOrderActions()
  const errorText = useErrorText()
  const mounted = useMounted()
  const items = readExtraDetails(order.extra_details)
  const [editing, setEditing] = useState(false)
  const [rows, setRows] = useState<ExtraDraftRow[]>([])
  const [error, setError] = useState<{ error: ExtraDraftError; row: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  const start = () => {
    setRows(draftFromItems(items))
    setError(null)
    setFeedback(null)
    setEditing(true)
  }
  const cancel = () => {
    setEditing(false)
    setError(null)
    setFeedback(null)
  }

  const save = async () => {
    const result = validateExtraDraft(rows)
    if (!result.ok) {
      setError({ error: result.error, row: result.row })
      return
    }
    setError(null)
    if (sameExtraDetails(result.items, items)) {
      setEditing(false)
      return
    }
    setFeedback(null)
    setBusy(true)
    const outcome = await patchOrder(order.id, { extra_details: result.items })
    if (!mounted.current) return
    setBusy(false)
    if (outcome.ok) setEditing(false)
    else setFeedback({ type: 'error', message: errorText(outcome.code) })
  }

  return (
    <section className="order-detail__section">
      <div className="order-detail__label-row">
        <h3 className="order-detail__label">{t('orders.extra.title')}</h3>
        {!editing && (
          <button type="button" className="estimate-btn" onClick={start}>{t('orders.extra.edit')}</button>
        )}
      </div>
      {editing ? (
        <>
          <p className="exec-note">{t('orders.extra.hint')}</p>
          <ExtraDetailsEditor rows={rows} onChange={setRows} error={error} disabled={busy} />
          {feedback && <FeedbackBanner feedback={feedback} />}
          <div className="extra-editor__actions">
            <button type="button" className="estimate-btn estimate-btn--ghost" disabled={busy} onClick={cancel}>
              {t('orders.extra.cancel')}
            </button>
            <button type="button" className="estimate-btn estimate-btn--primary" disabled={busy} onClick={() => { void save() }}>
              {busy ? t('orders.extra.saving') : t('orders.extra.save')}
            </button>
          </div>
        </>
      ) : items.length > 0 ? (
        <DataList items={items.map((item, i) => ({ id: `${i}:${item.label}`, label: item.label, value: item.value === '' ? '-' : item.value }))} />
      ) : (
        <p className="exec-note">{t('orders.extra.empty')}</p>
      )}
    </section>
  )
}
