import { useCallback, useRef, useState } from 'react'
import { UserRound } from 'lucide-react'
import { WalletAccounts } from './WalletAccounts'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { ChoiceGroup } from '../molecules/ChoiceGroup'
import { ConfirmDialog } from '../molecules/ConfirmDialog'
import { SettingsFrame } from '../molecules/SettingsFrame'
import { SettingsSection } from '../molecules/SettingsSection'
import { sendTransfer } from '../hooks/useWallet'
import { activeElementOf } from '../lib/domScope'
import type { ConfirmOutcome } from '../lib/confirmDialog'
import { formatMinor, normalizeCurrency } from '../lib/money'
import { newIdempotencyKey } from '../lib/orderPaymentFlow'
import {
  TRANSFER_CONCEPT_MAX,
  buildTransfer,
  defaultTransferCurrency,
  type TransferRequest,
} from '../lib/walletTransfer'
import type { WalletAccount, WalletKind } from '../lib/walletQuery'
import { useWalletStore } from '../store/walletStore'
import { fillTemplate } from '../lib/template'

interface WalletSendProps {
  /** Se llama tras un envio confirmado (la app vuelve al wallet). */
  onDone: () => void
}

interface Pending {
  request: TransferRequest
  accountName: string
  key: string
  opener: HTMLElement | null
}

// "Enviar dinero" (solo admin): cuenta destino, tipo (Activo suma, Pasivo resta), monto, moneda y concepto obligatorio. Antes
// de enviar se muestra un resumen en un dialogo de confirmacion. Cada envio lleva su Idempotency-Key (un reintento dentro del
// mismo dialogo la reutiliza). El monto se convierte a unidades menores sin floats (lib/money.ts).
export function WalletSend({ onDone }: WalletSendProps) {
  const { t, locale } = useI18n()
  const rootRef = useRef<HTMLDivElement>(null)
  const ownBalances = useWalletStore((s) => s.balances)
  const [account, setAccount] = useState<WalletAccount | null>(null)
  const [picking, setPicking] = useState(false)
  const [kind, setKind] = useState<WalletKind>('asset')
  const [amountText, setAmountText] = useState('')
  const [currencyText, setCurrencyText] = useState(() => defaultTransferCurrency(ownBalances.map((b) => b.currency)))
  const [concept, setConcept] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  // El envio se confirmo: al cerrarse el dialogo la app vuelve al wallet (un ref evita leer un estado viejo).
  const sent = useRef(false)

  const kindOptions: { value: WalletKind; label: string }[] = [
    { value: 'asset', label: t('wallet.send.asset') },
    { value: 'liability', label: t('wallet.send.liability') },
  ]

  const review = () => {
    setFeedback(null)
    const built = buildTransfer({ userId: account?.id ?? null, kind, amountText, currencyText, concept })
    if (!built.ok) {
      const key = built.error === 'accountRequired' || built.error === 'conceptRequired' || built.error === 'conceptTooLong'
        ? `wallet.send.errors.${built.error}`
        : `money.errors.${built.error}`
      setError(t(key))
      return
    }
    setError(null)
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
      setFeedback({ type: 'success', message: t('wallet.send.done') })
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
    ? fillTemplate(t('wallet.send.confirmBody'), {
        kind: t(pending.request.kind === 'asset' ? 'wallet.kind.asset' : 'wallet.kind.liability'),
        amount: formatMinor(pending.request.amount, pending.request.currency, locale),
        name: pending.accountName,
        concept: pending.request.concept,
      })
    : ''
  const currency = normalizeCurrency(currencyText)

  return (
    <SettingsFrame title={t('wallet.send.title')}>
      <div ref={rootRef} tabIndex={-1} className="wallet-send">
        <SettingsSection title={t('wallet.send.section')} icon={UserRound}>
          <div className="wallet-send__field">
            <span className="pay-field__label">{t('wallet.send.account')}</span>
            {picking ? (
              <div className="wallet-send__picker">
                <WalletAccounts onSelect={(a) => { setAccount(a); setPicking(false); setError(null) }} />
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

          <div className="wallet-send__field">
            <span className="pay-field__label">{t('wallet.send.type')}</span>
            <ChoiceGroup<WalletKind>
              label={t('wallet.send.type')}
              name="wallet-send-kind"
              options={kindOptions}
              value={kind}
              onChange={setKind}
            />
          </div>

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
              <input
                type="text"
                autoComplete="off"
                maxLength={3}
                className="field-input pay-field__input pay-field__input--code"
                value={currencyText}
                onChange={(e) => { setCurrencyText(e.target.value.toUpperCase()); setError(null) }}
              />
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
          title={t('wallet.send.confirmTitle')}
          description={summary}
          confirmLabel={t('wallet.send.confirm')}
          cancelLabel={t('wallet.send.cancel')}
          busyLabel={t('wallet.send.busy')}
          errorText={t('wallet.send.error')}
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
