import { useId } from 'react'
import { ArrowLeft, ChevronDown } from 'lucide-react'
import { useI18n } from '../i18n'
import { Collapse } from '../atoms/Collapse'
import { CopyButton } from '../atoms/CopyButton'
import { DataList, type DataListItem } from '../molecules/DataList'
import { TicketPeople } from '../molecules/TicketPeople'
import { TicketStatusBadge } from '../molecules/TicketStatusBadge'
import { formatChatDate } from '../lib/dateFormat'
import { relativeTime } from '../lib/relativeTime'
import { shortTicketId } from '../lib/ticketId'
import type { Ticket } from '../store/ticketStore'
import { useTicketViewStore } from '../store/ticketViewStore'

interface TicketDetailProps {
  ticket: Ticket
  onBack: () => void
}

// Encabezado del detalle: boton Volver, barra compacta (estado, titulo, cliente, agente) y un panel plegable
// (cerrado por defecto) con el resto de los datos. El color del estado sale de status-accent--<estado>.
export function TicketDetail({ ticket, onBack }: TicketDetailProps) {
  const { t, locale } = useI18n()
  const panelId = useId()
  const open = useTicketViewStore((s) => s.detailOpen)
  const toggleDetail = useTicketViewStore((s) => s.toggleDetail)

  const dateValue = (iso: string) => (
    <>
      {formatChatDate(iso, locale)}
      <span className="data-list__hint">{relativeTime(iso, t)}</span>
    </>
  )

  const items: DataListItem[] = [
    { id: 'title', label: t('tickets.detail.titleLabel'), value: ticket.title },
    { id: 'client', label: t('tickets.clientLabel'), value: ticket.client_name },
    { id: 'agent', label: t('tickets.agentLabel'), value: ticket.agent_name ?? t('tickets.unassigned') },
    { id: 'status', label: t('tickets.detail.statusLabel'), value: t(`tickets.status.${ticket.status}`) },
    { id: 'created', label: t('tickets.created'), value: dateValue(ticket.created_at) },
    { id: 'activity', label: t('tickets.lastActivity'), value: dateValue(ticket.last_message_at) },
    {
      id: 'id',
      label: t('tickets.detail.idLabel'),
      value: <span className="data-list__mono">{shortTicketId(ticket.id)}</span>,
      action: <CopyButton value={ticket.id} label={t('tickets.detail.copyId')} copiedLabel={t('tickets.detail.copied')} />,
    },
  ]

  return (
    <div className="ticket-detail">
      <div className="ticket-detail__back">
        <button type="button" onClick={onBack} aria-label={t('common.back')} className="ticket-detail__back-btn">
          <ArrowLeft size={14} aria-hidden="true" />
          {t('common.back')}
        </button>
      </div>

      <div className={`ticket-detail__bar status-accent--${ticket.status}`}>
        <div className="ticket-detail__main">
          <TicketStatusBadge status={ticket.status} />
          <span className="ticket-detail__title" title={ticket.title}>{ticket.title}</span>
          <button
            type="button"
            className="ticket-detail__toggle"
            aria-expanded={open}
            aria-controls={panelId}
            aria-label={open ? t('tickets.detail.less') : t('tickets.detail.more')}
            title={open ? t('tickets.detail.less') : t('tickets.detail.more')}
            onClick={toggleDetail}
          >
            <ChevronDown
              size={18}
              aria-hidden="true"
              className={['ticket-detail__chevron', open ? 'ticket-detail__chevron--open' : ''].filter(Boolean).join(' ')}
            />
          </button>
        </div>
        <TicketPeople ticket={ticket} inline />
      </div>

      <div id={panelId}>
        <Collapse open={open}>
          <div className="ticket-detail__panel">
            <DataList items={items} />
          </div>
        </Collapse>
      </div>
    </div>
  )
}
