import { useState } from 'react'
import { ConnectionGate } from './ConnectionGate'
import { Ticket as TicketIcon } from 'lucide-react'
import { useI18n } from '../i18n'
import { Spinner } from '../atoms/Spinner'
import { TicketRow } from '../molecules/TicketRow'
import { useTickets } from '../hooks/useTickets'
import { ALL_TICKET_STATUSES, isFinalStatus, useTicketStore, type TicketStatus } from '../store/ticketStore'

interface TicketListProps {
  apiUrl: string
  apiKey: string
}

// Gestion para el staff: todos los chats de Soporte con filtro por estado.
// Los chats se crean desde la app Soporte, no desde aqui.
const DEFAULT_STATUSES: TicketStatus[] = ALL_TICKET_STATUSES.filter((s) => !isFinalStatus(s))

function TicketListContent({ apiUrl, apiKey }: TicketListProps) {
  const { t } = useI18n()
  const { tickets, isLoading, selectTicket } = useTickets(apiUrl, apiKey)

  const [activeStatuses, setActiveStatuses] = useState<TicketStatus[]>(DEFAULT_STATUSES)

  const toggleStatus = (status: TicketStatus) => {
    setActiveStatuses((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status],
    )
  }

  const filtered =
    activeStatuses.length === 0
      ? tickets
      : tickets.filter((ticket) => activeStatuses.includes(ticket.status))

  return (
    <div className="flex flex-col h-full bg-(--color-bg-base) overflow-hidden">
      {/* Status filter */}
      <div className="flex gap-1 px-3 py-2 bg-(--color-bg-surface) border-b border-(--color-border-subtle) flex-none flex-wrap">
        {ALL_TICKET_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => toggleStatus(status)}
            className={[
              'px-2 py-0.5 rounded-full text-xs font-medium transition-colors',
              activeStatuses.includes(status)
                ? 'bg-(--color-accent) text-(--color-bg-base)'
                : 'bg-(--color-bg-elevated) text-(--color-text-muted) border border-(--color-border-default)',
            ].join(' ')}
          >
            {t(`tickets.status.${status}`)}
          </button>
        ))}
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto smooth-scroll">
        {isLoading && (
          <div className="flex items-center justify-center py-8">
            <Spinner size="md" />
          </div>
        )}

        {!isLoading && filtered.length === 0 && (
          <div className="flex flex-col items-center justify-center py-10 gap-3 text-(--color-text-muted)">
            <TicketIcon size={32} strokeWidth={1.5} />
            <span className="text-sm">{t('tickets.empty')}</span>
          </div>
        )}

        {!isLoading &&
          filtered.map((ticket) => (
            <TicketRow
              key={ticket.id}
              ticket={ticket}
              onClick={() => selectTicket(ticket)}
            />
          ))}
      </div>
    </div>
  )
}

export function TicketList(props: TicketListProps) {
  const hasLoaded = useTicketStore((s) => s.hasLoaded)
  const failed = useTicketStore((s) => s.failed)
  const isLoading = useTicketStore((s) => s.isLoading)
  const reload = useTicketStore((s) => s.fetchTickets)
  return (
    <ConnectionGate
      hasLoaded={hasLoaded}
      failed={failed}
      isLoading={isLoading}
      onRetry={() => void reload()}
    >
      <TicketListContent {...props} />
    </ConnectionGate>
  )
}
