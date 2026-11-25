import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useI18n } from '../i18n'
import { Collapse } from '../atoms/Collapse'
import { StatusPill } from '../atoms/StatusPill'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { PageSizeMenu } from '../molecules/PageSizeMenu'
import { SearchMenu } from '../molecules/SearchMenu'
import {
  appliedInboxFilterCount,
  INBOX_STATUS_FILTERS,
  type InboxStatusFilter,
} from '../lib/inboxView'
import { useInboxViewStore } from '../store/inboxViewStore'

/** Control del popover de la accion: la barra deja abierto uno solo a la vez (busqueda, tamano o accion). */
export interface ActionPopover {
  open: boolean
  onOpenChange: (open: boolean) => void
}

interface InboxFiltersProps {
  /** Chats que pasan los filtros y la busqueda. */
  shown: number
  /** Chats cargados en total. */
  total: number
  /** Chats con mensajes sin leer (contador del filtro de no leidos). */
  unreadCount: number
  /**
   * Hueco al final de la barra para el boton "Iniciar chat directo" (solo staff). Si es una funcion recibe el control del
   * popover de la accion, asi abrirlo cierra la busqueda y el menu de tamano (y al reves).
   */
  actionSlot?: ReactNode | ((popover: ActionPopover) => ReactNode)
}

// Barra siempre visible (boton Filtros, busqueda, conteo y el hueco de la accion, que es el boton de iniciar chat) y panel plegable con estado y no
// leidos. Reutiliza las clases tickets-* de la barra y el panel: el patron visual es el mismo que Tickets y Usuarios.
export function InboxFilters({ shown, total, unreadCount, actionSlot }: InboxFiltersProps) {
  const { t } = useI18n()
  const panelId = useId()
  const statusFilter = useInboxViewStore((s) => s.statusFilter)
  const onlyUnread = useInboxViewStore((s) => s.onlyUnread)
  const open = useInboxViewStore((s) => s.filtersOpen)
  const toggleFilters = useInboxViewStore((s) => s.toggleFilters)
  const setStatusFilter = useInboxViewStore((s) => s.setStatusFilter)
  const toggleOnlyUnread = useInboxViewStore((s) => s.toggleOnlyUnread)
  const resetFilters = useInboxViewStore((s) => s.resetFilters)
  const search = useInboxViewStore((s) => s.search)
  const setSearch = useInboxViewStore((s) => s.setSearch)
  const pageSize = useInboxViewStore((s) => s.pageSize)
  const setPageSize = useInboxViewStore((s) => s.setPageSize)
  // Solo un popover abierto a la vez en la barra: abrir uno cierra el otro.
  const [popover, setPopover] = useState<'search' | 'size' | 'action' | null>(null)

  const applied = appliedInboxFilterCount({ status: statusFilter, onlyUnread })
  const appliedLabel = t(applied === 1 ? 'inbox.filters.activeOne' : 'inbox.filters.active').replace('{n}', String(applied))

  const statusOptions: { value: InboxStatusFilter; label: string }[] = INBOX_STATUS_FILTERS.map((value) => ({
    value,
    label: value === 'all' ? t('common.all') : t(`inbox.filters.${value}`),
  }))

  return (
    <div className="tickets-filters inbox-filters">
      <div className="tickets-bar">
        <button
          type="button"
          className="tickets-bar__toggle"
          aria-expanded={open}
          aria-controls={panelId}
          title={open ? t('inbox.filters.hide') : t('inbox.filters.show')}
          onClick={toggleFilters}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span>{t('inbox.filters.title')}</span>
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
          placeholder={t('search.inbox')}
        />
        <PageSizeMenu
          countText={t('inbox.count').replace('{n}', String(shown)).replace('{total}', String(total))}
          pageSize={pageSize}
          onPageSize={setPageSize}
          open={popover === 'size'}
          onOpenChange={(o) => setPopover(o ? 'size' : null)}
        />
        {typeof actionSlot === 'function'
          ? actionSlot({ open: popover === 'action', onOpenChange: (o) => setPopover(o ? 'action' : null) })
          : actionSlot}
      </div>

      <div id={panelId}>
        <Collapse open={open}>
          <div className="tickets-panel">
            <div className="tickets-panel__section">
              <div className="tickets-panel__head">
                <span className="tickets-panel__label">{t('inbox.filters.status')}</span>
                <span className="tickets-panel__actions">
                  <button type="button" className="tickets-link" onClick={resetFilters}>
                    {t('inbox.filters.clear')}
                  </button>
                </span>
              </div>
              <SegmentedControl
                label={t('inbox.filters.status')}
                options={statusOptions}
                value={statusFilter}
                onChange={setStatusFilter}
              />
            </div>

            <div className="tickets-panel__section">
              <span className="tickets-panel__label">{t('inbox.filters.readState')}</span>
              <div className="tickets-panel__pills">
                <StatusPill
                  label={`${t('inbox.filters.unread')} (${unreadCount})`}
                  active={onlyUnread}
                  onClick={toggleOnlyUnread}
                />
              </div>
            </div>
          </div>
        </Collapse>
      </div>
    </div>
  )
}
