import { useCallback, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { useI18n } from '../i18n'
import { useMenuDismiss } from '../hooks/useMenuDismiss'
import { pickMenuSide, type MenuSide } from '../lib/menuPlacement'
import { PAGE_SIZES } from '../lib/pagination'
import { activeElementOf } from '../lib/domScope'

interface PageSizeMenuProps {
  /** Texto del conteo ("11 de 11"): es lo que se ve en el boton, salvo que se pase `label`. */
  countText: string
  /** Texto visible del boton en lugar del conteo (por ejemplo el tamano "20"). El conteo sigue en el aria-label y el title. */
  label?: string
  pageSize: number
  onPageSize: (size: number) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}

// Alto aproximado del menu (titulo + opciones + relleno) para decidir si abre hacia arriba o abajo.
const MENU_HEIGHT_PX = 28 + PAGE_SIZES.length * 40 + 8

// El conteo de la barra como boton: abre un menu flotante con el tamano de pagina (siempre disponible).
export function PageSizeMenu({ countText, label, pageSize, onPageSize, open, onOpenChange }: PageSizeMenuProps) {
  const { t } = useI18n()
  const [side, setSide] = useState<MenuSide>('down')
  const wrapRef = useRef<HTMLSpanElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const close = useCallback(() => onOpenChange(false), [onOpenChange])
  useMenuDismiss(open, wrapRef, btnRef, close)

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])
  // El menu se monta al abrir: el foco va a la opcion marcada cuando el nodo existe.
  const focusChecked = useCallback((node: HTMLDivElement | null) => {
    menuRef.current = node
    if (!node) return
    const list = Array.from(node.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))
    const target = list.find((el) => el.getAttribute('aria-checked') === 'true') ?? list[0]
    target?.focus()
  }, [])

  const openMenu = () => {
    if (btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect()
      const bounds = btnRef.current.closest('[data-menu-bounds]')?.getBoundingClientRect()
      setSide(pickMenuSide({
        buttonTop: rect.top,
        buttonBottom: rect.bottom,
        boundsTop: bounds?.top ?? 0,
        boundsBottom: bounds?.bottom ?? window.innerHeight,
        menuHeight: MENU_HEIGHT_PX,
      }))
    }
    onOpenChange(true)
  }

  const handleButtonKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
    e.preventDefault()
    openMenu()
  }

  const handleMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items()
    const current = list.indexOf(activeElementOf(menuRef.current) as HTMLElement)
    const move = (index: number) => {
      e.preventDefault()
      list[(index + list.length) % list.length]?.focus()
    }
    if (e.key === 'ArrowDown') move(current + 1)
    else if (e.key === 'ArrowUp') move(current - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(list.length - 1)
    else if (e.key === 'Tab') onOpenChange(false)
  }

  const choose = (size: number) => {
    onOpenChange(false)
    btnRef.current?.focus()
    onPageSize(size)
  }

  const buttonLabel = `${countText}. ${t('pagination.sizeButton').replace('{n}', String(pageSize))}`

  return (
    <span ref={wrapRef} className="size-menu">
      <button
        ref={btnRef}
        type="button"
        className="filter-bar__count size-menu__btn"
        aria-label={buttonLabel}
        title={buttonLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? onOpenChange(false) : openMenu())}
        onKeyDown={handleButtonKeyDown}
      >
        <span aria-live={label === undefined ? 'polite' : undefined}>{label ?? countText}</span>
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={['size-menu__chevron', open ? 'size-menu__chevron--open' : ''].filter(Boolean).join(' ')}
        />
      </button>
      {/* Con `label` el boton muestra solo el tamano: el conteo filtrado se sigue anunciando aparte, oculto a la vista. */}
      {label !== undefined && <span className="sr-only" aria-live="polite">{countText}</span>}
      {open && (
        <div
          ref={focusChecked}
          role="menu"
          aria-label={t('pagination.perPage')}
          className={`size-menu__list size-menu__list--${side} popover-in`}
          onKeyDown={handleMenuKeyDown}
        >
          <span className="size-menu__title" aria-hidden="true">{t('pagination.perPage')}</span>
          {PAGE_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              role="menuitemradio"
              aria-checked={size === pageSize}
              className={['size-menu__item', size === pageSize ? 'size-menu__item--checked' : ''].filter(Boolean).join(' ')}
              onClick={() => choose(size)}
            >
              <span>{size}</span>
              {size === pageSize && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
