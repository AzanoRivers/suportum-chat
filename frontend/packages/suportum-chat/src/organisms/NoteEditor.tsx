import { useCallback, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Palette, StickyNote, Trash2 } from 'lucide-react'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { Input } from '../atoms/Input'
import { Spinner } from '../atoms/Spinner'
import { ConfirmDialog } from '../molecules/ConfirmDialog'
import { NoteColorDialog } from '../molecules/NoteColorDialog'
import { SettingsField } from '../molecules/SettingsField'
import { SettingsFrame } from '../molecules/SettingsFrame'
import { SettingsSection } from '../molecules/SettingsSection'
import { activeElementOf } from '../lib/domScope'
import type { ConfirmOutcome } from '../lib/confirmDialog'
import { createNote, deleteNote, moveNote, updateNote } from '../lib/notesApi'
import { NOTE_BODY_MAX, NOTE_TITLE_MAX, counterWarn, positionLabel, validateNote } from '../lib/notes'
import { noteColorVars } from '../lib/noteColor'
import { useTheme } from '../providers/ThemeProvider'
import { useNoteStore } from '../store/noteStore'
import { fillTemplate } from '../lib/template'

interface NoteEditorProps {
  /** Id de la nota a editar, o null para crear una nueva. */
  noteId: string | null
  /** Terminar (guardado, borrado o creado): volver a la lista. */
  onDone: () => void
}

// Editor de una nota (crear y editar): titulo y cuerpo con contadores, Guardar y, al editar, Eliminar con ConfirmDialog y los
// botones Subir y Bajar (alternativa por teclado al arrastre, con aviso aria-live de la nueva posicion). Texto plano (aria-label del cuerpo). El color se elige en un modal desde el circulo junto al titulo.
export function NoteEditor({ noteId, onDone }: NoteEditorProps) {
  const { t } = useI18n()
  const { theme } = useTheme()
  const notes = useNoteStore((s) => s.notes)
  const ordering = useNoteStore((s) => s.ordering)
  const index = noteId === null ? -1 : notes.findIndex((n) => n.id === noteId)
  const note = index >= 0 ? notes[index] : null

  const [title, setTitle] = useState(note?.title ?? '')
  const [body, setBody] = useState(note?.body ?? '')
  const [color, setColor] = useState<string | null>(note?.color ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pickingColor, setPickingColor] = useState(false)
  const colorBtnRef = useRef<HTMLButtonElement>(null)
  const [confirmingDelete, setConfirmingDelete] = useState<{ opener: HTMLElement | null } | null>(null)

  const errorText = useCallback((code: string): string => {
    const known = ['TITLE_REQUIRED', 'TITLE_TOO_LONG', 'BODY_TOO_LONG']
    const key = known.includes(code) ? `notes.validation.${code}` : `errors.${code}`
    const text = t(key)
    return text === key ? t('errors.INTERNAL_ERROR') : text
  }, [t])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const checked = validateNote(title, body)
    if (!checked.ok) {
      setError(errorText(checked.code))
      return
    }
    setError(null)
    setSaving(true)
    const result = note
      ? await updateNote(note.id, checked.title, checked.body, color)
      : await createNote(checked.title, checked.body, color)
    setSaving(false)
    if (!result.ok) {
      setError(errorText(result.code))
      return
    }
    onDone()
  }

  const confirmDelete = useCallback(async (): Promise<ConfirmOutcome> => {
    if (!note) return { ok: true }
    const result = await deleteNote(note.id)
    return result
  }, [note])
  // Al cerrar el modal el foco vuelve al circulo. Se espera un frame: el widget sigue inerte hasta que se libera el bloqueo.
  const closeColor = useCallback(() => {
    setPickingColor(false)
    requestAnimationFrame(() => { colorBtnRef.current?.focus({ preventScroll: true }) })
  }, [])
  const closeDelete = useCallback(() => {
    setConfirmingDelete(null)
    // Si la nota ya no existe (se borro), se vuelve a la lista.
    if (!useNoteStore.getState().notes.some((n) => n.id === noteId)) onDone()
  }, [noteId, onDone])

  const feedback = useMemo<Feedback | null>(() => (error ? { type: 'error', message: error } : null), [error])
  const position = note ? positionLabel(index, notes.length) : null
  // Vista previa en vivo: el editor toma el color elegido (fondo suave, borde y texto con contraste AA) antes de guardar.
  const colorVars = noteColorVars(color, theme)

  return (
    <SettingsFrame title={t(note ? 'notes.edit' : 'notes.new')}>
      <form
        className={['settings__form', 'note-editor', colorVars ? 'note-editor--colored' : ''].filter(Boolean).join(' ')}
        style={colorVars ? (colorVars as CSSProperties) : undefined}
        onSubmit={(e) => { void submit(e) }}
        noValidate
      >
        <SettingsSection title={t('notes.sectionTitle')} icon={StickyNote}>
          <SettingsField label={t('notes.titleLabel')} htmlFor="note-title">
            <div className="note-title-row">
              <Input
                id="note-title"
                value={title}
                onChange={(e) => { setTitle(e.target.value); setError(null) }}
                maxLength={NOTE_TITLE_MAX + 20}
                autoComplete="off"
                disabled={saving}
              />
              <button
                ref={colorBtnRef}
                type="button"
                className={['note-color-btn', color ? 'note-color-btn--filled' : ''].filter(Boolean).join(' ')}
                aria-label={t('notes.color.open')}
                title={t('notes.color.open')}
                aria-haspopup="dialog"
                disabled={saving}
                onClick={() => setPickingColor(true)}
              >
                <Palette size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
            <span className={['note-counter', counterWarn(title.length, NOTE_TITLE_MAX) ? 'note-counter--warn' : ''].filter(Boolean).join(' ')}>
              {title.length}/{NOTE_TITLE_MAX}
            </span>
          </SettingsField>
          <SettingsField label={t('notes.bodyLabel')} htmlFor="note-body">
            <textarea
              id="note-body"
              className="field-input note-body"
              value={body}
              onChange={(e) => { setBody(e.target.value); setError(null) }}
              maxLength={NOTE_BODY_MAX + 200}
              rows={8}
              aria-label={t('notes.bodyAria')}
              aria-describedby="note-private"
              disabled={saving}
            />
            <span className={['note-counter', counterWarn(body.length, NOTE_BODY_MAX) ? 'note-counter--warn' : ''].filter(Boolean).join(' ')}>
              {body.length}/{NOTE_BODY_MAX}
            </span>
          </SettingsField>
          <p id="note-private" className="note-comment">{t('notes.privateComment')}</p>
        </SettingsSection>

        {note && position && (
          <SettingsSection title={t('notes.positionTitle')}>
            <div className="note-position">
              <span className="settings-field__hint" role="status" aria-live="polite">
                {fillTemplate(t('notes.position'), { n: String(position.position), total: String(position.total) })}
              </span>
              <div className="settings-actions">
                <button
                  type="button"
                  className="notes-btn"
                  disabled={index <= 0 || ordering}
                  onClick={() => { moveNote(index, index - 1) }}
                >
                  <ArrowUp size={16} aria-hidden="true" />
                  <span>{t('notes.up')}</span>
                </button>
                <button
                  type="button"
                  className="notes-btn"
                  disabled={index >= notes.length - 1 || ordering}
                  onClick={() => { moveNote(index, index + 1) }}
                >
                  <ArrowDown size={16} aria-hidden="true" />
                  <span>{t('notes.down')}</span>
                </button>
              </div>
            </div>
          </SettingsSection>
        )}

        <div className="settings__savebar">
          <FeedbackBanner feedback={feedback} effect="none" />
          <div className="note-actions">
            {note && (
              <button
                type="button"
                className="notes-btn notes-btn--danger"
                disabled={saving || ordering}
                onClick={(e) => {
                  const active = activeElementOf(e.currentTarget)
                  setConfirmingDelete({ opener: active instanceof HTMLElement ? active : null })
                }}
              >
                <Trash2 size={16} aria-hidden="true" />
                <span>{t('notes.delete')}</span>
              </button>
            )}
            <button type="submit" className="settings__save note-actions__save" disabled={saving}>
              {saving ? <Spinner size="sm" label={t('common.loading')} /> : t('notes.save')}
            </button>
          </div>
        </div>
      </form>

      {pickingColor && (
        <NoteColorDialog value={color} onChange={(next) => { setColor(next); setError(null) }} onClosed={closeColor} />
      )}

      {confirmingDelete && note && (
        <ConfirmDialog
          title={t('notes.deleteDialog.title')}
          description={fillTemplate(t('notes.deleteDialog.body'), { title: note.title })}
          confirmLabel={t('notes.deleteDialog.confirm')}
          cancelLabel={t('notes.deleteDialog.cancel')}
          busyLabel={t('notes.deleteDialog.busy')}
          errorText={t('notes.deleteDialog.error')}
          tone="danger"
          onConfirm={confirmDelete}
          onClosed={closeDelete}
          returnFocusTo={confirmingDelete.opener}
        />
      )}
    </SettingsFrame>
  )
}
