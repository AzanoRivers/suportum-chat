import { useEffect, useRef } from 'react'
import { CornerDownLeft, UserCheck } from 'lucide-react'
import { Spinner } from '../atoms/Spinner'
import { useI18n } from '../i18n'
import type { Assignee } from '../lib/assignees'
import type { AssigneesStatus } from '../hooks/useAssignees'

// Una fila: a quien se puede asignar el ticket. `value` es lo que reemplaza al input al elegirla.
export interface AssigneeItem {
  key: string
  name: string
  role: Assignee['role']
  /** Ya es el agente asignado de este ticket. */
  assigned: boolean
  value: string
}

interface AssigneeSuggestionsProps {
  items: AssigneeItem[]
  status: AssigneesStatus
  activeIndex: number
  /** Prefijo de los ids de las opciones (el input apunta a la activa con aria-activedescendant). */
  listId: string
  onSelect: (item: AssigneeItem) => void
  onHover: (index: number) => void
  onRetry: () => void
}

export const assigneeOptionId = (listId: string, index: number) => `${listId}-opt-${index}`

// Misma familia visual que CommandSuggestions: reutiliza sus clases base (command-suggest*), solo suma lo propio.
export function AssigneeSuggestions({ items, status, activeIndex, listId, onSelect, onHover, onRetry }: AssigneeSuggestionsProps) {
  const { t } = useI18n()
  const listRef = useRef<HTMLUListElement>(null)
  const title = t('chat.assignTitle')

  // Mantiene visible la opcion activa al navegar con teclado (sin mover ancestros).
  useEffect(() => {
    const list = listRef.current
    const item = list?.children[activeIndex] as HTMLElement | undefined
    if (!list || !item) return
    if (item.offsetTop < list.scrollTop) {
      list.scrollTop = item.offsetTop
    } else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight
    }
  }, [activeIndex])

  const showList = status === 'ready'
  const live = showList
    ? (items.length === 0 ? t('chat.assignNoMatch') : t('chat.assignResults').replace('{n}', String(items.length)))
    : ''

  return (
    <div className="command-suggest">
      <div className="command-suggest__header">
        <UserCheck size={12} />
        <span className="command-suggest__title">{title}</span>
        {showList && <span className="command-suggest__count">{items.length}</span>}
      </div>

      <span className="sr-only" role="status" aria-live="polite">{live}</span>

      {status === 'loading' && (
        <div className="command-suggest__status">
          <Spinner size="sm" label={t('common.loading')} />
          <span>{t('chat.assignLoading')}</span>
        </div>
      )}

      {status === 'error' && (
        <div className="command-suggest__status command-suggest__status--error" role="alert">
          <span>{t('chat.assignError')}</span>
          <button
            type="button"
            // mouseDown no debe quitarle el foco al textarea.
            onMouseDown={(e) => e.preventDefault()}
            onClick={onRetry}
            className="command-suggest__retry"
          >
            {t('chat.assignRetry')}
          </button>
        </div>
      )}

      {showList && items.length === 0 && (
        <div className="command-suggest__status">{t('chat.assignNoMatch')}</div>
      )}

      {showList && items.length > 0 && (
        <ul ref={listRef} id={listId} role="listbox" aria-label={title} className="command-suggest__list">
          {items.map((item, index) => (
            <li
              key={item.key}
              id={assigneeOptionId(listId, index)}
              role="option"
              aria-selected={index === activeIndex}
              className={[
                'command-suggest__item', 'assignee-suggest__item',
                index === activeIndex ? 'command-suggest__item--active' : '',
              ].filter(Boolean).join(' ')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onSelect(item)}
              onMouseEnter={() => onHover(index)}
            >
              <span className="command-suggest__main">
                <span className="command-suggest__name assignee-suggest__name">{item.name}</span>
                <span className={`badge badge--role-${item.role}`}>{t(`users.roles.${item.role}`)}</span>
                {item.assigned && <span className="assignee-suggest__tag">{t('chat.assignAssigned')}</span>}
              </span>
              <CornerDownLeft size={13} className="command-suggest__enter" />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
