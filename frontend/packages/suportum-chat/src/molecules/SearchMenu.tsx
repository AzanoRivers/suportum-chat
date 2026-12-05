import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Search, X } from 'lucide-react'
import { useI18n } from '../i18n'
import { useMenuDismiss } from '../hooks/useMenuDismiss'
import { MAX_SEARCH_LENGTH, normalizeSearch } from '../lib/searchText'

interface SearchMenuProps {
  /** Busqueda aplicada (la del store). Si cambia desde fuera (limpiar todo), el campo la sigue. */
  value: string
  /** Recibe la busqueda ya estabilizada (debounce) o de inmediato al limpiar o confirmar. */
  onApply: (value: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  placeholder: string
  /** Pausa de escritura antes de aplicar. Por defecto 200 ms. */
  debounceMs?: number
}

const DEFAULT_DEBOUNCE_MS = 200

// Boton de lupa con un campo de busqueda flotante bajo la barra (se posiciona contra .filter-bar, no empuja la lista).
// El input es controlado e inmediato; el store solo recibe el valor tras una pausa. Cerrar conserva la busqueda.
export function SearchMenu({ value, onApply, open, onOpenChange, placeholder, debounceMs = DEFAULT_DEBOUNCE_MS }: SearchMenuProps) {
  const { t } = useI18n()
  const [draft, setDraft] = useState(value)
  const wrapRef = useRef<HTMLSpanElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Ultimo valor que este componente aplico: distingue un cambio externo (limpiar todo) del eco de su propio apply.
  const appliedRef = useRef(value)
  const active = normalizeSearch(value) !== ''

  const close = useCallback(() => onOpenChange(false), [onOpenChange])
  useMenuDismiss(open, wrapRef, btnRef, close)

  useEffect(() => {
    if (value !== appliedRef.current) {
      appliedRef.current = value
      setDraft(value)
    }
  }, [value])

  useEffect(() => {
    if (draft === appliedRef.current) return
    const timer = setTimeout(() => {
      appliedRef.current = draft
      onApply(draft)
    }, debounceMs)
    return () => clearTimeout(timer)
  }, [draft, onApply, debounceMs])

  useLayoutEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  const applyNow = (next: string) => {
    appliedRef.current = next
    onApply(next)
  }

  const handleClear = () => {
    setDraft('')
    if (appliedRef.current !== '') applyNow('')
    inputRef.current?.focus()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (draft !== appliedRef.current) applyNow(draft)
    onOpenChange(false)
    btnRef.current?.focus()
  }

  const label = active ? t('search.active').replace('{q}', value.trim()) : t('search.open')

  return (
    <span ref={wrapRef} className="filter-bar__search">
      <button
        ref={btnRef}
        type="button"
        className={['bar-icon-btn', active ? 'bar-icon-btn--active' : ''].filter(Boolean).join(' ')}
        aria-label={label}
        title={label}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        <Search size={16} aria-hidden="true" />
        {active && <span className="bar-icon-btn__dot" aria-hidden="true" />}
      </button>
      {open && (
        <div role="search" className="search-pop popover-in">
          <Search size={16} className="search-pop__icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className="search-pop__input"
            value={draft}
            maxLength={MAX_SEARCH_LENGTH}
            placeholder={placeholder}
            aria-label={t('search.label')}
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          {draft !== '' && (
            <button
              type="button"
              className="search-pop__clear"
              aria-label={t('search.clear')}
              title={t('search.clear')}
              onClick={handleClear}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </span>
  )
}
