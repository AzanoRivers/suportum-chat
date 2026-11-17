import { useEffect, useRef } from 'react'
import { CornerDownLeft, Search, Terminal, X } from 'lucide-react'
import { useI18n } from '../i18n'

// Una fila de la lista: un comando o, ya escrito el comando, uno de los valores de su argumento.
export interface SuggestionItem {
  key: string
  /** Texto principal ("/changestatus" o "open"). */
  name: string
  /** Pista del argumento esperado (solo comandos), como texto: sirve para buscar. */
  arg?: string
  /** La misma pista por trozos con su tipo, para pintarla con los colores de los argumentos. */
  argParts?: { text: string; kind: string }[]
  description: string
  /** Texto que reemplaza al input al elegir la fila. */
  value: string
}

interface CommandSuggestionsProps {
  items: SuggestionItem[]
  title: string
  activeIndex: number
  onSelect: (item: SuggestionItem) => void
  onHover: (index: number) => void
  /** Busqueda por coincidencias dentro de la lista (el filtrado lo hace quien la usa). */
  search: string
  onSearchChange: (value: string) => void
  onSearchKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
}

export function CommandSuggestions({
  items, title, activeIndex, onSelect, onHover, search, onSearchChange, onSearchKeyDown,
}: CommandSuggestionsProps) {
  const { t } = useI18n()
  const listRef = useRef<HTMLUListElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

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

  return (
    <div className="command-suggest">
      <div className="command-suggest__header">
        <Terminal size={12} />
        <span className="command-suggest__title">{title}</span>
        <label className="command-suggest__search">
          <Search size={12} className="command-suggest__search-icon" />
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={t('chat.commandsSearch')}
            aria-label={t('chat.commandsSearch')}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="command-suggest__search-input"
          />
          {search && (
            <button
              type="button"
              // mouseDown no debe quitarle el foco al campo de busqueda.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onSearchChange(''); searchRef.current?.focus() }}
              aria-label={t('common.cancel')}
              className="command-suggest__search-clear"
            >
              <X size={11} />
            </button>
          )}
        </label>
        <span className="command-suggest__count">{items.length}</span>
      </div>

      <ul
        ref={listRef}
        role="listbox"
        aria-label={title}
        className="command-suggest__list"
      >
        {items.length === 0 && (
          <li className="command-suggest__empty" role="presentation">{t('chat.commandsNoMatch')}</li>
        )}
        {items.map((item, index) => (
          <li
            key={item.key}
            role="option"
            aria-selected={index === activeIndex}
            className={['command-suggest__item', index === activeIndex ? 'command-suggest__item--active' : '']
              .filter(Boolean).join(' ')}
            // mouseDown no debe quitarle el foco al textarea.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onSelect(item)}
            onMouseEnter={() => onHover(index)}
          >
            <span className="command-suggest__main">
              <span className="command-suggest__name">{item.name}</span>
              {item.arg && (
                <span className="command-suggest__arg">
                  {item.argParts
                    ? item.argParts.map((part, i) => (
                        <span key={i} className={`cmd-kind--${part.kind}`}>{i > 0 ? ` ${part.text}` : part.text}</span>
                      ))
                    : item.arg}
                </span>
              )}
            </span>
            <span className="command-suggest__desc">{item.description}</span>
            <CornerDownLeft size={13} className="command-suggest__enter" />
          </li>
        ))}
      </ul>
    </div>
  )
}
