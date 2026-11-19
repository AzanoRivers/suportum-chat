import type { CSSProperties } from 'react'
import { ChevronRight } from 'lucide-react'
import { useI18n } from '../i18n'
// import { formatChatDate } from '../lib/dateFormat' // fecha de creacion, oculta por ahora
import { formatNumericDateTime } from '../lib/dateFormat'
import { TicketStatusBadge } from './TicketStatusBadge'
import { NotifyDot } from '../atoms/NotifyDot'
import { useNotificationStore } from '../store/notificationStore'
import type { Ticket } from '../store/ticketStore'

interface SupportChatCardProps {
  chat: Ticket
  onClick: () => void
  /** Posicion en la lista: escalona la animacion de entrada. */
  index?: number
}

// Maximo de escalones: en listas largas las ultimas tarjetas no esperan demasiado.
const MAX_STAGGER = 8

// Tarjeta del historial de Soporte: asunto, fecha y estado. El color del borde
// izquierdo sigue al estado (clase status-accent--<estado>, ver styles/atoms/status-accent.css). La unica propiedad inline es
// --i (custom property para escalonar la animacion de entrada).
export function SupportChatCard({ chat, onClick, index = 0 }: SupportChatCardProps) {
  const { t } = useI18n() // locale solo hacia falta para la fecha de creacion
  const hasUnread = useNotificationStore((s) => Boolean(s.unreadRooms[`ticket:${chat.id}`]))

  return (
    <button
      type="button"
      onClick={onClick}
      className={['support-card', `status-accent--${chat.status}`].join(' ')}
      style={{ '--i': Math.min(index, MAX_STAGGER) } as CSSProperties}
    >
      <span className="support-card__body">
        <span className="support-card__title">{chat.title}</span>
        <span className="support-card__dates">
          {/* Fecha de creacion, oculta por ahora (reactivar junto con el import y `locale`):
          <span className="support-card__date">{formatChatDate(chat.created_at, locale)}</span> */}
          <span className="support-card__date support-card__last">
            {t('support.lastMessage')}: {formatNumericDateTime(chat.last_message_at)}
          </span>
        </span>
      </span>
      {hasUnread && <NotifyDot className="support-card__dot" label={t('widget.newMessages')} />}
      <TicketStatusBadge status={chat.status} />
      <ChevronRight size={16} className="support-card__chevron" />
    </button>
  )
}
