import { Headset, User } from 'lucide-react'
import { useI18n } from '../i18n'
import type { Ticket } from '../store/ticketStore'

interface TicketPeopleProps {
  ticket: Pick<Ticket, 'client_name' | 'agent_name'>
  /** En fila (barra del detalle) en vez de en columna (tarjeta). */
  inline?: boolean
}

// Cliente (icono User) y agente (icono Headset o "Sin asignar") de un ticket. Lo comparten la tarjeta y la barra del detalle.
export function TicketPeople({ ticket, inline = false }: TicketPeopleProps) {
  const { t } = useI18n()
  const agent = ticket.agent_name ?? t('tickets.unassigned')

  return (
    <span className={['ticket-people', inline ? 'ticket-people--inline' : ''].filter(Boolean).join(' ')}>
      <span className="ticket-person" title={`${t('tickets.clientLabel')}: ${ticket.client_name}`}>
        <User size={12} className="ticket-meta__icon" aria-hidden="true" />
        <span className="ticket-meta__text">{ticket.client_name}</span>
      </span>
      <span
        className={['ticket-person', ticket.agent_name ? '' : 'ticket-person--empty'].filter(Boolean).join(' ')}
        title={`${t('tickets.agentLabel')}: ${agent}`}
      >
        <Headset size={12} className="ticket-meta__icon" aria-hidden="true" />
        <span className="ticket-meta__text">{agent}</span>
      </span>
    </span>
  )
}
