import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, StickyNote } from 'lucide-react'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { Spinner } from '../atoms/Spinner'
import { NoteCard } from '../molecules/NoteCard'
import { useNoteDrag } from '../hooks/useNoteDrag'
import { fetchNotes, moveNote } from '../lib/notesApi'
import { MAX_NOTES, canCreateNote, positionLabel } from '../lib/notes'
import { useNoteStore } from '../store/noteStore'
import { claimListOwner } from '../store/sessionReset'
import { fillTemplate } from '../lib/template'

interface NotesListProps {
  apiUrl: string
  onOpen: (id: string) => void
  onCreate: () => void
}

// Lista de notas en cuadricula de microtarjetas con boton "Nueva nota" fijo en la barra. Reordenar: arrastre con Pointer Events
// (hook useNoteDrag) o con el teclado desde el asa (flechas). El reorden es optimista (ver lib/notesApi.moveNote) y, mientras
// viaja, crear queda en espera. Las notas se piden al abrir la app y solo viven en memoria.
export function NotesList({ apiUrl, onOpen, onCreate }: NotesListProps) {
  const { t } = useI18n()
  const notes = useNoteStore((s) => s.notes)
  const hasLoaded = useNoteStore((s) => s.hasLoaded)
  const failed = useNoteStore((s) => s.failed)
  const ordering = useNoteStore((s) => s.ordering)
  const reorderFailed = useNoteStore((s) => s.reorderFailed)

  const scrollRef = useRef<HTMLDivElement>(null)
  const itemEls = useRef(new Map<string, HTMLElement>())
  const [announce, setAnnounce] = useState('')
  const [focusId, setFocusId] = useState<string | null>(null)

  useEffect(() => {
    // Si cambio el usuario o el proyecto sin pasar por un token nulo, se descartan las notas del dueno anterior.
    claimListOwner(apiUrl)
    void fetchNotes()
  }, [apiUrl])

  const ids = useMemo(() => notes.map((n) => n.id), [notes])

  const onMove = useCallback((from: number, to: number) => {
    const id = moveNote(from, to)
    if (id === null) return
    const moved = useNoteStore.getState().notes.find((n) => n.id === id)
    const { position, total } = positionLabel(to, useNoteStore.getState().notes.length)
    setAnnounce(fillTemplate(t('notes.moved'), { title: moved?.title ?? '', n: String(position), total: String(total) }))
  }, [t])

  const { drag, onCardPointerDown, consumeDragClick } = useNoteDrag({
    ids, scrollRef, itemEls, onMove, enabled: hasLoaded && notes.length > 1,
  })

  const keyMove = (index: number, direction: -1 | 1) => {
    const id = notes[index]?.id ?? null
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

  return (
    <div className="notes-view">
      <div className="notes-bar">
        <span className="notes-bar__count">
          {hasLoaded ? t('notes.count').replace('{n}', String(notes.length)).replace('{max}', String(MAX_NOTES)) : ''}
        </span>
        <button
          type="button"
          className="notes-btn notes-btn--primary"
          disabled={!canCreate || ordering}
          onClick={onCreate}
        >
          <Plus size={16} aria-hidden="true" />
          <span>{t('notes.new')}</span>
        </button>
      </div>

      <FeedbackBanner feedback={loadFeedback} effect="none" />
      <FeedbackBanner feedback={reorderFeedback} effect="none" />
      {!canCreate && <p className="notes-limit">{t('notes.limit').replace('{max}', String(MAX_NOTES))}</p>}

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

        {notes.length > 0 && (
          <ul className={['notes-grid', drag ? 'notes-grid--dragging' : ''].filter(Boolean).join(' ')}>
            {notes.map((note, index) => {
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
    </div>
  )
}
