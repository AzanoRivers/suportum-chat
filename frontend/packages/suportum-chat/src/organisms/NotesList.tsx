import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Plus, SearchX, StickyNote } from 'lucide-react'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { Spinner } from '../atoms/Spinner'
import { NoteCard } from '../molecules/NoteCard'
import { Pagination } from '../molecules/Pagination'
import { NoteFilters } from './NoteFilters'
import { useNoteDrag } from '../hooks/useNoteDrag'
import { useListTransition } from '../hooks/useListTransition'
import { useScrollTopOnChange } from '../hooks/useScrollTopOnChange'
import { fetchNotes, moveNoteInPage } from '../lib/notesApi'
import { MAX_NOTES, canCreateNote, positionLabel } from '../lib/notes'
import { canReorderNotes, filterNotes, sortNotes } from '../lib/noteView'
import { clampPage, sliceAt } from '../lib/pagination'
import { useNoteStore } from '../store/noteStore'
import { useNoteViewStore } from '../store/noteViewStore'
import { claimListOwner } from '../store/sessionReset'
import { fillTemplate } from '../lib/template'

interface NotesListProps {
  apiUrl: string
  onOpen: (id: string) => void
  onCreate: () => void
}

// Lista de notas en cuadricula de microtarjetas con una sola barra (filtros, busqueda, contador y "Nueva nota" al final, f34),
// filtros compartidos (busqueda, color, orden) y paginacion en el cliente (f32). Reordenar: arrastre con Pointer Events (hook useNoteDrag) o con el teclado desde el
// asa (flechas), solo con la vista en orden manual y sin filtros, y dentro de la pagina visible (ver lib/notesApi.moveNoteInPage).
// El reorden es optimista y, mientras viaja, crear queda en espera. Las notas se piden al abrir la app y solo viven en memoria.
export function NotesList({ apiUrl, onOpen, onCreate }: NotesListProps) {
  const { t } = useI18n()
  const notes = useNoteStore((s) => s.notes)
  const hasLoaded = useNoteStore((s) => s.hasLoaded)
  const failed = useNoteStore((s) => s.failed)
  const ordering = useNoteStore((s) => s.ordering)
  const reorderFailed = useNoteStore((s) => s.reorderFailed)

  const search = useNoteViewStore((s) => s.search)
  const color = useNoteViewStore((s) => s.color)
  const sort = useNoteViewStore((s) => s.sort)
  const page = useNoteViewStore((s) => s.page)
  const pageSize = useNoteViewStore((s) => s.pageSize)
  const viewChange = useNoteViewStore((s) => s.viewChange)
  const setPage = useNoteViewStore((s) => s.setPage)
  const changePage = useNoteViewStore((s) => s.changePage)
  const resetFilters = useNoteViewStore((s) => s.resetFilters)

  const scrollRef = useRef<HTMLDivElement>(null)
  const itemEls = useRef(new Map<string, HTMLElement>())
  const [announce, setAnnounce] = useState('')
  const [focusId, setFocusId] = useState<string | null>(null)

  useEffect(() => {
    // Si cambio el usuario o el proyecto sin pasar por un token nulo, se descartan las notas del dueno anterior.
    claimListOwner(apiUrl)
    void fetchNotes()
  }, [apiUrl])

  const filtered = useMemo(() => sortNotes(filterNotes(notes, { search, color }), sort), [notes, search, color, sort])
  const total = filtered.length
  const safePage = clampPage(page, total, pageSize)
  useEffect(() => {
    if (hasLoaded && safePage !== page) setPage(safePage)
  }, [hasLoaded, safePage, page, setPage])
  const pageNotes = useMemo(() => sliceAt(filtered, safePage, pageSize), [filtered, safePage, pageSize])
  useScrollTopOnChange(scrollRef, `${safePage}:${pageSize}`)
  const grid = useListTransition(pageNotes, viewChange, true)

  // Reordenar solo con orden manual y sin busqueda ni color: si no, la posicion que se ve no es la real. Tampoco mientras la
  // grilla muestra la salida de la transicion (las tarjetas congeladas ya no son las de la pagina).
  const reorderable = canReorderNotes({ search, color, sort })
  const dragEnabled = hasLoaded && reorderable && pageNotes.length > 1 && grid.shown === pageNotes
  const filtering = !reorderable
  const ids = useMemo(() => pageNotes.map((n) => n.id), [pageNotes])

  const onMove = useCallback((from: number, to: number) => {
    const id = moveNoteInPage(safePage, pageSize, from, to)
    if (id === null) return
    const all = useNoteStore.getState().notes
    const moved = all.find((n) => n.id === id)
    const base = (safePage - 1) * pageSize
    const last = Math.min(pageSize, all.length - base) - 1
    const { position, total: count } = positionLabel(base + Math.max(0, Math.min(last, to)), all.length)
    setAnnounce(fillTemplate(t('notes.moved'), { title: moved?.title ?? '', n: String(position), total: String(count) }))
  }, [t, safePage, pageSize])

  const { drag, onCardPointerDown, consumeDragClick } = useNoteDrag({
    ids, scrollRef, itemEls, onMove, enabled: dragEnabled,
  })

  const keyMove = (index: number, direction: -1 | 1) => {
    if (!dragEnabled) return
    const id = pageNotes[index]?.id ?? null
    onMove(index, index + direction)
    if (id) {
      setFocusId(id)
      requestAnimationFrame(() => setFocusId(null))
    }
  }

  const canCreate = canCreateNote(notes.length)
  const loadFeedback = useMemo<Feedback | null>(
    () => (failed && !hasLoaded
      ? { type: 'error', message: t('notes.loadError'), action: { label: t('notes.retry'), onClick: () => { void fetchNotes() } } }
      : null),
    [failed, hasLoaded, t],
  )
  const reorderFeedback = useMemo<Feedback | null>(
    () => (reorderFailed ? { type: 'error', message: t('notes.reorderError') } : null),
    [reorderFailed, t],
  )

  const newButton = (
    <button
      type="button"
      className="filter-bar__action note-new"
      title={t('notes.new')}
      aria-label={t('notes.new')}
      disabled={!canCreate || ordering}
      onClick={onCreate}
    >
      <Plus size={16} aria-hidden="true" />
      <span className="note-new__text">{t('notes.new')}</span>
    </button>
  )

  return (
    <div className="notes-view" data-menu-bounds>
      {hasLoaded && notes.length > 0 ? (
        <NoteFilters notes={notes} shown={total} action={newButton} />
      ) : (
        <div className="filter-box note-bar">
          <div className="filter-bar note-bar__solo">{newButton}</div>
        </div>
      )}

      <FeedbackBanner feedback={loadFeedback} effect="none" />
      <FeedbackBanner feedback={reorderFeedback} effect="none" />
      {!canCreate && <p className="notes-limit">{t('notes.limit').replace('{max}', String(MAX_NOTES))}</p>}

      {filtering && notes.length > 1 && <p className="notes-hint">{t('notes.filters.reorderOff')}</p>}

      <p id="notes-reorder-hint" className="notes-sr">{t('notes.reorderHint')}</p>
      <div className="notes-sr" role="status" aria-live="polite">{announce}</div>

      <div ref={scrollRef} className="notes-scroll smooth-scroll">
        {!hasLoaded && !failed && (
          <div className="notes-state"><Spinner size="md" label={t('common.loading')} /></div>
        )}

        {hasLoaded && notes.length === 0 && (
          <div className="notes-state">
            <StickyNote size={32} strokeWidth={1.5} aria-hidden="true" />
            <span className="notes-state__text">{t('notes.empty')}</span>
            <button type="button" className="notes-btn notes-btn--primary" onClick={onCreate}>
              <Plus size={16} aria-hidden="true" />
              <span>{t('notes.new')}</span>
            </button>
          </div>
        )}

        {hasLoaded && notes.length > 0 && total === 0 && (
          <div className="notes-state tx-fade-in">
            <SearchX size={32} strokeWidth={1.5} aria-hidden="true" />
            <span className="notes-state__text">{t('notes.filters.noMatch')}</span>
            <button type="button" className="filter-link filter-link--solid" onClick={resetFilters}>
              {t('notes.filters.clearAll')}
            </button>
          </div>
        )}

        {grid.shown.length > 0 && (
          <ul
            className={['notes-grid', grid.className, drag ? 'notes-grid--dragging' : ''].filter(Boolean).join(' ')}
            style={{ '--tx-step': grid.step } as CSSProperties}
          >
            {grid.shown.map((note, index) => {
              const lifted = drag?.id === note.id
              const offset = drag
                ? lifted ? { dx: drag.dx, dy: drag.dy } : drag.shifts[drag.indexById[note.id]] ?? null
                : null
              return (
                <NoteCard
                  key={note.id}
                  note={note}
                  lifted={lifted}
                  dragging={drag !== null}
                  offset={offset}
                  index={index}
                  reorderable={dragEnabled}
                  focusHandle={focusId === note.id}
                  cardRef={(el) => {
                    if (el) itemEls.current.set(note.id, el)
                    else itemEls.current.delete(note.id)
                  }}
                  onOpen={() => onOpen(note.id)}
                  onPointerDown={(e, viaHandle) => onCardPointerDown(e, note.id, viaHandle)}
                  onKeyMove={(direction) => keyMove(index, direction)}
                  consumeDragClick={consumeDragClick}
                />
              )
            })}
          </ul>
        )}
      </div>

      <Pagination page={safePage} total={total} pageSize={pageSize} onPage={changePage} />
    </div>
  )
}
