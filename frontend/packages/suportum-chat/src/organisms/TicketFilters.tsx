import { useId } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useI18n } from '../i18n'
import { Collapse } from '../atoms/Collapse'
import { StatusPill } from '../atoms/StatusPill'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { DEFAULT_ACTIVE_STATUSES, type SortDirection, type TicketSortField } from '../lib/ticketView'
import { ALL_TICKET_STATUSES, type TicketStatus } from '../store/ticketStore'
import { useTicketViewStore } from '../store/ticketViewStore'

interface TicketFiltersProps {
  /** Tickets que pasan el filtro. */
  shown: number
  /** Tickets cargados en total. */
  total: number
}

// Cuantos estados difieren de la seleccion por defecto. Lista vacia = todos los estados.
function changedFilters(active: readonly TicketStatus[]): number {
  const effective = active.length === 0 ? ALL_TICKET_STATUSES : active
  const added = effective.filter((s) => !DEFAULT_ACTIVE_STATUSES.includes(s)).length
  const removed = DEFAULT_ACTIVE_STATUSES.filter((s) => !effective.includes(s)).length
  return added + removed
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

  const changed = changedFilters(activeStatuses)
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
          {changed > 0 && (
            <span className="tickets-bar__badge" aria-label={t('tickets.filters.active').replace('{n}', String(changed))}>
              {changed}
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
        <span className="tickets-bar__count" aria-live="polite">
          {t('tickets.count').replace('{n}', String(shown)).replace('{total}', String(total))}
        </span>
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
