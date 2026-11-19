import { useEffect, useMemo, useState } from 'react'
import { ConnectionGate } from './ConnectionGate'
import { TicketFilters } from './TicketFilters'
import { Ticket as TicketIcon } from 'lucide-react'
import { useI18n } from '../i18n'
import { Spinner } from '../atoms/Spinner'
import { TicketCard } from '../molecules/TicketCard'
import { useTickets } from '../hooks/useTickets'
import { filterTickets, sortTickets } from '../lib/ticketView'
import { useTicketStore } from '../store/ticketStore'
import { useTicketViewStore } from '../store/ticketViewStore'

interface TicketListProps {
  apiUrl: string
  apiKey: string
}

// Duracion de la entrada escalonada completa: pasado ese tiempo las tarjetas ya no se animan.
const INTRO_MS = 900
// Se recuerda entre montajes (abrir un ticket y volver) para que la entrada solo ocurra en la primera carga.
// A proposito no se reinicia entre sesiones: la entrada es solo para el primer vistazo del modulo.
let introPlayed = false

// Gestion para el staff: todos los chats de Soporte como tarjetas en grilla, con filtros por estado y orden.
// Los chats se crean desde la app Soporte, no desde aqui.
function TicketListContent({ apiUrl, apiKey }: TicketListProps) {
  const { t } = useI18n()
  const { tickets, isLoading, selectTicket } = useTickets(apiUrl, apiKey)
  const activeStatuses = useTicketViewStore((s) => s.activeStatuses)
  const sortField = useTicketViewStore((s) => s.sortField)
  const sortDirection = useTicketViewStore((s) => s.sortDirection)
  const resetFilters = useTicketViewStore((s) => s.resetFilters)
  const [intro, setIntro] = useState(!introPlayed)

  const visible = useMemo(
    () => sortTickets(filterTickets(tickets, activeStatuses), sortField, sortDirection),
    [tickets, activeStatuses, sortField, sortDirection],
  )

  useEffect(() => {
    if (!intro || isLoading || tickets.length === 0) return
    const timer = setTimeout(() => {
      introPlayed = true
      setIntro(false)
    }, INTRO_MS)
    return () => clearTimeout(timer)
  }, [intro, isLoading, tickets.length])

  const hasTickets = tickets.length > 0

  return (
    <div className="tickets-view">
      <TicketFilters shown={visible.length} total={tickets.length} />

      <div className="tickets-scroll smooth-scroll">
        {isLoading && (
          <div className="tickets-state">
            <Spinner size="md" />
          </div>
        )}

        {!isLoading && !hasTickets && (
          <div className="tickets-state">
            <TicketIcon size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t('tickets.empty')}</span>
          </div>
        )}

        {!isLoading && hasTickets && visible.length === 0 && (
          <div className="tickets-state">
            <TicketIcon size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t('tickets.noMatch')}</span>
            <button type="button" className="tickets-link tickets-link--solid" onClick={resetFilters}>
              {t('tickets.filters.clearAll')}
            </button>
          </div>
        )}

        {!isLoading && visible.length > 0 && (
          <div className="tickets-grid">
            {visible.map((ticket, index) => (
              <TicketCard
                key={ticket.id}
                ticket={ticket}
                index={index}
                animate={intro}
                onClick={() => selectTicket(ticket)}
              />
            ))}
          </div>
        )}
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
