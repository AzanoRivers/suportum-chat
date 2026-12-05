import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type Ref } from 'react'
import { GripVertical } from 'lucide-react'
import { useI18n } from '../i18n'
import { useTheme } from '../providers/ThemeProvider'
import { noteColorVars } from '../lib/noteColor'
import { excerpt, type Note } from '../lib/notes'
import { formatChatDate } from '../lib/dateFormat'
import type { Offset } from '../lib/noteOrder'

interface NoteCardProps {
  note: Note
  /** Esta tarjeta es la que se arrastra (levantada, sigue al puntero). */
  lifted: boolean
  /** Hay un arrastre en curso: las demas tarjetas se desplazan con animacion. */
  dragging: boolean
  /** Desplazamiento actual: de la levantada (sigue al puntero) o de una que cede su hueco. */
  offset: Offset | null
  /** Posicion en la pagina: escalona la entrada de la grilla (custom property --i). */
  index: number
  /** Se puede reordenar (orden manual y sin filtros). Si no, el asa se ve apagada y no hace nada. */
  reorderable: boolean
  /** Pedir el foco del asa (tras mover con el teclado, el nodo puede haberse movido de sitio). */
  focusHandle: boolean
  cardRef: Ref<HTMLLIElement>
  onOpen: () => void
  onPointerDown: (e: ReactPointerEvent<HTMLElement>, viaHandle: boolean) => void
  /** Mover con el teclado: -1 antes, 1 despues. */
  onKeyMove: (direction: -1 | 1) => void
  /** Si el clic que sigue es el final de un arrastre y debe ignorarse. */
  consumeDragClick: () => boolean
}

// Microtarjeta de una nota: titulo, extracto del cuerpo (texto plano, nunca HTML), fecha de creacion y asa de arrastre. Con color,
// el fondo suave y el borde llevan ese color (--note-color) y el texto es claro u oscuro con contraste AA. Mismo
// lenguaje que las tarjetas de Ordenes. Tocar el cuerpo abre el editor; el asa arrastra (o, con el teclado, flechas mueven).
export function NoteCard({
  note, lifted, dragging, offset, index, reorderable, focusHandle, cardRef, onOpen, onPointerDown, onKeyMove, consumeDragClick,
}: NoteCardProps) {
  const { t, locale } = useI18n()
  const { theme } = useTheme()
  const handleRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (focusHandle) handleRef.current?.focus({ preventScroll: true })
  }, [focusHandle])

  const summary = excerpt(note.body)
  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault()
      onKeyMove(-1)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault()
      onKeyMove(1)
    }
  }

  // Posicion del arrastre y color de la nota solo como custom properties (el CSS aplica el transform, el fondo y el borde).
  const colorVars = noteColorVars(note.color, theme)
  const dragVars = offset ? { '--note-dx': `${offset.dx}px`, '--note-dy': `${offset.dy}px` } : null
  const vars = { ...colorVars, ...dragVars, '--i': index } as CSSProperties
  const cls = [
    'note-card',
    colorVars ? 'note-card--colored' : '',
    lifted ? 'note-card--lifted' : '',
    dragging && !lifted ? 'note-card--shifting' : '',
  ].filter(Boolean).join(' ')

  return (
    <li ref={cardRef} className={cls} style={vars} onPointerDown={(e) => onPointerDown(e, false)}>
      <button
        type="button"
        className="note-card__open"
        onClick={() => { if (!consumeDragClick()) onOpen() }}
      >
        <span className="note-card__title">{note.title}</span>
        {summary !== '' && <span className="note-card__excerpt">{summary}</span>}
        <span className="note-card__date">{formatChatDate(note.createdAt, locale)}</span>
      </button>
      <button
        ref={handleRef}
        type="button"
        className="note-card__handle"
        data-note-handle=""
        disabled={!reorderable}
        aria-label={t('notes.handle').replace('{title}', note.title)}
        aria-describedby={reorderable ? 'notes-reorder-hint' : undefined}
        title={reorderable ? t('notes.handleTip') : undefined}
        onPointerDown={(e) => { e.stopPropagation(); onPointerDown(e, true) }}
        onKeyDown={handleKeyDown}
      >
        <GripVertical size={16} strokeWidth={2} aria-hidden="true" />
      </button>
    </li>
  )
}
