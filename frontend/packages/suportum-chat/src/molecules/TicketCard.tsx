import { memo, type CSSProperties } from 'react'
import { CalendarPlus, Clock } from 'lucide-react'
import { useI18n } from '../i18n'
import { relativeTime } from '../lib/relativeTime'
import { formatNumericDateTime } from '../lib/dateFormat'
import { TicketPeople } from './TicketPeople'
import { TicketStatusBadge } from './TicketStatusBadge'
import type { Ticket } from '../store/ticketStore'

interface TicketCardProps {
  ticket: Ticket
  /** Debe ser estable (el store): la tarjeta es memo y solo se redibuja si cambia su ticket. */
  onOpen: (ticket: Ticket) => void
  /** Posicion en la lista: escalona la entrada inicial y la transicion de la grilla. */
  index?: number
  /** Activa la entrada escalonada (solo en la primera carga de la lista). */
  animate?: boolean
}

// Tarjeta de un ticket en la grilla del staff. El color sale del estado (status-accent--<estado>).
// La unica propiedad inline es --i (custom property con la posicion: escalona la entrada y la transicion de la grilla).
export const TicketCard = memo(function TicketCard({ ticket, onOpen, index = 0, animate = false }: TicketCardProps) {
  const { t } = useI18n()
  const style = { '--i': index } as CSSProperties

  return (
    <button
      type="button"
      onClick={() => onOpen(ticket)}
      style={style}
      className={[
        'ticket-card',
        `status-accent--${ticket.status}`,
        animate ? 'ticket-card--enter' : '',
      ].filter(Boolean).join(' ')}
    >
      <span className="ticket-card__head">
        <TicketStatusBadge status={ticket.status} />
      </span>
      <span className="ticket-card__title">{ticket.title}</span>
      <TicketPeople ticket={ticket} />
      <span className="ticket-card__dates">
        <span className="ticket-card__date" title={`${t('tickets.created')}: ${formatNumericDateTime(ticket.created_at)}`}>
          <CalendarPlus size={12} className="ticket-meta__icon" aria-hidden="true" />
          <span className="ticket-meta__text">
            {t('tickets.created')}: {relativeTime(ticket.created_at, t)}
          </span>
        </span>
        <span
          className="ticket-card__date"
          title={`${t('tickets.lastActivity')}: ${formatNumericDateTime(ticket.last_message_at)}`}
        >
          <Clock size={12} className="ticket-meta__icon" aria-hidden="true" />
          <span className="ticket-meta__text">
            {t('tickets.activity')}: {relativeTime(ticket.last_message_at, t)}
          </span>
        </span>
      </span>
    </button>
  )
})
