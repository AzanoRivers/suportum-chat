import { useEffect, type RefObject } from 'react'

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
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) onClose()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      onClose()
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, wrapRef, buttonRef, onClose])
}
