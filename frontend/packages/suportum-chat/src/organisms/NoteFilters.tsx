import { useId, useMemo, useState } from 'react'
import { useI18n } from '../i18n'
import { StatusPill } from '../atoms/StatusPill'
import { FilterBar } from '../molecules/FilterBar'
import { FilterPanel } from '../molecules/FilterPanel'
import { FilterRow } from '../molecules/FilterRow'
import { PageSizeMenu } from '../molecules/PageSizeMenu'
import { SearchMenu } from '../molecules/SearchMenu'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { QUICK_COLORS } from '../lib/noteColor'
import {
  COLOR_ALL,
  COLOR_NONE,
  NOTE_SORTS,
  appliedNoteFilterCount,
  colorChoices,
  type NoteSort,
} from '../lib/noteView'
import type { Note } from '../lib/notes'
import { fillTemplate } from '../lib/template'
import { useNoteViewStore } from '../store/noteViewStore'

interface NoteFiltersProps {
  /** Todas las notas del usuario (de ellas salen los colores que existen). */
  notes: readonly Note[]
  /** Notas que pasan los filtros (no solo la pagina visible). */
  shown: number
}

const SEARCH_DEBOUNCE_MS = 300

// Barra siempre visible (boton Filtros, busqueda por titulo y contenido y conteo "N de M notas" con el tamano de pagina) y
// panel plegable con color y orden. Usa los mismos componentes compartidos que Ordenes y Wallet (FilterBar, FilterPanel,
// FilterRow, SearchMenu, PageSizeMenu) y el mismo patron de estado (store de vista en memoria).
export function NoteFilters({ notes, shown }: NoteFiltersProps) {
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

  const colorName = (hex: string): string => {
    const quick = QUICK_COLORS.find((c) => c.hex === hex)
    return quick ? t(`notes.color.names.${quick.id}`) : hex.toUpperCase()
  }

  const sortOptions: { value: NoteSort; label: string }[] = NOTE_SORTS.map((value) => ({
    value,
    label: t(`notes.sort.${value}`),
  }))

  return (
    <div className="filter-box">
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
          countText={fillTemplate(t('notes.filters.count'), { n: String(shown), total: String(notes.length) })}
          pageSize={pageSize}
          onPageSize={setPageSize}
          open={popover === 'size'}
          onOpenChange={(o) => setPopover(o ? 'size' : null)}
        />
      </FilterBar>

      <FilterPanel id={panelId} open={open} clearLabel={t('notes.filters.clearAll')} onClear={resetFilters}>
        {choices.colors.length > 0 || color !== COLOR_ALL ? (
          <FilterRow label={t('notes.filters.color')}>
            <StatusPill label={t('notes.filters.all')} active={color === COLOR_ALL} onClick={() => setColor(COLOR_ALL)} />
            {choices.colors.map((hex) => (
              <StatusPill
                key={hex}
                label={colorName(hex)}
                swatch={hex}
                swatchOnly
                active={color === hex}
                onClick={() => setColor(hex)}
              />
            ))}
            {choices.hasUncolored && (
              <StatusPill label={t('notes.color.none')} active={color === COLOR_NONE} onClick={() => setColor(COLOR_NONE)} />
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
