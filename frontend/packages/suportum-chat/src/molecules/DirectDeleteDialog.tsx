import { useCallback, useId, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { TriangleAlert } from 'lucide-react'
import { useI18n } from '../i18n'
import { GlitchText } from '../atoms/GlitchText'
import { Spinner } from '../atoms/Spinner'
import { useModalLockStore } from '../store/modalLockStore'
import { useSessionNoticeStore } from '../store/sessionNoticeStore'
import { isNoticeBlocking } from '../lib/sessionExpiry'
import { GLITCH_OUT_MS } from '../lib/exitPhase'
import {
  DELETE_IDLE, canDismissDelete, deleteBodyKey, deleteReduce, fillName, isDeleteBusy,
} from '../lib/directDelete'

export type DeleteOutcome = { ok: true } | { ok: false; code: string }

interface DirectDeleteDialogProps {
  /** Nombre de la otra persona del chat (se nombra en el aviso). */
  name: string
  /** Rol de quien borra: decide el texto. */
  role: string | null
  /** Hace el borrado real. Nunca debe lanzar: devuelve el resultado. */
  onConfirm: () => Promise<DeleteOutcome>
  /** Se llama cuando el dialogo ya termino su salida (cancelado o borrado): quien lo monto lo desmonta. */
  onClosed: () => void
  /** Elemento al que volvio el foco antes de abrir (puede haberse desmontado). */
  returnFocusTo?: HTMLElement | null
  /** Donde mandar el foco si `returnFocusTo` ya no existe (por ejemplo, la tarjeta se borro). */
  fallbackFocus?: () => HTMLElement | null
}

// Margen para desmontar despues del ultimo frame de la salida glitch.
const OUT_SLACK_MS = 30
const BODY_VARS = { '--glitch-out-ms': `${GLITCH_OUT_MS}ms`, '--glitch-shift': 0.6 } as CSSProperties
const FOCUSABLE = 'button:not(:disabled)'

/**
 * Modal de advertencia al borrar un chat directo. role="alertdialog" con foco atrapado: entra en "Cancelar" (el boton
 * seguro), Escape cancela y el resto del widget queda inerte (store de bloqueo, ver WidgetShell). Entra con el glitch del
 * proyecto, un borde de advertencia y un icono con pulso de pocas repeticiones; reduced-motion: fundido. Se pinta dentro
 * del cuerpo del widget (portal) para cubrir los paneles, por debajo del aviso de sesion vencida (que tiene prioridad).
 * Mientras borra, los dos botones se bloquean (no hay doble envio); un fallo muestra un texto generico y no lo cierra.
 */
export function DirectDeleteDialog({ name, role, onConfirm, onClosed, returnFocusTo, fallbackFocus }: DirectDeleteDialogProps) {
  const { t } = useI18n()
  const uid = useId()
  const [state, dispatch] = useReducer(deleteReduce, DELETE_IDLE)
  const [leaving, setLeaving] = useState(false)
  const [pulsing, setPulsing] = useState(true)
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [mounted, setMounted] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const busy = isDeleteBusy(state)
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
      const target = opener && opener.isConnected && opener !== document.body ? opener : fallback?.() ?? null
      target?.focus({ preventScroll: true })
    })
  }, [])

  // Al empezar a borrar el boton con foco se bloquea: el foco pasa al dialogo para no perderse en el cuerpo.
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
    if (canDismissDelete(state)) leave()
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
    const active = document.activeElement
    if (e.shiftKey && (active === first || active === dialogRef.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (active === last || active === dialogRef.current)) {
      e.preventDefault()
      first.focus()
    }
  }

  const title = t('inbox.delete.title')
  const body = fillName(t(deleteBodyKey(role)), name, t('inbox.delete.someone'))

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
        className={['dialog', pulsing ? 'dialog--pulsing' : ''].filter(Boolean).join(' ')}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        aria-busy={state.phase === 'loading' ? true : undefined}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onAnimationEnd={(e) => { if (e.animationName === 'dialog-icon-pulse') setPulsing(false) }}
      >
        <TriangleAlert size={30} strokeWidth={1.5} className="dialog__icon" aria-hidden="true" />
        <h2 id={titleId} className="dialog__heading">
          <GlitchText className="dialog__title">{title}</GlitchText>
        </h2>
        <p id={bodyId} className="dialog__body">{body}</p>

        {state.phase === 'error' && (
          <p className="dialog__error" role="alert">{t('inbox.delete.error')}</p>
        )}

        <div className="dialog__actions">
          <button
            ref={cancelRef}
            type="button"
            className="dialog__btn dialog__btn--safe"
            disabled={busy}
            onClick={cancel}
          >
            {t('inbox.delete.cancel')}
          </button>
          <button
            type="button"
            className="dialog__btn dialog__btn--danger"
            disabled={busy}
            aria-label={state.phase === 'loading' ? t('inbox.delete.deleting') : undefined}
            onClick={() => { void confirm() }}
          >
            {state.phase === 'loading' ? <Spinner size="sm" label={t('inbox.delete.deleting')} /> : t('inbox.delete.confirm')}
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
