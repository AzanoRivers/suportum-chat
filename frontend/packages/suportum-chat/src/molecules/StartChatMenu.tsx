import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Ban, MessageSquarePlus, Search } from 'lucide-react'
import { useI18n } from '../i18n'
import { Avatar } from '../atoms/Avatar'
import { Spinner } from '../atoms/Spinner'
import { RoleBadge } from './RoleBadge'
import { useMenuDismiss } from '../hooks/useMenuDismiss'
import { searchDirectUsers, type DirectSearchUser } from '../lib/inboxApi'
import { canStartChat } from '../lib/inboxActions'
import {
  IDLE_VIEW, SEARCH_MAX_LENGTH, createDirectSearch, firstSelectableIndex, isUserSelectable, nextActiveIndex,
  type DirectSearch, type NavKey, type SearchView,
} from '../lib/directSearch'

interface StartChatMenuProps {
  /** Rol de quien mira: solo admin y agent ven el boton (la maquina de directos lo decide). */
  role: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Eligio una persona (no bloqueada). Quien lo monta abre el chat. */
  onPick: (user: DirectSearchUser) => void
  /** Se esta abriendo el chat elegido: el boton muestra carga y no admite otro clic. */
  starting?: boolean
}

const NAV_KEYS: readonly string[] = ['ArrowDown', 'ArrowUp', 'Home', 'End']

// Boton "Iniciar chat directo" de la barra del Buzon (solo staff) con un buscador flotante de personas: se posiciona bajo la
// barra (contra .tickets-bar, igual que la busqueda y sin empujar la lista). Combobox accesible: el foco se queda en el
// campo y las opciones se anuncian con aria-activedescendant. Las peticiones las secuencia lib/directSearch (debounce,
// maximo 10 resultados, descarte de respuestas viejas). Las cuentas bloqueadas se ven pero no se pueden elegir.
export function StartChatMenu({ role, open, onOpenChange, onPick, starting = false }: StartChatMenuProps) {
  const { t } = useI18n()
  const allowed = canStartChat(role)
  const [draft, setDraft] = useState('')
  const [view, setView] = useState<SearchView>(IDLE_VIEW)
  const [active, setActive] = useState(-1)
  const wrapRef = useRef<HTMLSpanElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const searchRef = useRef<DirectSearch | null>(null)
  const usersRef = useRef(view.users)
  const uid = useId()
  const listId = `${uid}-list`
  const optionId = (i: number) => `${uid}-opt-${i}`

  const close = useCallback(() => onOpenChange(false), [onOpenChange])
  useMenuDismiss(open && allowed, wrapRef, btnRef, close)

  // El controlador vive mientras el popover esta abierto; al cerrar se descarta lo que estaba en vuelo y se limpia el campo.
  useEffect(() => {
    if (!open || !allowed) return
    const controller = createDirectSearch({
      fetch: searchDirectUsers,
      onView: (next) => {
        setView(next)
        // Resultados nuevos: queda activa la primera opcion elegible. Con los mismos (solo cambia `pending`) se conserva.
        if (next.users !== usersRef.current) {
          usersRef.current = next.users
          setActive(firstSelectableIndex(next.users))
        }
      },
    })
    searchRef.current = controller
    return () => {
      controller.dispose()
      searchRef.current = null
      usersRef.current = IDLE_VIEW.users
      setDraft('')
      setView(IDLE_VIEW)
      setActive(-1)
    }
  }, [open, allowed])

  useLayoutEffect(() => {
    if (open && allowed) inputRef.current?.focus()
  }, [open, allowed])

  // Mantiene visible la opcion activa al navegar con teclado (sin mover ancestros).
  useEffect(() => {
    const list = listRef.current
    const item = list?.children[active] as HTMLElement | undefined
    if (!list || !item) return
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight
    }
  }, [active, view.users])

  // Defensa en profundidad: sin permiso no se renderiza nada (ni boton ni popover).
  if (!allowed) return null

  const choose = (user: DirectSearchUser) => {
    if (!isUserSelectable(user) || starting) return
    onOpenChange(false)
    onPick(user)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (NAV_KEYS.includes(e.key)) {
      if (view.users.length === 0) return
      e.preventDefault()
      setActive(nextActiveIndex(view.users, active, e.key as NavKey))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const user = view.users[active]
      if (user) choose(user)
    }
  }

  const label = t('inbox.start.button')
  const hasResults = view.phase === 'results' && view.users.length > 0
  const live = view.pending ? ''
    : view.phase === 'results' ? t(view.users.length === 1 ? 'inbox.start.resultsOne' : 'inbox.start.results').replace('{n}', String(view.users.length))
    : view.phase === 'empty' ? t('inbox.start.empty')
    : view.phase === 'error' ? t('inbox.start.error')
    : ''

  return (
    <span ref={wrapRef} className="inbox-start">
      <button
        ref={btnRef}
        type="button"
        className="inbox-start__btn"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-busy={starting ? true : undefined}
        disabled={starting}
        onClick={() => onOpenChange(!open)}
      >
        {starting ? <Spinner size="sm" label={t('inbox.start.starting')} /> : <MessageSquarePlus size={16} aria-hidden="true" />}
        <span className="inbox-start__text">{label}</span>
      </button>

      {open && (
        <div role="dialog" aria-label={label} className="start-pop popover-in">
          <div className="start-pop__row">
            <Search size={16} className="search-pop__icon" aria-hidden="true" />
            <input
              ref={inputRef}
              type="search"
              role="combobox"
              className="search-pop__input"
              value={draft}
              maxLength={SEARCH_MAX_LENGTH}
              placeholder={t('inbox.start.placeholder')}
              aria-label={t('inbox.start.label')}
              aria-expanded={hasResults}
              aria-controls={hasResults ? listId : undefined}
              aria-autocomplete="list"
              aria-activedescendant={hasResults && active >= 0 ? optionId(active) : undefined}
              enterKeyHint="go"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => {
                setDraft(e.target.value)
                searchRef.current?.input(e.target.value)
              }}
              onKeyDown={handleKeyDown}
            />
            {view.pending && (
              <span className="start-pop__spinner">
                <Spinner size="sm" label={t('inbox.start.searching')} />
              </span>
            )}
          </div>

          <span className="sr-only" role="status" aria-live="polite">{live}</span>

          {view.phase === 'idle' && !view.pending && (
            <p className="start-pop__state">{t('inbox.start.hint')}</p>
          )}

          {view.phase === 'empty' && (
            <p className="start-pop__state">{t('inbox.start.empty')}</p>
          )}

          {view.phase === 'error' && (
            <p className="start-pop__state start-pop__state--error" role="alert">
              <span>{t('inbox.start.error')}</span>
              <button
                type="button"
                className="tickets-link"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => searchRef.current?.input(draft)}
              >
                {t('inbox.start.retry')}
              </button>
            </p>
          )}

          {hasResults && (
            <ul
              ref={listRef}
              id={listId}
              role="listbox"
              aria-label={t('inbox.start.label')}
              className={['start-pop__list', view.pending ? 'start-pop__list--stale' : ''].filter(Boolean).join(' ')}
            >
              {view.users.map((user, i) => {
                const selectable = isUserSelectable(user)
                return (
                  <li
                    key={user.id}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    aria-disabled={selectable ? undefined : true}
                    className={[
                      'start-pop__item',
                      i === active ? 'start-pop__item--active' : '',
                      selectable ? '' : 'start-pop__item--disabled',
                    ].filter(Boolean).join(' ')}
                    // El clic no debe quitarle el foco al campo de busqueda.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(user)}
                  >
                    <Avatar username={user.username} size="sm" />
                    <span className="start-pop__name" title={user.username}>{user.username}</span>
                    <RoleBadge role={user.role} />
                    {!selectable && (
                      <span className="start-pop__tag">
                        <Ban size={12} aria-hidden="true" />
                        {t('inbox.start.unavailable')}
                        <span className="sr-only">{`, ${t('inbox.start.banned')}`}</span>
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </span>
  )
}
