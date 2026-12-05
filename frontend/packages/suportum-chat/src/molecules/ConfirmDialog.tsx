import { useCallback, useId, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { TriangleAlert } from 'lucide-react'
import { GlitchText } from '../atoms/GlitchText'
import { Spinner } from '../atoms/Spinner'
import { useModalLockStore } from '../store/modalLockStore'
import { useSessionNoticeStore } from '../store/sessionNoticeStore'
import { isNoticeBlocking } from '../lib/sessionExpiry'
import { GLITCH_OUT_MS } from '../lib/exitPhase'
import { activeElementOf } from '../lib/domScope'
import {
  CONFIRM_IDLE, canDismissConfirm, confirmButtonClass, confirmReduce, isConfirmBusy,
  type ConfirmOutcome, type ConfirmTone,
} from '../lib/confirmDialog'

export type { ConfirmOutcome, ConfirmTone }

export interface ConfirmDialogProps {
  title: string
  description: string
  confirmLabel: string
  cancelLabel: string
  /** Texto accesible del boton de confirmar mientras corre la accion (el boton muestra un spinner). */
  busyLabel: string
  /** Texto generico mostrado dentro del dialogo si la accion falla (el dialogo no se cierra). */
  errorText: string
  /** danger (defecto): accion destructiva. warning: accion reversible. */
  tone?: ConfirmTone
  /** Hace la accion real. Nunca debe lanzar: devuelve el resultado. */
  onConfirm: () => Promise<ConfirmOutcome>
  /** Se llama cuando el dialogo ya termino su salida (cancelado o confirmado): quien lo monto lo desmonta. */
  onClosed: () => void
  /** Elemento al que volvio el foco antes de abrir (puede haberse desmontado). */
  returnFocusTo?: HTMLElement | null
  /** Donde mandar el foco si `returnFocusTo` ya no existe (por ejemplo, la tarjeta se borro). */
  fallbackFocus?: () => HTMLElement | null
  /** cyber: borde de acento, esquinas cortadas y brillo interior (estetica del widget). Defecto: el aviso de advertencia. */
  variant?: 'default' | 'cyber'
  /** Un clic en el fondo (fuera de la tarjeta) cancela, igual que Escape. Defecto: no. */
  dismissOnOutside?: boolean
}

// Margen para desmontar despues del ultimo frame de la salida glitch.
const OUT_SLACK_MS = 30
const BODY_VARS = { '--glitch-out-ms': `${GLITCH_OUT_MS}ms`, '--glitch-shift': 0.6 } as CSSProperties
const FOCUSABLE = 'button:not(:disabled)'

/**
 * Modal de confirmacion reutilizable. role="alertdialog" con foco atrapado: entra en "Cancelar" (el boton
 * seguro), Escape cancela y el resto del widget queda inerte (store de bloqueo, ver WidgetShell). Entra con el glitch del
 * proyecto, un borde de advertencia y un icono con pulso de pocas repeticiones; reduced-motion: fundido. Se pinta dentro
 * del cuerpo del widget (portal) para cubrir los paneles, por debajo del aviso de sesion vencida (que tiene prioridad).
 * Mientras corre la accion, los dos botones se bloquean (no hay doble envio); un fallo muestra un texto generico y no lo cierra.
 */
export function ConfirmDialog({
  title, description, confirmLabel, cancelLabel, busyLabel, errorText, tone = 'danger',
  onConfirm, onClosed, returnFocusTo, fallbackFocus, variant = 'default', dismissOnOutside = false,
}: ConfirmDialogProps) {
    const uid = useId()
  const [state, dispatch] = useReducer(confirmReduce, CONFIRM_IDLE)
  const [leaving, setLeaving] = useState(false)
  const [pulsing, setPulsing] = useState(true)
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [mounted, setMounted] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const busy = isConfirmBusy(state)
  const noticeBlocking = useSessionNoticeStore((s) => isNoticeBlocking(s.phase))

  // El cuerpo del widget (cubre los dos paneles). Sin el (uso fuera del widget) se pinta en su sitio.
  useLayoutEffect(() => {
    setContainer(anchorRef.current?.closest<HTMLElement>('.widget-shell__body') ?? null)
    setMounted(true)
  }, [])

  // Mientras esta abierto el widget de abajo queda inerte.
  useEffect(() => {
    const { acquire, release } = useModalLockStore.getState()
    acquire()
    return release
  }, [])

  // Foco inicial en el boton seguro y devolucion del foco al salir.
  useEffect(() => {
    if (!mounted) return
    cancelRef.current?.focus()
  }, [mounted])
  // Al desmontar tras una salida normal: el opener si sigue en el documento; si no (la tarjeta se borro), el respaldo.
  // Se espera un frame: el widget sigue inerte hasta que se libera el bloqueo, y un elemento inerte no recibe foco.
  const focusRef = useRef({ returnFocusTo, fallbackFocus })
  focusRef.current = { returnFocusTo, fallbackFocus }
  const exitedRef = useRef(false)
  useEffect(() => () => {
    if (!exitedRef.current) return
    requestAnimationFrame(() => {
      const { returnFocusTo: opener, fallbackFocus: fallback } = focusRef.current
      const target = opener && opener.isConnected && opener !== opener.ownerDocument.body ? opener : fallback?.() ?? null
      target?.focus({ preventScroll: true })
    })
  }, [])

  // Al empezar la accion el boton con foco se bloquea: el foco pasa al dialogo para no perderse en el cuerpo.
  useEffect(() => {
    if (state.phase === 'loading') dialogRef.current?.focus()
  }, [state.phase])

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
    if (canDismissConfirm(state)) leave()
  }, [state, leave])

  const confirm = useCallback(async () => {
    if (state.phase !== 'idle' && state.phase !== 'error') return
    dispatch({ type: 'confirm' })
    const result = await onConfirm()
    if (result.ok) {
      dispatch({ type: 'succeeded' })
      leave()
    } else {
      dispatch({ type: 'failed', code: result.code })
    }
  }, [state.phase, onConfirm, leave])

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      cancel()
      return
    }
    if (e.key !== 'Tab') return
    // Foco atrapado: Tab y Shift+Tab dan la vuelta entre los botones habilitados.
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
      onClick={dismissOnOutside ? (e) => { if (e.target === e.currentTarget) cancel() } : undefined}
    >
      <div
        ref={dialogRef}
        className={['dialog', variant === 'cyber' ? 'dialog--cyber' : '', pulsing ? 'dialog--pulsing' : ''].filter(Boolean).join(' ')}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        aria-busy={state.phase === 'loading' ? true : undefined}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onAnimationEnd={(e) => { if (e.animationName === 'suportum-dialog-icon-pulse') setPulsing(false) }}
      >
        <TriangleAlert size={30} strokeWidth={1.5} className="dialog__icon" aria-hidden="true" />
        <h2 id={titleId} className="dialog__heading">
          <GlitchText className="dialog__title">{title}</GlitchText>
        </h2>
        <p id={bodyId} className="dialog__body">{description}</p>

        {state.phase === 'error' && (
          <p className="dialog__error" role="alert">{errorText}</p>
        )}

        <div className="dialog__actions">
          <button
            ref={cancelRef}
            type="button"
            className="dialog__btn dialog__btn--safe"
            disabled={busy}
            onClick={cancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`dialog__btn ${confirmButtonClass(tone)}`}
            disabled={busy}
            aria-label={state.phase === 'loading' ? busyLabel : undefined}
            onClick={() => { void confirm() }}
          >
            {state.phase === 'loading' ? <Spinner size="sm" label={busyLabel} /> : confirmLabel}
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
