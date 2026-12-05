import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { KeyRound } from 'lucide-react'
import { useI18n } from '../i18n'
import { GlitchText } from '../atoms/GlitchText'
import { CopyField } from '../molecules/CopyField'
import { useModalLockStore } from '../store/modalLockStore'
import { useSessionNoticeStore } from '../store/sessionNoticeStore'
import { isNoticeBlocking } from '../lib/sessionExpiry'
import { GLITCH_OUT_MS } from '../lib/exitPhase'
import { activeElementOf } from '../lib/domScope'

interface ServerKeyDialogProps {
  /**
   * Clave completa recien creada. Se muestra UNA sola vez: quien monta el dialogo la guarda solo en su estado local y la
   * descarta en `onClosed`. Nunca va a un store, al almacenamiento, a un log ni a la URL.
   */
  secret: string
  /** El dialogo ya termino su salida: quien lo monto descarta la clave de la memoria y lo desmonta. */
  onClosed: () => void
  /** Elemento al que vuelve el foco al cerrar (el boton "Crear clave"). */
  returnFocusTo?: HTMLElement | null
}

const OUT_SLACK_MS = 30
const BODY_VARS = { '--glitch-out-ms': `${GLITCH_OUT_MS}ms`, '--glitch-shift': 0.6 } as CSSProperties
const FOCUSABLE = 'button:not(:disabled)'

// Dialogo modal de "se muestra una sola vez". Mismo lenguaje visual que ConfirmDialog (dialog.css): cubre el cuerpo del
// widget, deja el resto inerte y atrapa el foco. A proposito Escape NO lo cierra: la clave no se puede recuperar, asi que
// se cierra solo con el boton explicito. Al terminar la salida llama a onClosed y el padre suelta la clave.
export function ServerKeyDialog({ secret, onClosed, returnFocusTo }: ServerKeyDialogProps) {
  const { t } = useI18n()
  const uid = useId()
  const [leaving, setLeaving] = useState(false)
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [mounted, setMounted] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const noticeBlocking = useSessionNoticeStore((s) => isNoticeBlocking(s.phase))

  useLayoutEffect(() => {
    setContainer(anchorRef.current?.closest<HTMLElement>('.widget-shell__body') ?? null)
    setMounted(true)
  }, [])

  useEffect(() => {
    const { acquire, release } = useModalLockStore.getState()
    acquire()
    return release
  }, [])

  useEffect(() => {
    if (mounted) closeRef.current?.focus()
  }, [mounted])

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

  // Si se pierde la sesion, el aviso de sesion tiene prioridad: el dialogo se retira (y la clave con el).
  useEffect(() => {
    if (noticeBlocking && !leaving) leave()
  }, [noticeBlocking, leaving, leave])

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return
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
  const tree = (
    <div
      className={`dialog-overlay ${leaving ? 'suportum-glitch-out' : 'suportum-glitch-in'}`}
      style={BODY_VARS}
      aria-hidden={leaving ? true : undefined}
    >
      <div
        ref={dialogRef}
        className="dialog dialog--key"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <KeyRound size={30} strokeWidth={1.5} className="dialog__icon" aria-hidden="true" />
        <h2 id={titleId} className="dialog__heading">
          <GlitchText className="dialog__title">{t('integrations.dialog.title')}</GlitchText>
        </h2>
        <p id={bodyId} className="dialog__body">{t('integrations.dialog.warning')}</p>
        <CopyField
          value={secret}
          label={t('integrations.dialog.copyKey')}
          copiedLabel={t('integrations.public.copied')}
          failedLabel={t('integrations.dialog.copyFailed')}
        />
        <div className="dialog__actions">
          <button ref={closeRef} type="button" className="dialog__btn dialog__btn--safe" onClick={leave}>
            {t('integrations.dialog.close')}
          </button>
        </div>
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
