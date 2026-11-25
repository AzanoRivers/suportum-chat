import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ConnectionGate } from './ConnectionGate'
import { TicketFilters } from './TicketFilters'
import { Ticket as TicketIcon } from 'lucide-react'
import { useI18n } from '../i18n'
import { Spinner } from '../atoms/Spinner'
import { TicketCard } from '../molecules/TicketCard'
import { Pagination } from '../molecules/Pagination'
import { useListTransition } from '../hooks/useListTransition'
import { useScrollTopOnChange } from '../hooks/useScrollTopOnChange'
import { clampPage, sliceAt } from '../lib/pagination'
import { useTickets } from '../hooks/useTickets'
import { buildTicketSearchIndex, filterTickets, searchTickets, sortTickets } from '../lib/ticketView'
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
  const page = useTicketViewStore((s) => s.page)
  const pageSize = useTicketViewStore((s) => s.pageSize)
  const setPage = useTicketViewStore((s) => s.setPage)
  const changePage = useTicketViewStore((s) => s.changePage)
  const viewChange = useTicketViewStore((s) => s.viewChange)
  const search = useTicketViewStore((s) => s.search)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [intro, setIntro] = useState(!introPlayed)

  // Texto buscable por ticket: depende de la lista, no de la busqueda (cada tecla solo hace includes).
  const searchIndex = useMemo(() => buildTicketSearchIndex(tickets), [tickets])
  const visible = useMemo(
    () => sortTickets(filterTickets(searchTickets(tickets, searchIndex, search), activeStatuses), sortField, sortDirection),
    [tickets, searchIndex, search, activeStatuses, sortField, sortDirection],
  )

  // La pagina se re-acota si la lista se achica (borrar, filtrar, cambios en vivo): se pinta la valida y el
  // store se sincroniza despues.
  const safePage = clampPage(page, visible.length, pageSize)
  useEffect(() => {
    if (safePage !== page) setPage(safePage)
  }, [safePage, page, setPage])
  const pageItems = useMemo(() => sliceAt(visible, safePage, pageSize), [visible, safePage, pageSize])
  useScrollTopOnChange(scrollRef, `${safePage}:${pageSize}`)
  const grid = useListTransition(pageItems, viewChange, !intro)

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
    <div className="tickets-view" data-menu-bounds>
      <TicketFilters shown={visible.length} total={tickets.length} />

      <div ref={scrollRef} className="tickets-scroll smooth-scroll">
        {isLoading && !hasTickets && (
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

        {hasTickets && grid.shown.length === 0 && (
          <div className="tickets-state tx-fade-in">
            <TicketIcon size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t('tickets.noMatch')}</span>
            <button type="button" className="tickets-link tickets-link--solid" onClick={resetFilters}>
              {t('tickets.filters.clearAll')}
            </button>
          </div>
        )}

        {grid.shown.length > 0 && (
          <div className={`tickets-grid ${grid.className}`} style={{ '--tx-step': grid.step } as CSSProperties}>
            {grid.shown.map((ticket, index) => (
              <TicketCard
                key={ticket.id}
                ticket={ticket}
                index={index}
                animate={intro && safePage === 1}
                onOpen={selectTicket}
              />
            ))}
          </div>
        )}
      </div>

      <Pagination page={safePage} total={visible.length} pageSize={pageSize} onPage={changePage} />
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
