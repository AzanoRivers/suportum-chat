import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { ChoiceGroup } from '../molecules/ChoiceGroup'
import { CurrencySelect } from '../molecules/CurrencySelect'
import { ConfirmDialog } from '../molecules/ConfirmDialog'
import { recordOrderPayment } from '../hooks/useOrderPayments'
import { activeElementOf } from '../lib/domScope'
import type { ConfirmOutcome } from '../lib/confirmDialog'
import { formatMinor, minorToDecimalString, normalizeCurrency } from '../lib/money'
import { initialCurrency } from '../lib/currency'
import { useProjectCurrency } from '../hooks/useProjectCurrency'
import { fillTemplate } from '../lib/template'
import { readAmount } from '../lib/orderDetails'
import {
  ALL_PAY_CHOICES,
  PAYMENT_NOTE_MAX,
  buildPayRequest,
  choiceBlock,
  isMoneyChoice,
  newIdempotencyKey,
  orderAmountMinor,
  payPrefill,
  paySummary,
  type PayChoice,
  type PayRequest,
} from '../lib/orderPaymentFlow'
import type { Order } from '../store/orderStore'

interface OrderPaymentPanelProps {
  order: Order
  /** Lo que ya se pago (unidades menores), para prefijar el monto con lo que falta. */
  paidSoFar: number
  /**
   * Moneda de los pagos vigentes, si los hay: el selector queda fijo en ella (una orden pagada en una moneda no recibe pagos en
   * otra mientras tenga pagos vigentes; el servidor tambien lo impone). Null: la moneda se puede elegir.
   */
  lockedCurrency?: string | null
  /** Un pago quedo registrado: el aviso y el foco los maneja quien monta el panel (el panel desaparece si la orden se cierra). */
  onPaid: () => void
}

interface Pending {
  request: PayRequest
  completeFirst: boolean
  choice: PayChoice
  key: string
  opener: HTMLElement | null
}

// Panel de pago de la orden (solo admin): elegir la accion, el monto con su moneda, una nota, y ver quien recibe y quien paga
// antes de confirmar. Anulado y Retenido solo piden confirmacion. Nada se envia sin pasar por el dialogo de confirmacion, y cada
// envio lleva su Idempotency-Key (un reintento dentro del mismo dialogo la reutiliza).
export function OrderPaymentPanel({ order, paidSoFar, lockedCurrency = null, onPaid }: OrderPaymentPanelProps) {
  const { t, locale } = useI18n()
  const rootRef = useRef<HTMLDivElement>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const amount = readAmount(order.details)
  const orderMinor = orderAmountMinor(amount)
  const orderCurrency = amount?.currency ?? null
  const summary = paySummary(order)
  const hasAgent = Boolean(order.agent_id)

  const [choice, setChoice] = useState<PayChoice>('paid')
  const [amountText, setAmountText] = useState('')
  const { defaultCurrency, supported } = useProjectCurrency()
  // Moneda del pago: la fija de los pagos vigentes, si no la elegida, si no la de la orden, si no la por defecto del chat.
  const [chosenCurrency, setChosenCurrency] = useState<string | null>(null)
  const currencyText = lockedCurrency ?? chosenCurrency ?? orderCurrency ?? initialCurrency(defaultCurrency, supported)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)

  const currencyForAmount = normalizeCurrency(currencyText) ?? orderCurrency
  // El usuario toco el monto: desde ahi el campo es suyo y ya no se vuelve a prefijar.
  const touched = useRef(false)

  const prefillText = (next: PayChoice): string => {
    const prefill = payPrefill(next, orderMinor, paidSoFar)
    return prefill !== null ? minorToDecimalString(prefill, currencyForAmount) : ''
  }

  // Al elegir una opcion que paga todo, el monto se prefija con lo que falta (o el monto de la orden); las demas lo dejan vacio.
  const pick = (next: PayChoice) => {
    setChoice(next)
    setError(null)
    touched.current = false
    setAmountText(prefillText(next))
  }

  // Prefijo inicial y reajuste si lo pagado cambia (un pago en vivo) mientras el usuario no haya tocado el monto.
  useEffect(() => {
    if (touched.current) return
    setAmountText(prefillText(choice))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paidSoFar, orderMinor, currencyForAmount, choice])

  const block = choiceBlock(choice, { status: order.status, hasAgent })
  const money = isMoneyChoice(choice)

  const options: { value: PayChoice; label: string }[] = ALL_PAY_CHOICES.map((value) => ({
    value,
    label: value === 'settled' ? t('orders.status.settled') : t(`orders.payState.${value}`),
  }))

  const submit = () => {
    const built = buildPayRequest(choice, { amountText, currencyText, note }, order.status)
    if (!built.ok) {
      setError(t(`money.errors.${built.error}`))
      return
    }
    setError(null)
    const active = activeElementOf(rootRef.current)
    setPending({
      request: built.request,
      completeFirst: built.completeFirst,
      choice,
      key: newIdempotencyKey(),
      opener: active instanceof HTMLElement ? active : null,
    })
  }

  const confirm = useCallback(async (): Promise<ConfirmOutcome> => {
    if (!pending) return { ok: false, code: 'INTERNAL_ERROR' }
    return recordOrderPayment(order.id, pending.request, pending.completeFirst, pending.key)
  }, [pending, order.id])

  const closed = useCallback(() => {
    // El dialogo termino su salida: si el pago quedo registrado el panel se limpia (la orden ya cambio de estado).
    setPending(null)
  }, [])

  // Un pago confirmado: aviso y limpieza (se detecta porque el dialogo cierra tras exito, no tras cancelar).
  const wrappedConfirm = useCallback(async (): Promise<ConfirmOutcome> => {
    const outcome = await confirm()
    if (outcome.ok) {
      onPaid()
      if (mounted.current) {
        setNote('')
        touched.current = true
        setAmountText('')
        setError(null)
      }
    }
    return outcome
  }, [confirm, onPaid])

  const fallbackFocus = useCallback((): HTMLElement | null => rootRef.current, [])

  const amountFormatted = pending?.request.amount !== undefined
    ? formatMinor(pending.request.amount, pending.request.currency ?? currencyForAmount, locale)
    : ''
  const agentName = summary.receiver !== null && summary.receiver !== '' ? summary.receiver : t('orders.payFlow.agentFallback')
  const clientName = summary.payer ?? ''

  let dialog: { title: string; body: string; tone: 'danger' | 'warning' } | null = null
  if (pending) {
    if (pending.choice === 'voided') {
      dialog = { title: t('orders.payFlow.voidTitle'), body: t('orders.payFlow.voidBody'), tone: 'danger' }
    } else if (pending.choice === 'held') {
      dialog = { title: t('orders.payFlow.holdTitle'), body: t('orders.payFlow.holdBody'), tone: 'warning' }
    } else {
      const template = summary.payer === null ? 'orders.payFlow.confirmBodyGuest' : 'orders.payFlow.confirmBody'
      dialog = {
        title: t('orders.payFlow.confirmTitle'),
        body: fillTemplate(t(template), { amount: amountFormatted, agent: agentName, client: clientName }),
        tone: 'warning',
      }
    }
  }

  const submitLabel = choice === 'voided' ? t('orders.payFlow.submitVoid') : choice === 'held' ? t('orders.payFlow.submitHold') : t('orders.payFlow.submit')
  const blockText = block === 'noAgent' ? t('orders.payFlow.noAgent') : block === 'needsTaken' ? t('orders.payFlow.needsTaken') : ''
  const note2 = choice === 'settled'
    ? t(order.status === 'taken' ? 'orders.payFlow.completeFirstNote' : 'orders.payFlow.settledNote')
    : choice === 'overpaid'
      ? t('orders.payFlow.overpaidNote')
      : ''

  return (
    <div ref={rootRef} className="pay-panel" tabIndex={-1}>
      <p className="exec-note">{t('orders.payFlow.hint')}</p>
      <ChoiceGroup<PayChoice>
        label={t('orders.payFlow.action')}
        name={`pay-choice-${order.id}`}
        options={options}
        value={choice}
        onChange={pick}
      />
      {note2 !== '' && <p className="exec-note">{note2}</p>}

      {money && (
        <div className="pay-panel__fields">
          <label className="pay-field">
            <span className="pay-field__label">{t('orders.payFlow.amountLabel')}</span>
            <span className="pay-field__box">
              <span className="pay-field__prefix" aria-hidden="true">{currencyForAmount ?? ''}</span>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="field-input pay-field__input"
                value={amountText}
                aria-invalid={error !== null ? 'true' : 'false'}
                onChange={(e) => { touched.current = true; setAmountText(e.target.value); setError(null) }}
              />
            </span>
            {orderMinor !== null && (
              <span className="pay-field__hint">
                {fillTemplate(t('orders.payFlow.orderAmount'), { amount: formatMinor(orderMinor, orderCurrency, locale) })}
              </span>
            )}
          </label>
          <label className="pay-field pay-field--currency">
            <span className="pay-field__label">{t('orders.payFlow.currencyLabel')}</span>
            <CurrencySelect
              value={currencyText}
              supported={supported}
              disabled={lockedCurrency !== null}
              onChange={(code) => { setChosenCurrency(code); setError(null) }}
            />
            <span className="pay-field__hint">
              {t(lockedCurrency !== null ? 'orders.payFlow.currencyLocked' : 'orders.payFlow.currencyHint')}
            </span>
          </label>
        </div>
      )}

      <label className="pay-field">
        <span className="pay-field__label">{t('orders.payFlow.noteLabel')}</span>
        <input
          type="text"
          autoComplete="off"
          maxLength={PAYMENT_NOTE_MAX}
          className="field-input pay-field__input"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>

      {money && (
        <dl className="pay-summary">
          <div className="pay-summary__row">
            <dt>{t('orders.payFlow.receives')}</dt>
            <dd className={summary.receiver === null ? 'pay-summary__empty' : ''}>
              {summary.receiver === null ? t('orders.unassigned') : agentName}
            </dd>
          </div>
          <div className="pay-summary__row">
            <dt>{t('orders.payFlow.pays')}</dt>
            <dd className={summary.payer === null ? 'pay-summary__empty' : ''}>
              {summary.payer === null ? t('orders.payFlow.guest') : clientName}
            </dd>
          </div>
        </dl>
      )}

      <p className="pay-panel__error" role="alert">{error ?? ''}</p>
      {blockText !== '' && <p className="exec-note pay-panel__block" role="status">{blockText}</p>}

      <button
        type="button"
        className={['estimate-btn', choice === 'voided' ? 'estimate-btn--danger' : 'estimate-btn--primary'].join(' ')}
        disabled={block !== null}
        onClick={submit}
      >
        {submitLabel}
      </button>

      {pending && dialog && (
        <ConfirmDialog
          title={dialog.title}
          description={dialog.body}
          confirmLabel={t('orders.payFlow.confirm')}
          cancelLabel={t('orders.payFlow.cancel')}
          busyLabel={t('orders.payFlow.busy')}
          errorText={t('orders.payFlow.error')}
          tone={dialog.tone}
          onConfirm={wrappedConfirm}
          onClosed={closed}
          returnFocusTo={pending.opener}
          fallbackFocus={fallbackFocus}
        />
      )}
    </div>
  )
}
