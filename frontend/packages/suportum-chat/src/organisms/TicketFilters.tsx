import { useId, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useI18n } from '../i18n'
import { Collapse } from '../atoms/Collapse'
import { StatusPill } from '../atoms/StatusPill'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { PageSizeMenu } from '../molecules/PageSizeMenu'
import { SearchMenu } from '../molecules/SearchMenu'
import { appliedFilterCount, type SortDirection, type TicketSortField } from '../lib/ticketView'
import { ALL_TICKET_STATUSES, type TicketStatus } from '../store/ticketStore'
import { useTicketViewStore } from '../store/ticketViewStore'

interface TicketFiltersProps {
  /** Tickets que pasan el filtro. */
  shown: number
  /** Tickets cargados en total. */
  total: number
}

// Barra siempre visible (boton Filtros, orden actual y conteo) y panel plegable con pildoras por estado y orden.
export function TicketFilters({ shown, total }: TicketFiltersProps) {
  const { t } = useI18n()
  const panelId = useId()
  const activeStatuses = useTicketViewStore((s) => s.activeStatuses)
  const sortField = useTicketViewStore((s) => s.sortField)
  const sortDirection = useTicketViewStore((s) => s.sortDirection)
  const open = useTicketViewStore((s) => s.filtersOpen)
  const toggleFilters = useTicketViewStore((s) => s.toggleFilters)
  const toggleStatus = useTicketViewStore((s) => s.toggleStatus)
  const clearStatuses = useTicketViewStore((s) => s.clearStatuses)
  const setStatuses = useTicketViewStore((s) => s.setStatuses)
  const setSortField = useTicketViewStore((s) => s.setSortField)
  const setSortDirection = useTicketViewStore((s) => s.setSortDirection)
  const search = useTicketViewStore((s) => s.search)
  const setSearch = useTicketViewStore((s) => s.setSearch)
  const pageSize = useTicketViewStore((s) => s.pageSize)
  const setPageSize = useTicketViewStore((s) => s.setPageSize)
  // Solo un popover abierto a la vez en la barra: abrir uno cierra el otro.
  const [popover, setPopover] = useState<'search' | 'size' | null>(null)

  const applied = appliedFilterCount(activeStatuses, ALL_TICKET_STATUSES)
  const appliedLabel = t(applied === 1 ? 'tickets.filters.activeOne' : 'tickets.filters.active').replace('{n}', String(applied))
  const SortArrow = sortDirection === 'desc' ? ArrowDown : ArrowUp

  const fieldOptions: { value: TicketSortField; label: string }[] = [
    { value: 'activity', label: t('tickets.sort.activity') },
    { value: 'created', label: t('tickets.sort.created') },
  ]
  const directionOptions: { value: SortDirection; label: string }[] = [
    { value: 'desc', label: t('tickets.sort.newest') },
    { value: 'asc', label: t('tickets.sort.oldest') },
  ]

  return (
    <div className="tickets-filters">
      <div className="tickets-bar">
        <button
          type="button"
          className="tickets-bar__toggle"
          aria-expanded={open}
          aria-controls={panelId}
          title={open ? t('tickets.filters.hide') : t('tickets.filters.show')}
          onClick={toggleFilters}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span>{t('tickets.filters.title')}</span>
          {applied > 0 && (
            <span key={applied} className="tickets-bar__badge" role="img" aria-label={appliedLabel} title={appliedLabel}>
              {applied}
            </span>
          )}
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={['tickets-bar__chevron', open ? 'tickets-bar__chevron--open' : ''].filter(Boolean).join(' ')}
          />
        </button>
        <span className="tickets-bar__sort">
          <span className="tickets-bar__sort-text">
            {sortField === 'activity' ? t('tickets.sort.activity') : t('tickets.sort.created')}
          </span>
          <SortArrow size={14} aria-hidden="true" />
        </span>
        <SearchMenu
          value={search}
          onApply={setSearch}
          open={popover === 'search'}
          onOpenChange={(o) => setPopover(o ? 'search' : null)}
          placeholder={t('search.tickets')}
        />
        <PageSizeMenu
          countText={t('tickets.count').replace('{n}', String(shown)).replace('{total}', String(total))}
          pageSize={pageSize}
          onPageSize={setPageSize}
          open={popover === 'size'}
          onOpenChange={(o) => setPopover(o ? 'size' : null)}
        />
      </div>

      <div id={panelId}>
      <Collapse open={open}>
        <div className="tickets-panel">
          <div className="tickets-panel__section">
            <div className="tickets-panel__head">
              <span className="tickets-panel__label">{t('tickets.filters.status')}</span>
              <span className="tickets-panel__actions">
                <button type="button" className="tickets-link" onClick={() => setStatuses(ALL_TICKET_STATUSES)}>
                  {t('tickets.filters.all')}
                </button>
                <button type="button" className="tickets-link" onClick={clearStatuses}>
                  {t('tickets.filters.clear')}
                </button>
              </span>
            </div>
            <div className="tickets-panel__pills">
              {ALL_TICKET_STATUSES.map((status) => (
                <StatusPill
                  key={status}
                  status={status}
                  label={t(`tickets.status.${status}`)}
                  active={activeStatuses.includes(status)}
                  onClick={() => toggleStatus(status)}
                />
              ))}
            </div>
          </div>

          <div className="tickets-panel__section">
            <span className="tickets-panel__label">{t('tickets.sort.label')}</span>
            <SegmentedControl
              label={t('tickets.sort.label')}
              options={fieldOptions}
              value={sortField}
              onChange={setSortField}
            />
            <SegmentedControl
              label={t('tickets.sort.direction')}
              options={directionOptions}
              value={sortDirection}
              onChange={setSortDirection}
            />
          </div>
        </div>
      </Collapse>
      </div>
    </div>
  )
}
