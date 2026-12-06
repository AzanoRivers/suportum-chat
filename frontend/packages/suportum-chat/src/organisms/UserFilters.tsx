import { useId, useState } from 'react'
import { UserPlus } from 'lucide-react'
import { useI18n } from '../i18n'
import { StatusPill } from '../atoms/StatusPill'
import { FilterBar } from '../molecules/FilterBar'
import { FilterPanel } from '../molecules/FilterPanel'
import { FilterRow } from '../molecules/FilterRow'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { PageSizeMenu } from '../molecules/PageSizeMenu'
import { SearchMenu } from '../molecules/SearchMenu'
import {
  appliedUserFilterCount,
  ROLE_FILTERS,
  STATUS_FILTERS,
  type RoleFilter,
  type StatusFilter,
} from '../lib/userView'
import { useUserViewStore } from '../store/userViewStore'
import { useRoleName } from '../hooks/useRoleName'

interface UserFiltersProps {
  /** Personas que pasan los filtros. */
  shown: number
  /** Personas cargadas en total. */
  total: number
  /** Personas con un bloqueo vigente (contador del filtro de bloqueados). */
  bannedCount: number
  onInvite: () => void
}

// Barra siempre visible (boton Filtros, conteo e invitar) y panel plegable con rol, estado y bloqueados.
// Reutiliza las clases tickets-* de la barra y el panel: el patron visual es el mismo que el de Tickets.
export function UserFilters({ shown, total, bannedCount, onInvite }: UserFiltersProps) {
  const { t } = useI18n()
  const roleName = useRoleName()
  const panelId = useId()
  const roleFilter = useUserViewStore((s) => s.roleFilter)
  const statusFilter = useUserViewStore((s) => s.statusFilter)
  const onlyBanned = useUserViewStore((s) => s.onlyBanned)
  const open = useUserViewStore((s) => s.filtersOpen)
  const toggleFilters = useUserViewStore((s) => s.toggleFilters)
  const setRoleFilter = useUserViewStore((s) => s.setRoleFilter)
  const setStatusFilter = useUserViewStore((s) => s.setStatusFilter)
  const toggleOnlyBanned = useUserViewStore((s) => s.toggleOnlyBanned)
  const resetFilters = useUserViewStore((s) => s.resetFilters)
  const search = useUserViewStore((s) => s.search)
  const setSearch = useUserViewStore((s) => s.setSearch)
  const pageSize = useUserViewStore((s) => s.pageSize)
  const setPageSize = useUserViewStore((s) => s.setPageSize)
  // Solo un popover abierto a la vez en la barra: abrir uno cierra el otro.
  const [popover, setPopover] = useState<'search' | 'size' | null>(null)

  const applied = appliedUserFilterCount({ role: roleFilter, status: statusFilter, onlyBanned })
  const appliedLabel = t(applied === 1 ? 'users.filters.activeOne' : 'users.filters.active').replace('{n}', String(applied))

  const roleOptions: { value: RoleFilter; label: string }[] = ROLE_FILTERS.map((value) => ({
    value,
    label: value === 'all' ? t('common.all') : roleName(value),
  }))
  const statusOptions: { value: StatusFilter; label: string }[] = STATUS_FILTERS.map((value) => ({
    value,
    label: value === 'all' ? t('common.all') : t(`users.status.${value}`),
  }))

  return (
    <div className="filter-box">
      <FilterBar
        open={open}
        onToggle={toggleFilters}
        panelId={panelId}
        title={t('users.filters.title')}
        toggleTitle={open ? t('users.filters.hide') : t('users.filters.show')}
        applied={applied}
        appliedLabel={appliedLabel}
      >
        <SearchMenu
          value={search}
          onApply={setSearch}
          open={popover === 'search'}
          onOpenChange={(o) => setPopover(o ? 'search' : null)}
          placeholder={t('search.users')}
        />
        <PageSizeMenu
          countText={t('users.count').replace('{n}', String(shown)).replace('{total}', String(total))}
          pageSize={pageSize}
          onPageSize={setPageSize}
          open={popover === 'size'}
          onOpenChange={(o) => setPopover(o ? 'size' : null)}
        />
        <button
          type="button"
          className="filter-bar__action"
          title={t('users.invite')}
          aria-label={t('users.invite')}
          onClick={onInvite}
        >
          <UserPlus size={16} aria-hidden="true" />
          <span>{t('users.invite')}</span>
        </button>
      </FilterBar>

      <FilterPanel id={panelId} open={open} clearLabel={t('users.filters.clearAll')} onClear={resetFilters}>
        <FilterRow label={t('users.filters.role')} group={false}>
          <SegmentedControl label={t('users.filters.role')} options={roleOptions} value={roleFilter} onChange={setRoleFilter} />
        </FilterRow>
        <FilterRow label={t('users.filters.status')} group={false}>
          <SegmentedControl
            label={t('users.filters.status')}
            options={statusOptions}
            value={statusFilter}
            onChange={setStatusFilter}
          />
        </FilterRow>
        <FilterRow label={t('users.filters.restriction')}>
          <StatusPill
            status="error"
            label={`${t('users.banned.filter')} (${bannedCount})`}
            active={onlyBanned}
            onClick={toggleOnlyBanned}
          />
        </FilterRow>
      </FilterPanel>
    </div>
  )
}
