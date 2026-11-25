import { useEffect, type RefObject } from 'react'
import { useScopeRoot } from '../atoms/ScopeRootContext'
import { eventPath, getScopeRoot, isEventFromScope, pathIncludes } from '../lib/domScope'
import { addScopedListener } from '../lib/scopeEvents'

/**
 * Cierra un menu abierto al tocar fuera de su contenedor (pointerdown, sirve para raton y tactil) y con
 * Escape, devolviendo el foco al boton que lo abrio. Solo escucha mientras `open` es true.
 */
export function useMenuDismiss(
  open: boolean,
  wrapRef: RefObject<HTMLElement | null>,
  buttonRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): void {
  const scope = useScopeRoot()
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!pathIncludes(eventPath(e), wrapRef.current)) onClose()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Solo con el foco dentro del widget: un Escape en la pagina anfitriona no cierra el menu.
      if (!isEventFromScope(e, getScopeRoot(wrapRef.current))) return
      onClose()
      buttonRef.current?.focus()
    }
    // El host detiene estos eventos al salir del widget (lib/hostGuard.ts): el clic dentro del widget se escucha en el shadow root y el
    // de la pagina en document; Escape solo cuenta con el foco dentro del widget.
    const offPointer = addScopedListener(scope, 'pointerdown', onPointerDown, { page: true })
    const offKey = addScopedListener(scope, 'keydown', onKeyDown)
    return () => { offPointer(); offKey() }
  }, [open, wrapRef, buttonRef, onClose, scope])
}
