import { useCallback, useMemo, useRef, useState } from 'react'
import { UserRound } from 'lucide-react'
import { WalletAccounts } from './WalletAccounts'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { CurrencySelect } from '../molecules/CurrencySelect'
import { ConfirmDialog } from '../molecules/ConfirmDialog'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { SettingsFrame } from '../molecules/SettingsFrame'
import { SettingsSection } from '../molecules/SettingsSection'
import { sendTransfer } from '../hooks/useWallet'
import { activeElementOf } from '../lib/domScope'
import type { ConfirmOutcome } from '../lib/confirmDialog'
import { formatMinor, normalizeCurrency } from '../lib/money'
import { initialCurrency } from '../lib/currency'
import { useProjectCurrency } from '../hooks/useProjectCurrency'
import { newIdempotencyKey } from '../lib/orderPaymentFlow'
import {
  TRANSFER_CONCEPT_MAX,
  TRANSFER_OPERATIONS,
  buildTransfer,
  operationNeedsAccount,
  sourceBalances,
  transferErrorKey,
  transferValidationKey,
  type TransferOperation,
  type TransferRequest,
} from '../lib/walletTransfer'
import { balanceIn, freshViewedAccount, type WalletAccount } from '../lib/walletQuery'
import { fillTemplate } from '../lib/template'
import { useAuthStore } from '../store/authStore'
import { useWalletStore } from '../store/walletStore'

interface WalletSendProps {
  /** Se llama tras una operacion confirmada (la app vuelve al wallet). */
  onDone: () => void
}

interface Pending {
  request: TransferRequest
  accountName: string
  key: string
  opener: HTMLElement | null
}

// "Gestionar saldo" (solo admin): recargar (suma a la propia cuenta), enviar (del admin a otra cuenta) o retirar (de otra cuenta
// al admin). Monto, moneda y concepto obligatorio. Enviar y retirar validan el saldo de ESA moneda antes de enviar (el servidor
// decide igual con 409). Antes de enviar se muestra un resumen en un dialogo de confirmacion. Cada operacion lleva su
// Idempotency-Key (un reintento dentro del mismo dialogo la reutiliza). El monto se convierte a unidades menores sin floats.
export function WalletSend({ onDone }: WalletSendProps) {
  const { t, locale } = useI18n()
  const rootRef = useRef<HTMLDivElement>(null)
  const { defaultCurrency, supported } = useProjectCurrency()
  const adminId = useAuthStore((s) => s.userId)
  const ownBalances = useWalletStore((s) => s.balances)
  const ownLoaded = useWalletStore((s) => s.balancesLoaded)
  const accounts = useWalletStore((s) => s.accounts)
  const [operation, setOperation] = useState<TransferOperation>('topup')
  const [picked, setPicked] = useState<WalletAccount | null>(null)
  // La copia elegida se pone al dia con la lista (saldos nuevos tras un evento) sin perderse si una busqueda no la trae.
  const account = useMemo(() => freshViewedAccount(picked, accounts), [picked, accounts])
  const [picking, setPicking] = useState(false)
  const [amountText, setAmountText] = useState('')
  // null = la moneda por defecto del chat (aunque llegue despues de montar); al elegir una, esa manda.
  const [chosenCurrency, setChosenCurrency] = useState<string | null>(null)
  const currencyText = chosenCurrency ?? initialCurrency(defaultCurrency, supported)
  const [concept, setConcept] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [failCode, setFailCode] = useState<string | null>(null)
  // La operacion se confirmo: al cerrarse el dialogo la app vuelve al wallet (un ref evita leer un estado viejo).
  const sent = useRef(false)

  const needsAccount = operationNeedsAccount(operation)
  const currency = normalizeCurrency(currencyText)
  const source = sourceBalances(operation, ownLoaded ? ownBalances : undefined, account?.balances)
  const operationOptions = TRANSFER_OPERATIONS.map((value) => ({ value, label: t(`wallet.send.operations.${value}`) }))

  const review = () => {
    setFeedback(null)
    const built = buildTransfer({
      operation,
      userId: account?.id ?? null,
      adminId,
      amountText,
      currencyText,
      concept,
      supported,
      ownBalances: ownLoaded ? ownBalances : undefined,
      accountBalances: account?.balances,
    })
    if (!built.ok) {
      setError(t(transferValidationKey(built.error, operation)))
      return
    }
    setError(null)
    setFailCode(null)
    const active = activeElementOf(rootRef.current)
    setPending({
      request: built.request,
      accountName: account?.name ?? '',
      key: newIdempotencyKey(),
      opener: active instanceof HTMLElement ? active : null,
    })
  }

  const confirm = useCallback(async (): Promise<ConfirmOutcome> => {
    if (!pending) return { ok: false, code: 'INTERNAL_ERROR' }
    const outcome = await sendTransfer(pending.request, pending.key)
    if (outcome.ok) {
      sent.current = true
      setAmountText('')
      setConcept('')
      setFeedback({ type: 'success', message: t(`wallet.send.done.${pending.request.operation}`) })
    } else {
      setFailCode(outcome.code)
    }
    return outcome
  }, [pending, t])

  const closed = useCallback(() => {
    setPending(null)
    if (sent.current) {
      sent.current = false
      onDone()
    }
  }, [onDone])

  const fallbackFocus = useCallback((): HTMLElement | null => rootRef.current, [])

  const summary = pending
    ? fillTemplate(t(`wallet.send.confirmBody.${pending.request.operation}`), {
        amount: formatMinor(pending.request.amount, pending.request.currency, locale),
        name: pending.accountName,
        concept: pending.request.concept,
      })
    : ''

  const hintKey = operation === 'send' ? 'wallet.send.ownBalanceIn' : 'wallet.send.balanceIn'
  const showHint = source !== undefined && currency !== null && (operation === 'send' || account !== null)

  return (
    <SettingsFrame title={t('wallet.send.title')}>
      <div ref={rootRef} tabIndex={-1} className="wallet-send">
        <SettingsSection title={t('wallet.send.section')} icon={UserRound}>
          <div className="wallet-send__field">
            <span className="pay-field__label">{t('wallet.send.type')}</span>
            <SegmentedControl<TransferOperation>
              label={t('wallet.send.type')}
              options={operationOptions}
              value={operation}
              onChange={(value) => { setOperation(value); setError(null); setFeedback(null) }}
            />
            <span className="pay-field__hint">{t(`wallet.send.help.${operation}`)}</span>
          </div>

          {needsAccount && (
            <div className="wallet-send__field">
              <span className="pay-field__label">{t('wallet.send.account')}</span>
              {picking ? (
                <div className="wallet-send__picker">
                  <WalletAccounts
                    excludeId={adminId}
                    onSelect={(a) => { setPicked(a); setPicking(false); setError(null) }}
                  />
                </div>
              ) : (
                <div className="wallet-send__chosen">
                  <span className={account ? 'wallet-send__name' : 'wallet-send__name wallet-send__name--empty'}>
                    {account ? account.name : t('wallet.send.pick')}
                  </span>
                  <button type="button" className="estimate-btn" onClick={() => setPicking(true)}>
                    {account ? t('wallet.send.change') : t('wallet.send.pick')}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="pay-panel__fields">
            <label className="pay-field">
              <span className="pay-field__label">{t('wallet.send.amount')}</span>
              <span className="pay-field__box">
                <span className="pay-field__prefix" aria-hidden="true">{currency ?? ''}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  className="field-input pay-field__input"
                  value={amountText}
                  onChange={(e) => { setAmountText(e.target.value); setError(null) }}
                />
              </span>
            </label>
            <label className="pay-field pay-field--currency">
              <span className="pay-field__label">{t('wallet.send.currency')}</span>
              <CurrencySelect
                value={currencyText}
                supported={supported}
                onChange={(code) => { setChosenCurrency(code); setError(null) }}
              />
              {showHint && source !== undefined && currency !== null && (
                <span className="pay-field__hint">
                  {fillTemplate(t(hintKey), {
                    currency,
                    amount: formatMinor(balanceIn(source, currency), currency, locale),
                  })}
                </span>
              )}
            </label>
          </div>

          <label className="pay-field">
            <span className="pay-field__label">{t('wallet.send.concept')}</span>
            <input
              type="text"
              autoComplete="off"
              maxLength={TRANSFER_CONCEPT_MAX}
              className="field-input pay-field__input"
              value={concept}
              onChange={(e) => { setConcept(e.target.value); setError(null) }}
            />
            <span className="extra-counter">{concept.length}/{TRANSFER_CONCEPT_MAX}</span>
            <span className="pay-field__hint">{t('wallet.send.conceptHint')}</span>
          </label>

          <p className="pay-panel__error" role="alert">{error ?? ''}</p>
          <button type="button" className="estimate-btn estimate-btn--primary wallet-send__submit" onClick={review}>
            {t('wallet.send.submit')}
          </button>
          {feedback && <FeedbackBanner feedback={feedback} effect="none" />}
        </SettingsSection>
      </div>

      {pending && (
        <ConfirmDialog
          title={t(`wallet.send.confirmTitle.${pending.request.operation}`)}
          description={summary}
          confirmLabel={t('wallet.send.confirm')}
          cancelLabel={t('wallet.send.cancel')}
          busyLabel={t('wallet.send.busy')}
          errorText={t(`wallet.send.errors.${transferErrorKey(failCode, pending.request.operation)}`)}
          tone="warning"
          onConfirm={confirm}
          onClosed={closed}
          returnFocusTo={pending.opener}
          fallbackFocus={fallbackFocus}
        />
      )}
    </SettingsFrame>
  )
}
