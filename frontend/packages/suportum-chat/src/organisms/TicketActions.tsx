import { useI18n } from '../i18n'
import { Button } from '../atoms/Button'
import { useTickets } from '../hooks/useTickets'
import { STAFF_TICKET_STATUSES, type Ticket } from '../store/ticketStore'

interface TicketActionsProps {
  ticket: Ticket
  apiUrl: string
  apiKey: string
}

// Gestion minima para el staff: marcar el estado del chat y asignarselo.
// pending no aparece: lo asigna el servidor al crear y pasa a open con la primera respuesta.
export function TicketActions({ ticket, apiUrl, apiKey }: TicketActionsProps) {
  const { t } = useI18n()
  const { updateTicketStatus, assignTicket } = useTickets(apiUrl, apiKey)

  return (
    <div className="flex flex-wrap gap-2 p-3 border-t border-(--color-border-default) bg-(--color-bg-surface) flex-none">
      {!ticket.agent_id && (
        <Button variant="ghost" size="sm" onClick={() => void assignTicket(ticket.id)}>
          {t('tickets.actions.assign')}
        </Button>
      )}

      {STAFF_TICKET_STATUSES.map((status) => (
        <Button
          key={status}
          variant={ticket.status === status ? 'primary' : 'ghost'}
          size="sm"
          disabled={ticket.status === status}
          onClick={() => void updateTicketStatus(ticket.id, status)}
        >
          {t(`tickets.status.${status}`)}
        </Button>
      ))}
    </div>
  )
}
