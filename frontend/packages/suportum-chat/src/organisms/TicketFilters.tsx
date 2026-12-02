import { useId, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useI18n } from '../i18n'
import { StatusPill } from '../atoms/StatusPill'
import { FilterBar } from '../molecules/FilterBar'
import { FilterPanel } from '../molecules/FilterPanel'
import { FilterRow } from '../molecules/FilterRow'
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
  const setStatuses = useTicketViewStore((s) => s.setStatuses)
  const resetFilters = useTicketViewStore((s) => s.resetFilters)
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
    <div className="filter-box">
      <FilterBar
        open={open}
        onToggle={toggleFilters}
        panelId={panelId}
        title={t('tickets.filters.title')}
        toggleTitle={open ? t('tickets.filters.hide') : t('tickets.filters.show')}
        applied={applied}
        appliedLabel={appliedLabel}
      >
        <span className="filter-bar__sort">
          <span className="filter-bar__sort-text">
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
      </FilterBar>

      <FilterPanel id={panelId} open={open} clearLabel={t('tickets.filters.clearAll')} onClear={resetFilters}>
        {/* Ocho estados: el atajo "Todos" evita tocar las pildoras una por una. */}
        <FilterRow
          label={t('tickets.filters.status')}
          action={(
            <button type="button" className="filter-link" onClick={() => setStatuses(ALL_TICKET_STATUSES)}>
              {t('tickets.filters.all')}
            </button>
          )}
        >
          {ALL_TICKET_STATUSES.map((status) => (
            <StatusPill
              key={status}
              status={status}
              label={t(`tickets.status.${status}`)}
              active={activeStatuses.includes(status)}
              onClick={() => toggleStatus(status)}
            />
          ))}
        </FilterRow>

        <FilterRow label={t('tickets.sort.label')} group={false}>
          <SegmentedControl label={t('tickets.sort.label')} options={fieldOptions} value={sortField} onChange={setSortField} />
          <SegmentedControl
            label={t('tickets.sort.direction')}
            options={directionOptions}
            value={sortDirection}
            onChange={setSortDirection}
          />
        </FilterRow>
      </FilterPanel>
    </div>
  )
}
