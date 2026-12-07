import { useId, useState } from 'react'
import { Link2, Plus, UserCheck } from 'lucide-react'
import { useI18n } from '../i18n'
import { FeedbackBanner } from '../atoms/FeedbackBanner'
import { StatusPill } from '../atoms/StatusPill'
import { ExportButton } from '../molecules/ExportButton'
import { FilterBar } from '../molecules/FilterBar'
import { FilterPanel } from '../molecules/FilterPanel'
import { FilterRow } from '../molecules/FilterRow'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { PageSizeMenu } from '../molecules/PageSizeMenu'
import { SearchMenu } from '../molecules/SearchMenu'
import { ORDER_SEARCH_DEBOUNCE_MS, orderExportParams } from '../lib/orderQuery'
import { PAYMENT_FILTER_VALUES } from '../lib/orderExecution'
import {
  ALL_ORDER_STATUSES,
  appliedOrderFilterCount,
  ASSIGNMENT_FILTERS,
  ORDER_SORT_FIELDS,
  PRIORITY_FILTERS,
  SOURCE_FILTERS,
  toggleMineAssignment,
  type AssignmentFilter,
  type OrderSortDirection,
  type OrderSortField,
} from '../lib/orderView'
import type { OrderStatus } from '../lib/orderDetails'
import { useExcelExport } from '../hooks/useExcelExport'
import { useOrderViewStore } from '../store/orderViewStore'

export type OrdersMode = 'staff' | 'client'

interface OrderFiltersProps {
  mode: OrdersMode
  /** Ordenes que pasan todos los filtros (total del servidor, no solo la pagina). */
  shown: number
  /** Ordenes que pasan todos los filtros salvo el de estado (suma de los contadores). */
  total: number
  /** Cantidad por estado que da el servidor (con todos los filtros menos el de estado). */
  statusCounts: Record<OrderStatus, number>
  /** Tipos que da el servidor (con todos los filtros menos el de tipo), ya ordenados. */
  types: readonly string[]
  /** Solo en modo client: abre el formulario de una orden nueva. */
  onCreate?: () => void
  /** Solo en modo client: abre el dialogo para vincular una compra. */
  onClaim?: (opener: HTMLElement) => void
}

// Barra siempre visible (boton Filtros, busqueda, conteo y, para el cliente, "Nueva orden") y panel plegable con
// estado, tipo, prioridad, asignacion (solo staff) y orden. Reutiliza las clases tickets-* de la barra y el panel.
export function OrderFilters({ mode, shown, total, statusCounts, types, onCreate, onClaim }: OrderFiltersProps) {
  const { t } = useI18n()
  const panelId = useId()
  const statuses = useOrderViewStore((s) => s.statuses)
  const typeFilter = useOrderViewStore((s) => s.types)
  const priority = useOrderViewStore((s) => s.priority)
  const assignment = useOrderViewStore((s) => s.assignment)
  const source = useOrderViewStore((s) => s.source)
  const paymentStates = useOrderViewStore((s) => s.paymentStates)
  const togglePaymentState = useOrderViewStore((s) => s.togglePaymentState)
  const sortField = useOrderViewStore((s) => s.sortField)
  const sortDirection = useOrderViewStore((s) => s.sortDirection)
  const open = useOrderViewStore((s) => s.filtersOpen)
  const toggleFilters = useOrderViewStore((s) => s.toggleFilters)
  const toggleStatus = useOrderViewStore((s) => s.toggleStatus)
  const toggleType = useOrderViewStore((s) => s.toggleType)
  const setPriority = useOrderViewStore((s) => s.setPriority)
  const setAssignment = useOrderViewStore((s) => s.setAssignment)
  const setSource = useOrderViewStore((s) => s.setSource)
  const setSortField = useOrderViewStore((s) => s.setSortField)
  const setSortDirection = useOrderViewStore((s) => s.setSortDirection)
  const resetFilters = useOrderViewStore((s) => s.resetFilters)
  const search = useOrderViewStore((s) => s.search)
  const setSearch = useOrderViewStore((s) => s.setSearch)
  const pageSize = useOrderViewStore((s) => s.pageSize)
  const setPageSize = useOrderViewStore((s) => s.setPageSize)
  // Solo un popover abierto a la vez en la barra: abrir uno cierra el otro.
  const [popover, setPopover] = useState<'search' | 'size' | null>(null)

  const orderExport = useExcelExport('orders')

  const staff = mode === 'staff'
  const mine = assignment === 'mine'
  const mineLabel = t('orders.assignment.mine')
  const applied = appliedOrderFilterCount({ statuses, types: typeFilter, priority, assignment, source, paymentStates }, staff)
  const appliedLabel = t(applied === 1 ? 'orders.filters.activeOne' : 'orders.filters.active').replace('{n}', String(applied))

  const assignmentOptions: { value: AssignmentFilter; label: string }[] = ASSIGNMENT_FILTERS.map((value) => ({
    value,
    label: t(`orders.assignment.${value}`),
  }))
  const fieldOptions: { value: OrderSortField; label: string }[] = ORDER_SORT_FIELDS.map((value) => ({
    value,
    label: t(`orders.sort.${value}`),
  }))
  // Los textos del sentido se adaptan al campo: fechas "mas recientes/antiguas", importe y prioridad "mayor/menor".
  const byDate = sortField === 'activity' || sortField === 'created'
  const byEstimate = sortField === 'estimated'
  // La entrega estimada se ordena de la mas proxima a la mas lejana (asc) o al reves (desc).
  const directionOptions: { value: OrderSortDirection; label: string }[] = byEstimate
    ? [
        { value: 'asc', label: t('orders.sort.soonest') },
        { value: 'desc', label: t('orders.sort.latest') },
      ]
    : [
        { value: 'desc', label: t(byDate ? 'orders.sort.newest' : 'orders.sort.highest') },
        { value: 'asc', label: t(byDate ? 'orders.sort.oldest' : 'orders.sort.lowest') },
      ]

  return (
    <div className="filter-box order-filters">
      <FilterBar
        open={open}
        onToggle={toggleFilters}
        panelId={panelId}
        title={t('orders.filters.title')}
        toggleTitle={open ? t('orders.filters.hide') : t('orders.filters.show')}
        applied={applied}
        appliedLabel={appliedLabel}
      >
        {staff && (
          <button
            type="button"
            className={['status-pill', 'order-mine', mine ? 'status-pill--active' : ''].filter(Boolean).join(' ')}
            aria-pressed={mine}
            title={mineLabel}
            aria-label={mineLabel}
            onClick={() => setAssignment(toggleMineAssignment(assignment))}
          >
            <UserCheck size={16} aria-hidden="true" />
            <span className="order-mine__text">{mineLabel}</span>
          </button>
        )}
        <SearchMenu
          value={search}
          onApply={setSearch}
          open={popover === 'search'}
          onOpenChange={(o) => setPopover(o ? 'search' : null)}
          placeholder={t('search.orders')}
          debounceMs={ORDER_SEARCH_DEBOUNCE_MS}
        />
        <PageSizeMenu
          label={String(pageSize)}
          countText={t('orders.count').replace('{n}', String(shown)).replace('{total}', String(total))}
          pageSize={pageSize}
          onPageSize={setPageSize}
          open={popover === 'size'}
          onOpenChange={(o) => setPopover(o ? 'size' : null)}
        />
        {staff && (
          <ExportButton
            busy={orderExport.busy}
            disabled={shown === 0}
            onExport={(opener) => {
              void orderExport.run(
                orderExportParams({ statuses, types: typeFilter, priority, assignment, source, paymentStates, search, sortField, sortDirection }, true),
                opener,
              )
            }}
          />
        )}
        {!staff && onClaim && (
          <button
            type="button"
            className="filter-bar__action filter-bar__action--secondary"
            title={t('orders.claim.open')}
            aria-label={t('orders.claim.open')}
            onClick={(e) => onClaim(e.currentTarget)}
          >
            <Link2 size={16} aria-hidden="true" />
          </button>
        )}
        {!staff && onCreate && (
          <button
            type="button"
            className="filter-bar__action"
            title={t('orders.newOrder')}
            aria-label={t('orders.newOrder')}
            onClick={onCreate}
          >
            <Plus size={16} aria-hidden="true" />
            <span>{t('orders.newOrder')}</span>
          </button>
        )}
      </FilterBar>

      {staff && <FeedbackBanner feedback={orderExport.feedback} effect="none" />}

      <FilterPanel id={panelId} open={open} clearLabel={t('orders.filters.clearAll')} onClear={resetFilters}>
        <FilterRow label={t('orders.filters.status')}>
          {ALL_ORDER_STATUSES.map((status) => (
            <StatusPill
              key={status}
              status={status}
              label={`${t(`orders.status.${status}`)} (${statusCounts[status]})`}
              active={statuses.includes(status)}
              onClick={() => toggleStatus(status)}
            />
          ))}
        </FilterRow>

        {types.length > 0 && (
          <FilterRow label={t('orders.filters.type')}>
            {types.map((type) => (
              <StatusPill key={type} label={type} active={typeFilter.includes(type)} onClick={() => toggleType(type)} />
            ))}
          </FilterRow>
        )}

        <FilterRow label={t('orders.filters.priority')}>
          {PRIORITY_FILTERS.map((value) => (
            <StatusPill
              key={value}
              status={value === 'all' ? undefined : `prio-${value}`}
              label={value === 'all' ? t('orders.filters.all') : t(`orders.priority.${value}`)}
              active={priority === value}
              onClick={() => setPriority(value)}
            />
          ))}
        </FilterRow>

        {staff && (
          <FilterRow label={t('orders.filters.assignment')} group={false}>
            <SegmentedControl
              label={t('orders.filters.assignment')}
              options={assignmentOptions}
              value={assignment}
              onChange={setAssignment}
            />
          </FilterRow>
        )}

        {staff && (
          <FilterRow label={t('orders.filters.source')}>
            {SOURCE_FILTERS.map((value) => (
              <StatusPill
                key={value}
                label={t(`orders.source.${value}`)}
                active={source === value}
                onClick={() => setSource(value)}
              />
            ))}
          </FilterRow>
        )}

        {staff && (
          <FilterRow label={t('orders.filters.payment')}>
            {PAYMENT_FILTER_VALUES.map((value) => (
              <StatusPill
                key={value}
                status={value === 'none' ? undefined : `pay-${value}`}
                label={t(`orders.payState.${value}`)}
                active={paymentStates.includes(value)}
                onClick={() => togglePaymentState(value)}
              />
            ))}
          </FilterRow>
        )}

        <FilterRow label={t('orders.sort.label')} group={false}>
          <SegmentedControl label={t('orders.sort.label')} options={fieldOptions} value={sortField} onChange={setSortField} />
          <SegmentedControl
            label={t('orders.sort.direction')}
            options={directionOptions}
            value={sortDirection}
            onChange={setSortDirection}
          />
        </FilterRow>
      </FilterPanel>
    </div>
  )
}
