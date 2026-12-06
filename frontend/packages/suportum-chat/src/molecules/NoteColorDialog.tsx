import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Palette } from 'lucide-react'
import { GlitchText } from '../atoms/GlitchText'
import { useI18n } from '../i18n'
import { NoteColorPicker } from './NoteColorPicker'
import { useModalLockStore } from '../store/modalLockStore'
import { useSessionNoticeStore } from '../store/sessionNoticeStore'
import { isNoticeBlocking } from '../lib/sessionExpiry'
import { GLITCH_OUT_MS } from '../lib/exitPhase'
import { activeElementOf } from '../lib/domScope'
import { isBackdropClick, trapTarget } from '../lib/overlayDismiss'

interface NoteColorDialogProps {
  /** Color actual (`#rrggbb`) o null. El color se aplica en vivo: cerrar no lo descarta. */
  value: string | null
  onChange: (color: string | null) => void
  /** Se llama cuando el modal ya termino su salida: quien lo monto lo desmonta y devuelve el foco al circulo. */
  onClosed: () => void
}

const OUT_SLACK_MS = 30
const BODY_VARS = { '--glitch-out-ms': `${GLITCH_OUT_MS}ms`, '--glitch-shift': 0.6 } as CSSProperties
const FOCUSABLE = 'button:not(:disabled), [role="slider"][tabindex="0"]'

// Modal pequeno con el selector de color de la nota. Mismo patron que ConfirmDialog (variante cyber): portal en el cuerpo del
// widget (no document.body, por el shadow DOM), velo --color-scrim, entrada y salida glitch, foco atrapado, Escape y clic
// fuera cierran. Cerrar conserva el color elegido (vive en el estado del formulario hasta Guardar).
export function NoteColorDialog({ value, onChange, onClosed }: NoteColorDialogProps) {
  const { t } = useI18n()
  const uid = useId()
  const [leaving, setLeaving] = useState(false)
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [mounted, setMounted] = useState(false)
  const anchorRef = useRef<HTMLSpanElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef<HTMLButtonElement>(null)
  const downOnBackdrop = useRef(false)
  const noticeBlocking = useSessionNoticeStore((s) => isNoticeBlocking(s.phase))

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

  useEffect(() => {
    if (mounted) doneRef.current?.focus({ preventScroll: true })
  }, [mounted])

  const leave = useCallback(() => setLeaving(true), [])
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(onClosed, GLITCH_OUT_MS + OUT_SLACK_MS)
    return () => clearTimeout(timer)
  }, [leaving, onClosed])

  // Si se pierde la sesion con el modal abierto, el aviso de sesion tiene prioridad.
  useEffect(() => {
    if (noticeBlocking && !leaving) leave()
  }, [noticeBlocking, leaving, leave])

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      leave()
      return
    }
    if (e.key !== 'Tab') return
    const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    const active = activeElementOf(dialogRef.current)
    const current = active instanceof HTMLElement ? items.indexOf(active) : -1
    const next = trapTarget(items.length, current, e.shiftKey)
    if (next === null) {
      if (items.length === 0) { e.preventDefault(); dialogRef.current?.focus() }
      return
    }
    e.preventDefault()
    items[next].focus()
  }

  const titleId = `${uid}-title`
  const tree = (
    <div
      className={`dialog-overlay ${leaving ? 'suportum-glitch-out' : 'suportum-glitch-in'}`}
      style={BODY_VARS}
      aria-hidden={leaving ? true : undefined}
      onPointerDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget }}
      onClick={(e) => { if (isBackdropClick(downOnBackdrop.current, e.target, e.currentTarget)) leave() }}
    >
      <div
        ref={dialogRef}
        className="dialog dialog--cyber dialog--color"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <Palette size={26} strokeWidth={1.5} className="dialog__icon" aria-hidden="true" />
        <h2 id={titleId} className="dialog__heading">
          <GlitchText className="dialog__title">{t('notes.color.title')}</GlitchText>
        </h2>
        <NoteColorPicker value={value} onChange={onChange} />
        <div className="dialog__actions">
          <button ref={doneRef} type="button" className="dialog__btn dialog__btn--safe" onClick={leave}>
            {t('notes.color.done')}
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
