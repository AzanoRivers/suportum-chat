import { useEffect } from 'react'
import { activeElementOf, getScopeRoot } from '../lib/domScope'

/**
 * Cuando el teclado virtual cambia el viewport, trae el campo con foco a la vista. Usa el elemento activo del root
 * correcto (shadow o document) y solo desplaza si el campo esta dentro del widget y fuera de la vista visible.
 * `block/inline: 'nearest'` y el desplazamiento solo ocurre en ancestros con scroll propio del widget: nunca debe
 * mover el scroll de la pagina anfitriona.
 */
export function useVirtualKeyboard(): void {
  useEffect(() => {
    const onResize = () => {
      const el = activeElementOf() as HTMLElement | null
      if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return
      // Fuera de un widget (sin raiz) no se toca nada: el elemento no es nuestro.
      const root = getScopeRoot(el) as HTMLElement | null
      if (!root) return
      const rect = el.getBoundingClientRect()
      const bounds = root.getBoundingClientRect()
      const viewportBottom = window.visualViewport
        ? window.visualViewport.offsetTop + window.visualViewport.height
        : window.innerHeight
      const top = Math.max(bounds.top, 0)
      const bottom = Math.min(bounds.bottom, viewportBottom)
      if (rect.top >= top && rect.bottom <= bottom) return
      scrollWithinWidget(el, root)
    }
    window.visualViewport?.addEventListener('resize', onResize)
    return () => window.visualViewport?.removeEventListener('resize', onResize)
  }, [])
}

/**
 * Desplaza solo los ancestros con scroll dentro de la raiz del widget, a mano, para no mover nunca el scroll de la
 * pagina (scrollIntoView sube hasta el documento cuando el widget flota).
 */
function scrollWithinWidget(el: HTMLElement, root: HTMLElement): void {
  const target = el.getBoundingClientRect()
  let node: HTMLElement | null = el.parentElement
  while (node) {
    const style = getComputedStyle(node)
    const scrollable = /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight
    if (scrollable) {
      const box = node.getBoundingClientRect()
      const delta = target.top + target.height / 2 - (box.top + box.height / 2)
      node.scrollTo({ top: node.scrollTop + delta, behavior: 'smooth' })
      return
    }
    if (node === root) return
    node = node.parentElement
  }
}
