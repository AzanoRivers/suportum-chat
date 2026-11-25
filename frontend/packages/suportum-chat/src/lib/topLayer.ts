// Capa superior del navegador para el elemento host (feature 19, cierre de residuos). Sin dependencias de React ni de tipos DOM
// concretos: se prueba con objetos simulados. Ninguna funcion lanza: cada una devuelve un resultado controlado.
//
// Por que: un ancestro del host con `transform`, `filter`, `contain`, `will-change` o `perspective` cambia el bloque contenedor de
// los descendientes `position: fixed`, y un contexto de apilamiento ancestro puede cubrir al widget aunque su `z-index` sea el
// maximo. Un elemento en la capa superior (Popover API) se pinta sobre todo el documento y su bloque contenedor es el viewport.

/** Subconjunto de HTMLElement que usan estas funciones. */
export interface TopLayerElement {
  popover?: string | null
  isConnected?: boolean
  showPopover?: () => void
  hidePopover?: () => void
  matches?: (selector: string) => boolean
}

/** Deteccion de caracteristica (no de navegador): el elemento sabe mostrarse como popover. */
export function supportsTopLayer(el: TopLayerElement): boolean {
  return typeof el.showPopover === 'function' && typeof el.hidePopover === 'function'
}

/** true si el elemento esta ahora mismo en la capa superior como popover abierto. */
export function isInTopLayer(el: TopLayerElement): boolean {
  try {
    return typeof el.matches === 'function' && el.matches(':popover-open')
  } catch {
    return false
  }
}

/**
 * Promueve el elemento a la capa superior como popover `manual` (sin cierre por clic fuera, sin cierre con Escape y sin foco
 * automatico). Idempotente: el doble efecto de StrictMode no lanza `InvalidStateError` porque se comprueba antes. Devuelve true si
 * queda en la capa superior; false si el navegador no tiene la API o fallo (el respaldo es el z-index maximo del widget).
 */
export function promoteToTopLayer(el: TopLayerElement): boolean {
  try {
    if (!supportsTopLayer(el) || el.isConnected === false) return false
    if (el.popover !== 'manual') el.popover = 'manual'
    if (isInTopLayer(el)) return true
    el.showPopover?.()
    return isInTopLayer(el)
  } catch {
    return false
  }
}

/** Saca el elemento de la capa superior si esta abierto. Devuelve true si no queda abierto. */
export function demoteFromTopLayer(el: TopLayerElement): boolean {
  try {
    if (!supportsTopLayer(el)) return true
    if (isInTopLayer(el)) el.hidePopover?.()
    return !isInTopLayer(el)
  } catch {
    return false
  }
}

/**
 * Vuelve a poner el elemento como ultimo de la pila de la capa superior (`hidePopover(); showPopover()` en el mismo turno, sin
 * pintado intermedio). Se usa al abrir el widget: si el sitio abrio despues su propio popover o dialogo no modal, el widget
 * vuelve a quedar encima. No se usa mientras el usuario escribe. Devuelve true si queda en la capa superior.
 */
export function reassertTopLayer(el: TopLayerElement): boolean {
  try {
    if (!supportsTopLayer(el) || el.isConnected === false) return false
    if (isInTopLayer(el)) el.hidePopover?.()
    return promoteToTopLayer(el)
  } catch {
    return false
  }
}
