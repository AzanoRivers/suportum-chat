import { useId, useState } from 'react'
import { ChevronDown, SlidersHorizontal, UserPlus } from 'lucide-react'
import { useI18n } from '../i18n'
import { Collapse } from '../atoms/Collapse'
import { StatusPill } from '../atoms/StatusPill'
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
    label: value === 'all' ? t('common.all') : t(`users.roles.${value}`),
  }))
  const statusOptions: { value: StatusFilter; label: string }[] = STATUS_FILTERS.map((value) => ({
    value,
    label: value === 'all' ? t('common.all') : t(`users.status.${value}`),
  }))

  return (
    <div className="tickets-filters">
      <div className="tickets-bar">
        <button
          type="button"
          className="tickets-bar__toggle"
          aria-expanded={open}
          aria-controls={panelId}
          title={open ? t('users.filters.hide') : t('users.filters.show')}
          onClick={toggleFilters}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span>{t('users.filters.title')}</span>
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
          className="users-bar__invite"
          title={t('users.invite')}
          aria-label={t('users.invite')}
          onClick={onInvite}
        >
          <UserPlus size={16} aria-hidden="true" />
          <span className="users-bar__invite-text">{t('users.invite')}</span>
        </button>
      </div>

      <div id={panelId}>
        <Collapse open={open}>
          <div className="tickets-panel">
            <div className="tickets-panel__section">
              <div className="tickets-panel__head">
                <span className="tickets-panel__label">{t('users.filters.role')}</span>
                <span className="tickets-panel__actions">
                  <button type="button" className="tickets-link" onClick={resetFilters}>
                    {t('users.filters.clear')}
                  </button>
                </span>
              </div>
              <SegmentedControl
                label={t('users.filters.role')}
                options={roleOptions}
                value={roleFilter}
                onChange={setRoleFilter}
              />
            </div>

            <div className="tickets-panel__section">
              <span className="tickets-panel__label">{t('users.filters.status')}</span>
              <SegmentedControl
                label={t('users.filters.status')}
                options={statusOptions}
                value={statusFilter}
                onChange={setStatusFilter}
              />
            </div>

            <div className="tickets-panel__section">
              <span className="tickets-panel__label">{t('users.filters.restriction')}</span>
              <div className="tickets-panel__pills">
                <StatusPill
                  status="error"
                  label={`${t('users.banned.filter')} (${bannedCount})`}
                  active={onlyBanned}
                  onClick={toggleOnlyBanned}
                />
              </div>
            </div>
          </div>
        </Collapse>
      </div>
    </div>
  )
}
