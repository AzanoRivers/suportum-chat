import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link2 } from 'lucide-react'
import { useI18n } from '../i18n'
import { GlitchText } from '../atoms/GlitchText'
import { Spinner } from '../atoms/Spinner'
import { useClaimOrder } from '../hooks/useClaimOrder'
import { useAuthStore } from '../store/authStore'
import { useModalLockStore } from '../store/modalLockStore'
import { useSessionNoticeStore } from '../store/sessionNoticeStore'
import { apiClient } from '../lib/api'
import { activeElementOf } from '../lib/domScope'
import { GLITCH_OUT_MS } from '../lib/exitPhase'
import { isNoticeBlocking } from '../lib/sessionExpiry'
import {
  claimFailureKey, MAX_PAYMENT_ID_CHARS, MAX_REFERENCE_CHARS, normalizeReference, retryAfterMinutes, validateClaim,
  type ClaimField,
} from '../lib/orderClaim'

interface OrderClaimDialogProps {
  /** La compra se vinculo: quien lo monto muestra el aviso y vuelve a pedir la lista. El dialogo se cierra solo. */
  onClaimed: () => void
  /** El dialogo ya termino su salida: quien lo monto lo desmonta (y con el, lo escrito). */
  onClosed: () => void
  /** Elemento al que vuelve el foco al cerrar (el boton "Vincular una compra"). */
  returnFocusTo?: HTMLElement | null
}

const OUT_SLACK_MS = 30
const BODY_VARS = { '--glitch-out-ms': `${GLITCH_OUT_MS}ms`, '--glitch-shift': 0.6 } as CSSProperties
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled)'

// Dialogo para que el comprador vincule su compra con su cuenta usando los datos de su comprobante (referencia e id de pago).
// Mismo lenguaje visual que ConfirmDialog (dialog.css): cubre el cuerpo del widget, deja el resto inerte, atrapa el foco y
// Escape cierra. La referencia y el id de pago viven SOLO en el estado local: no van a ningun store ni almacenamiento, y se
// descartan al desmontar. Cualquier fallo de datos muestra el mismo mensaje generico (no se dice que parte no coincide).
export function OrderClaimDialog({ onClaimed, onClosed, returnFocusTo }: OrderClaimDialogProps) {
  const { t } = useI18n()
  const uid = useId()
  const userId = useAuthStore((s) => s.userId)
  const claim = useClaimOrder()
  const [reference, setReference] = useState('')
  const [paymentId, setPaymentId] = useState('')
  const [email, setEmail] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [invalid, setInvalid] = useState<ClaimField | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [mounted, setMounted] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const referenceRef = useRef<HTMLInputElement>(null)
  const paymentRef = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  const noticeBlocking = useSessionNoticeStore((s) => isNoticeBlocking(s.phase))

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  useLayoutEffect(() => {
    setContainer(anchorRef.current?.closest<HTMLElement>('.widget-shell__body') ?? null)
    setMounted(true)
  }, [])

  useEffect(() => {
    const { acquire, release } = useModalLockStore.getState()
    acquire()
    return release
  }, [])

  // Foco inicial en la referencia.
  useEffect(() => {
    if (mounted) referenceRef.current?.focus()
  }, [mounted])

  // Correo de la cuenta (solo lectura): el comprador ve con cual debe coincidir la compra. Si no llega, queda el guion.
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    apiClient
      .get<{ user?: { email?: string } }>(`/api/v1/users/${userId}`)
      .then((res) => { if (!cancelled && typeof res.user?.email === 'string') setEmail(res.user.email) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [userId])

  // Foco de vuelta al abrir: se espera un frame porque el widget sigue inerte hasta liberar el bloqueo.
  const returnRef = useRef(returnFocusTo)
  returnRef.current = returnFocusTo
  const exitedRef = useRef(false)
  useEffect(() => () => {
    if (!exitedRef.current) return
    requestAnimationFrame(() => {
      const target = returnRef.current
      if (target && target.isConnected) target.focus({ preventScroll: true })
    })
  }, [])

  const leave = useCallback(() => setLeaving(true), [])
  useEffect(() => {
    if (!leaving) return
    exitedRef.current = true
    const timer = setTimeout(onClosed, GLITCH_OUT_MS + OUT_SLACK_MS)
    return () => clearTimeout(timer)
  }, [leaving, onClosed])

  // Si se pierde la sesion con el dialogo abierto, el aviso de sesion tiene prioridad: este se retira.
  useEffect(() => {
    if (noticeBlocking && !leaving) leave()
  }, [noticeBlocking, leaving, leave])

  const cancel = useCallback(() => {
    if (!sending) leave()
  }, [sending, leave])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (sending || leaving) return
    const input = validateClaim(reference, paymentId)
    if (!input.ok) {
      setInvalid(input.field)
      setFailure(null)
      const target = input.field === 'reference' ? referenceRef.current : paymentRef.current
      target?.focus()
      return
    }
    setInvalid(null)
    setFailure(null)
    setSending(true)
    const result = await claim(input.reference, input.paymentId)
    if (!alive.current) return
    setSending(false)
    if (result.ok) {
      onClaimed()
      leave()
      return
    }
    const minutes = result.kind === 'rateLimited' ? retryAfterMinutes(result.retryAfterSeconds) : null
    const text = t(claimFailureKey(result.kind, minutes))
    setFailure(minutes === null ? text : text.replace('{n}', String(minutes)))
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      cancel()
      return
    }
    if (e.key !== 'Tab') return
    // Foco atrapado: Tab y Shift+Tab dan la vuelta entre los campos y botones habilitados.
    const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    if (items.length === 0) {
      e.preventDefault()
      dialogRef.current?.focus()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const active = activeElementOf(dialogRef.current)
    if (e.shiftKey && (active === first || active === dialogRef.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (active === last || active === dialogRef.current)) {
      e.preventDefault()
      first.focus()
    }
  }

  const titleId = `${uid}-title`
  const bodyId = `${uid}-body`
  const refId = `${uid}-reference`
  const payId = `${uid}-payment`
  const emailLabelId = `${uid}-email-label`
  const tree = (
    <div
      className={`dialog-overlay ${leaving ? 'suportum-glitch-out' : 'suportum-glitch-in'}`}
      style={BODY_VARS}
      aria-hidden={leaving ? true : undefined}
    >
      <div
        ref={dialogRef}
        className="dialog dialog--claim"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        aria-busy={sending ? true : undefined}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <Link2 size={30} strokeWidth={1.5} className="dialog__icon" aria-hidden="true" />
        <h2 id={titleId} className="dialog__heading">
          <GlitchText className="dialog__title">{t('orders.claim.title')}</GlitchText>
        </h2>
        <p id={bodyId} className="dialog__body">{t('orders.claim.body')}</p>

        <form className="claim-form" onSubmit={(e) => { void submit(e) }} noValidate>
          <div className="claim-field">
            <label className="claim-field__label" htmlFor={refId}>{t('orders.claim.reference')}</label>
            <input
              ref={referenceRef}
              id={refId}
              type="text"
              className={['field-input', invalid === 'reference' ? 'field-input--error' : ''].filter(Boolean).join(' ')}
              value={reference}
              maxLength={MAX_REFERENCE_CHARS}
              placeholder="ORD-1A2B3C4D"
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              disabled={sending}
              aria-invalid={invalid === 'reference' ? true : undefined}
              onChange={(e) => { setReference(normalizeReference(e.target.value)); setInvalid(null) }}
            />
            {invalid === 'reference' && <span className="field-error" role="alert">{t('orders.claim.referenceInvalid')}</span>}
          </div>

          <div className="claim-field">
            <label className="claim-field__label" htmlFor={payId}>{t('orders.claim.paymentId')}</label>
            <input
              ref={paymentRef}
              id={payId}
              type="text"
              className={['field-input', invalid === 'paymentId' ? 'field-input--error' : ''].filter(Boolean).join(' ')}
              value={paymentId}
              maxLength={MAX_PAYMENT_ID_CHARS}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={sending}
              aria-invalid={invalid === 'paymentId' ? true : undefined}
              onChange={(e) => { setPaymentId(e.target.value); setInvalid(null) }}
            />
            {invalid === 'paymentId' && <span className="field-error" role="alert">{t('orders.claim.paymentIdInvalid')}</span>}
          </div>

          <div className="claim-field">
            <span className="claim-field__label" id={emailLabelId}>{t('orders.claim.email')}</span>
            <span className="claim-field__value" aria-labelledby={emailLabelId}>{email ?? '-'}</span>
            <span className="claim-field__note">{t('orders.claim.emailNote')}</span>
          </div>

          {failure && <p className="dialog__error" role="alert">{failure}</p>}

          <div className="dialog__actions">
            <button type="button" className="dialog__btn dialog__btn--cancel" disabled={sending} onClick={cancel}>
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="dialog__btn dialog__btn--safe"
              disabled={sending}
              aria-label={sending ? t('orders.claim.sending') : undefined}
            >
              {sending ? <Spinner size="sm" label={t('orders.claim.sending')} /> : t('orders.claim.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )

  return (
    <>
      <span ref={anchorRef} hidden />
      {mounted && (container ? createPortal(tree, container) : tree)}
    </>
  )
}
