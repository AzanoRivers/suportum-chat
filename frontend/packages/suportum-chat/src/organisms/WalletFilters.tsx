import { useId, useState } from 'react'
import { useI18n } from '../i18n'
import { FeedbackBanner } from '../atoms/FeedbackBanner'
import { StatusPill } from '../atoms/StatusPill'
import { ExportButton } from '../molecules/ExportButton'
import { FilterBar } from '../molecules/FilterBar'
import { FilterPanel } from '../molecules/FilterPanel'
import { FilterRow } from '../molecules/FilterRow'
import { PageSizeMenu } from '../molecules/PageSizeMenu'
import { SearchMenu } from '../molecules/SearchMenu'
import { SegmentedControl } from '../molecules/SegmentedControl'
import {
  WALLET_KIND_FILTERS,
  WALLET_SORT_FIELDS,
  appliedWalletFilterCount,
  otherAccountId,
  walletExportParams,
  type WalletSortDirection,
  type WalletSortField,
} from '../lib/walletQuery'
import { useExcelExport } from '../hooks/useExcelExport'
import { useAuthStore } from '../store/authStore'
import { useWalletViewStore } from '../store/walletViewStore'

interface WalletFiltersProps {
  /** Movimientos que pasan todos los filtros (total del servidor, no solo la pagina). */
  shown: number
  /** Monedas conocidas de la cuenta (pildoras del filtro de moneda). */
  currencies: readonly string[]
}

const SEARCH_DEBOUNCE_MS = 300

// Barra siempre visible (boton Filtros, busqueda por concepto y conteo con tamano de pagina) y panel plegable con tipo,
// moneda, rango de fechas y orden. Usa los componentes compartidos de f21 (FilterBar, FilterPanel, FilterRow).
export function WalletFilters({ shown, currencies }: WalletFiltersProps) {
  const { t } = useI18n()
  const panelId = useId()
  const dateFromId = useId()
  const dateToId = useId()
  const kind = useWalletViewStore((s) => s.kind)
  const currency = useWalletViewStore((s) => s.currency)
  const from = useWalletViewStore((s) => s.from)
  const to = useWalletViewStore((s) => s.to)
  const search = useWalletViewStore((s) => s.search)
  const sortField = useWalletViewStore((s) => s.sortField)
  const sortDirection = useWalletViewStore((s) => s.sortDirection)
  const pageSize = useWalletViewStore((s) => s.pageSize)
  const open = useWalletViewStore((s) => s.filtersOpen)
  const toggleFilters = useWalletViewStore((s) => s.toggleFilters)
  const setKind = useWalletViewStore((s) => s.setKind)
  const setCurrency = useWalletViewStore((s) => s.setCurrency)
  const setRange = useWalletViewStore((s) => s.setRange)
  const setSearch = useWalletViewStore((s) => s.setSearch)
  const setSortField = useWalletViewStore((s) => s.setSortField)
  const setSortDirection = useWalletViewStore((s) => s.setSortDirection)
  const setPageSize = useWalletViewStore((s) => s.setPageSize)
  const resetFilters = useWalletViewStore((s) => s.resetFilters)
  const [popover, setPopover] = useState<'search' | 'size' | null>(null)
  const role = useAuthStore((s) => s.role)
  const ownId = useAuthStore((s) => s.userId)
  const accountId = useWalletViewStore((s) => s.accountId)
  const walletExport = useExcelExport('wallet')
  // Solo staff (admin y agente) exporta; el cliente no ve el boton.
  const canExport = role === 'admin' || role === 'agent'

  const applied = appliedWalletFilterCount({ kind, currency, from, to, search })
  const appliedLabel = t(applied === 1 ? 'wallet.filters.activeOne' : 'wallet.filters.active').replace('{n}', String(applied))

  const fieldOptions: { value: WalletSortField; label: string }[] = WALLET_SORT_FIELDS.map((value) => ({
    value,
    label: t(`wallet.sort.${value}`),
  }))
  const byDate = sortField === 'created'
  const directionOptions: { value: WalletSortDirection; label: string }[] = [
    { value: 'desc', label: t(byDate ? 'wallet.sort.newest' : 'wallet.sort.highest') },
    { value: 'asc', label: t(byDate ? 'wallet.sort.oldest' : 'wallet.sort.lowest') },
  ]

  return (
    <div className="filter-box">
      <FilterBar
        open={open}
        onToggle={toggleFilters}
        panelId={panelId}
        title={t('wallet.filters.title')}
        toggleTitle={open ? t('wallet.filters.hide') : t('wallet.filters.show')}
        applied={applied}
        appliedLabel={appliedLabel}
      >
        <SearchMenu
          value={search}
          onApply={setSearch}
          open={popover === 'search'}
          onOpenChange={(o) => setPopover(o ? 'search' : null)}
          placeholder={t('search.wallet')}
          debounceMs={SEARCH_DEBOUNCE_MS}
        />
        <PageSizeMenu
          label={String(pageSize)}
          countText={t(shown === 1 ? 'wallet.countOne' : 'wallet.count').replace('{n}', String(shown))}
          pageSize={pageSize}
          onPageSize={setPageSize}
          open={popover === 'size'}
          onOpenChange={(o) => setPopover(o ? 'size' : null)}
        />
        {canExport && (
          <ExportButton
            busy={walletExport.busy}
            disabled={shown === 0}
            onExport={(opener) => {
              void walletExport.run(
                walletExportParams({ kind, currency, from, to, search, sortField, sortDirection }, otherAccountId(role, accountId, ownId)),
                opener,
              )
            }}
          />
        )}
      </FilterBar>

      {canExport && <FeedbackBanner feedback={walletExport.feedback} effect="none" />}

      <FilterPanel id={panelId} open={open} clearLabel={t('wallet.filters.clearAll')} onClear={resetFilters}>
        <FilterRow label={t('wallet.filters.type')}>
          {WALLET_KIND_FILTERS.map((value) => (
            <StatusPill
              key={value}
              status={value === 'all' ? undefined : `wallet-${value}`}
              label={value === 'all' ? t('wallet.filters.all') : t(value === 'asset' ? 'wallet.filters.assets' : 'wallet.filters.liabilities')}
              active={kind === value}
              onClick={() => setKind(value)}
            />
          ))}
        </FilterRow>

        {currencies.length > 1 || currency !== 'all' ? (
          <FilterRow label={t('wallet.filters.currency')}>
            <StatusPill label={t('wallet.filters.all')} active={currency === 'all'} onClick={() => setCurrency('all')} />
            {currencies.map((code) => (
              <StatusPill key={code} label={code} active={currency === code} onClick={() => setCurrency(code)} />
            ))}
          </FilterRow>
        ) : null}

        <FilterRow label={t('wallet.filters.dates')}>
          <label className="wallet-date" htmlFor={dateFromId}>
            <span className="wallet-date__label">{t('wallet.filters.from')}</span>
            <input
              id={dateFromId}
              type="date"
              className="field-input wallet-date__input"
              value={from}
              max={to !== '' ? to : undefined}
              onChange={(e) => setRange(e.target.value, to)}
            />
          </label>
          <label className="wallet-date" htmlFor={dateToId}>
            <span className="wallet-date__label">{t('wallet.filters.to')}</span>
            <input
              id={dateToId}
              type="date"
              className="field-input wallet-date__input"
              value={to}
              min={from !== '' ? from : undefined}
              onChange={(e) => setRange(from, e.target.value)}
            />
          </label>
        </FilterRow>

        <FilterRow label={t('wallet.sort.label')} group={false}>
          <SegmentedControl label={t('wallet.sort.label')} options={fieldOptions} value={sortField} onChange={setSortField} />
          <SegmentedControl
            label={t('wallet.sort.direction')}
            options={directionOptions}
            value={sortDirection}
            onChange={setSortDirection}
          />
        </FilterRow>
      </FilterPanel>
    </div>
  )
}
