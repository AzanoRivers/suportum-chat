import { useState } from 'react'
import { AlertCircle, AlertTriangle, Info, CheckCircle2, RotateCw } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { GlitchText } from './GlitchText'
import { Spinner } from './Spinner'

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
  /** Efecto de entrada. `glitch` (por defecto) o `none` para el aviso suave. */
  effect?: 'glitch' | 'none'
}

export function FeedbackBanner({ feedback, reserve = false, effect = 'glitch' }: FeedbackBannerProps) {
  const [busy, setBusy] = useState(false)
  const Icon = feedback ? ICONS[feedback.type] : null

  const runAction = () => {
    const action = feedback?.action
    if (!action || busy) return
    const result = action.onClick()
    if (result instanceof Promise) {
      setBusy(true)
      void result.finally(() => setBusy(false))
    }
  }
  const slotClass = reserve ? 'feedback-slot feedback-slot--reserve' : 'feedback-slot'

  return (
    <div className={slotClass}>
      {feedback && Icon && (
        <div
          key={feedbackId(feedback)}
          className={`feedback-banner feedback-banner--${feedback.type} ${effect === 'glitch' ? 'suportum-glitch-in' : 'feedback-banner--soft'}`}
          role="alert"
          aria-live="polite"
        >
          <Icon size={15} strokeWidth={1.75} className="feedback-banner__icon" />
          {effect === 'glitch'
            ? <GlitchText className="feedback-banner__text">{feedback.message}</GlitchText>
            : <span className="feedback-banner__text">{feedback.message}</span>}
          {feedback.action && (
            <button
              type="button"
              className="feedback-banner__action"
              onClick={runAction}
              disabled={busy}
              aria-label={feedback.action.label}
              title={feedback.action.label}
            >
              {busy
                ? <Spinner size="sm" label={feedback.action.label} />
                : <RotateCw size={14} strokeWidth={2} />}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
