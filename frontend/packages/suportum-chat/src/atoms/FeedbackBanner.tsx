import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { AlertCircle, AlertTriangle, Info, CheckCircle2, RotateCw } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { GlitchText } from './GlitchText'
import { Spinner } from './Spinner'
import { COLLAPSE_MS, GLITCH_OUT_MS, exitTotalMs, nextExitPhase, outDuration, type ExitPhase } from '../lib/exitPhase'

export type FeedbackType = 'error' | 'warning' | 'info' | 'success'

export interface Feedback {
  type: FeedbackType
  message: string
  /**
   * Boton de recargar/reintentar al final del aviso (por ejemplo tras un error de red). Va solo con icono para no
   * robarle ancho al texto: `label` es su nombre accesible y su tooltip. Si `onClick` devuelve una promesa, el boton
   * muestra un loader y queda deshabilitado hasta que termine (el aviso sigue visible mientras tanto).
   */
  action?: { label: string; onClick: () => void | Promise<void> }
}

const ICONS: Record<FeedbackType, LucideIcon> = {
  error:   AlertCircle,
  warning: AlertTriangle,
  info:    Info,
  success: CheckCircle2,
}

// Cada mensaje nuevo recibe su propio id: sirve de key y reinicia el efecto de entrada
// aunque el texto sea igual al anterior (dos errores seguidos iguales vuelven a "glitchear").
const feedbackIds = new WeakMap<Feedback, number>()
let nextFeedbackId = 0

function feedbackId(feedback: Feedback): number {
  let id = feedbackIds.get(feedback)
  if (id === undefined) {
    nextFeedbackId += 1
    id = nextFeedbackId
    feedbackIds.set(feedback, id)
  }
  return id
}

interface FeedbackBannerProps {
  feedback: Feedback | null
  /** Reserva el alto de 2 lineas aunque no haya mensaje: mostrarlo u ocultarlo no mueve el formulario. */
  reserve?: boolean
  /** Efecto de entrada y salida. `glitch` (por defecto) o `none` para el aviso suave. */
  effect?: 'glitch' | 'none'
}

export function FeedbackBanner({ feedback, reserve = false, effect = 'glitch' }: FeedbackBannerProps) {
  const [busy, setBusy] = useState(false)
  // El ultimo mensaje se conserva montado mientras dura la salida. Un mensaje nuevo la cancela.
  const [last, setLast] = useState<Feedback | null>(feedback)
  const [phase, setPhase] = useState<ExitPhase>(feedback ? 'visible' : 'hidden')

  useEffect(() => {
    if (feedback) setLast(feedback)
    setPhase((p) => nextExitPhase(p, feedback ? 'show' : 'hide'))
  }, [feedback])

  useEffect(() => {
    if (phase !== 'leaving' || feedback) return
    const timer = setTimeout(() => setPhase((p) => nextExitPhase(p, 'timeout')), exitTotalMs(effect, reserve))
    return () => clearTimeout(timer)
  }, [phase, feedback, effect, reserve])

  const item = feedback ?? last
  const leaving = !feedback && phase !== 'hidden'
  const Icon = item ? ICONS[item.type] : null

  const runAction = () => {
    const action = feedback?.action
    if (!action || busy) return
    const result = action.onClick()
    if (result instanceof Promise) {
      setBusy(true)
      void result.finally(() => setBusy(false))
    }
  }
  const slotClass = [
    'feedback-slot',
    reserve ? 'feedback-slot--reserve' : 'feedback-slot--collapse',
    leaving ? 'feedback-slot--leaving' : '',
  ].filter(Boolean).join(' ')
  // Las duraciones viven en lib/exitPhase.ts y se publican al CSS: el temporizador y la animacion no se desfasan.
  const slotVars = {
    '--glitch-out-ms': `${GLITCH_OUT_MS}ms`,
    '--feedback-out-ms': `${outDuration(effect)}ms`,
    '--feedback-collapse-ms': `${COLLAPSE_MS}ms`,
  } as CSSProperties
  const enterClass = effect === 'glitch' ? 'suportum-glitch-in' : 'feedback-banner--soft'
  const exitClass = effect === 'glitch' ? 'suportum-glitch-out' : 'feedback-banner--soft-out'
  const mounted = item !== null && Icon !== null && (feedback !== null || phase !== 'hidden')

  return (
    <div className={slotClass} style={slotVars}>
      <div className="feedback-slot__body">
        {mounted && item && Icon && (
          <div
            key={feedbackId(item)}
            className={`feedback-banner feedback-banner--${item.type} ${leaving ? exitClass : enterClass}`}
            role={leaving ? undefined : 'alert'}
            aria-live={leaving ? undefined : 'polite'}
            aria-hidden={leaving ? true : undefined}
          >
            <Icon size={15} strokeWidth={1.75} className="feedback-banner__icon" />
            {effect === 'glitch'
              ? <GlitchText className="feedback-banner__text">{item.message}</GlitchText>
              : <span className="feedback-banner__text">{item.message}</span>}
            {item.action && (
              <button
                type="button"
                className="feedback-banner__action"
                onClick={runAction}
                disabled={busy || leaving}
                tabIndex={leaving ? -1 : undefined}
                aria-label={item.action.label}
                title={item.action.label}
              >
                {busy
                  ? <Spinner size="sm" label={item.action.label} />
                  : <RotateCw size={14} strokeWidth={2} />}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
