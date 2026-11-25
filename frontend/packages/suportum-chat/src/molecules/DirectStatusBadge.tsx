import { MessageSquareOff } from 'lucide-react'
import { useI18n } from '../i18n'
import type { DirectStatus } from '../lib/machines/directMachine'

interface DirectStatusBadgeProps {
  status: DirectStatus
}

// Pildora de estado de un chat directo, muy visible: Abierto (verde, punto) o Cerrado (gris, candado). El color sale de
// la clase de acento (inbox-accent--<estado>) y el estado tambien se lee por el icono y el texto, no solo por el color.
export function DirectStatusBadge({ status }: DirectStatusBadgeProps) {
  const { t } = useI18n()
  return (
    <span className={`inbox-status inbox-accent--${status}`}>
      {status === 'closed'
        ? <MessageSquareOff size={12} className="inbox-status__icon" aria-hidden="true" />
        : <span className="inbox-status__dot" aria-hidden="true" />}
      <span className="sr-only">{t('inbox.status.prefix')} </span>
      <span className="inbox-status__text">{t(`inbox.status.${status}`)}</span>
    </span>
  )
}
