import { useId, useMemo, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n'
import { StatusPill } from '../atoms/StatusPill'
import { FilterBar } from '../molecules/FilterBar'
import { FilterPanel } from '../molecules/FilterPanel'
import { FilterRow } from '../molecules/FilterRow'
import { PageSizeMenu } from '../molecules/PageSizeMenu'
import { SearchMenu } from '../molecules/SearchMenu'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { FAMILY_SWATCH } from '../lib/noteColor'
import {
  COLOR_ALL,
  COLOR_NONE,
  NOTE_SORTS,
  appliedNoteFilterCount,
  colorChoices,
  noteCounter,
  type NoteSort,
} from '../lib/noteView'
import { MAX_NOTES, type Note } from '../lib/notes'
import { fillTemplate } from '../lib/template'
import { useNoteViewStore } from '../store/noteViewStore'

interface NoteFiltersProps {
  /** Todas las notas del usuario (de ellas salen los colores que existen). */
  notes: readonly Note[]
  /** Notas que pasan los filtros (no solo la pagina visible). */
  shown: number
  /** Accion final de la barra ("Nueva nota"), a la derecha en la misma fila. */
  action?: ReactNode
}

const SEARCH_DEBOUNCE_MS = 300

// Barra siempre visible en UNA fila (boton Filtros, busqueda por titulo y contenido, contador unico con el tamano de pagina y la
// accion final) y
// panel plegable con color y orden. Usa los mismos componentes compartidos que Ordenes y Wallet (FilterBar, FilterPanel,
// FilterRow, SearchMenu, PageSizeMenu) y el mismo patron de estado (store de vista en memoria).
export function NoteFilters({ notes, shown, action }: NoteFiltersProps) {
  const { t } = useI18n()
  const panelId = useId()
  const search = useNoteViewStore((s) => s.search)
  const color = useNoteViewStore((s) => s.color)
  const sort = useNoteViewStore((s) => s.sort)
  const pageSize = useNoteViewStore((s) => s.pageSize)
  const open = useNoteViewStore((s) => s.filtersOpen)
  const toggleFilters = useNoteViewStore((s) => s.toggleFilters)
  const setSearch = useNoteViewStore((s) => s.setSearch)
  const setColor = useNoteViewStore((s) => s.setColor)
  const setSort = useNoteViewStore((s) => s.setSort)
  const setPageSize = useNoteViewStore((s) => s.setPageSize)
  const resetFilters = useNoteViewStore((s) => s.resetFilters)
  const [popover, setPopover] = useState<'search' | 'size' | null>(null)

  const choices = useMemo(() => colorChoices(notes, color), [notes, color])
  const applied = appliedNoteFilterCount({ search, color, sort })
  const appliedLabel = t(applied === 1 ? 'notes.filters.activeOne' : 'notes.filters.active').replace('{n}', String(applied))

  const counter = noteCounter({ search, color }, shown, notes.length, MAX_NOTES)
  const countVars: Record<string, string> = counter.mode === 'quota'
    ? { n: String(counter.n), max: String(counter.of) }
    : { n: String(counter.n), total: String(counter.of) }
  const countKey = counter.mode === 'quota' ? 'notes.count' : 'notes.filters.count'

  const sortOptions: { value: NoteSort; label: string }[] = NOTE_SORTS.map((value) => ({
    value,
    label: t(`notes.sort.${value}`),
  }))

  return (
    <div className="filter-box note-bar note-filters">
      <FilterBar
        open={open}
        onToggle={toggleFilters}
        panelId={panelId}
        title={t('notes.filters.title')}
        toggleTitle={open ? t('notes.filters.hide') : t('notes.filters.show')}
        applied={applied}
        appliedLabel={appliedLabel}
      >
        <SearchMenu
          value={search}
          onApply={setSearch}
          open={popover === 'search'}
          onOpenChange={(o) => setPopover(o ? 'search' : null)}
          placeholder={t('search.notes')}
          debounceMs={SEARCH_DEBOUNCE_MS}
        />
        <PageSizeMenu
          countText={fillTemplate(t(countKey), countVars)}
          label={fillTemplate(t(`${countKey}Short`), countVars)}
          pageSize={pageSize}
          onPageSize={setPageSize}
          open={popover === 'size'}
          onOpenChange={(o) => setPopover(o ? 'size' : null)}
        />
        {action}
      </FilterBar>

      <FilterPanel id={panelId} open={open} clearLabel={t('notes.filters.clearAll')} onClear={resetFilters}>
        {choices.families.length > 0 || choices.showUncolored || color !== COLOR_ALL ? (
          <FilterRow label={t('notes.filters.color')}>
            <StatusPill label={t('notes.filters.all')} active={color === COLOR_ALL} onClick={() => setColor(COLOR_ALL)} />
            {choices.families.map(({ family, count }) => (
              <StatusPill
                key={family}
                label={t(`notes.color.families.${family}`)}
                swatch={FAMILY_SWATCH[family]}
                count={count}
                active={color === family}
                onClick={() => setColor(family)}
              />
            ))}
            {choices.showUncolored && (
              <StatusPill
                label={t('notes.color.none')}
                count={choices.uncolored}
                active={color === COLOR_NONE}
                onClick={() => setColor(COLOR_NONE)}
              />
            )}
          </FilterRow>
        ) : null}

        <FilterRow label={t('notes.sort.label')} group={false}>
          <SegmentedControl label={t('notes.sort.label')} options={sortOptions} value={sort} onChange={setSort} />
        </FilterRow>
      </FilterPanel>
    </div>
  )
}
