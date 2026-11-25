import { Lock } from 'lucide-react'
import { Spinner } from '../atoms/Spinner'

interface ComposerNoticeProps {
  text: string
  /** Boton a la derecha del aviso (por ejemplo "Reabrir" en un chat directo cerrado, solo para el staff). */
  action?: { label: string; onClick: () => void; busy?: boolean; ariaLabel?: string }
}

/** Aviso que reemplaza al campo de texto cuando no se puede escribir (chat finalizado, usuario bloqueado). */
export function ComposerNotice({ text, action }: ComposerNoticeProps) {
  return (
    <div className="chat-composer-notice" role="status">
      <Lock size={15} className="chat-composer-notice__icon" />
      <span className="chat-composer-notice__text">{text}</span>
      {action && (
        <button
          type="button"
          className="chat-composer-notice__action"
          onClick={action.onClick}
          disabled={action.busy}
          aria-label={action.ariaLabel ?? action.label}
          aria-busy={action.busy ? true : undefined}
        >
          {action.busy ? <Spinner size="sm" label={action.label} /> : action.label}
        </button>
      )}
    </div>
  )
}
