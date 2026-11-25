// Contrazoom del elemento host (feature 19 fase 4). Sin dependencias de React ni tipos DOM concretos: se prueba con Node.

/** Limites del contrazoom (`1 / producto`): fuera de este rango el valor es absurdo y se acota. */
export const MIN_COUNTER_ZOOM = 0.1
export const MAX_COUNTER_ZOOM = 10

/**
 * Producto de los `zoom` de una lista de ancestros. Valores no finitos o no positivos se ignoran (equivalen a 1). Funcion pura.
 * El `zoom` de CSS es multiplicativo a lo largo del arbol: `html { zoom: 1.5 }` escala el widget aunque el host lo resetee con
 * `all: initial`. El contrazoom del host (`1 / producto`) deja el zoom efectivo del widget en 1.
 */
export function zoomProduct(values: readonly number[]): number {
  let z = 1
  for (const v of values) if (Number.isFinite(v) && v > 0) z *= v
  return z
}

/** Contrazoom `1 / z` acotado a [MIN_COUNTER_ZOOM, MAX_COUNTER_ZOOM]. Un `z` no finito o <= 0 equivale a 1. Funcion pura. */
export function counterZoomFor(z: number): number {
  if (!Number.isFinite(z) || z <= 0) return 1
  return Math.min(MAX_COUNTER_ZOOM, Math.max(MIN_COUNTER_ZOOM, 1 / z))
}

interface AncestorLike {
  parentElement?: AncestorLike | null
  getRootNode?: () => unknown
}

/**
 * Ancestro siguiente de un elemento: su `parentElement` y, si no lo tiene porque cuelga de un shadow root, el host de ese root.
 * Asi el recorrido cruza shadow roots cuando el widget se monta dentro de otro (el `zoom` de los ancestros del host exterior
 * tambien aplica). Funcion pura sobre objetos estructurales.
 */
export function nextAncestor(el: AncestorLike): AncestorLike | null {
  if (el.parentElement) return el.parentElement
  try {
    const root = typeof el.getRootNode === 'function' ? (el.getRootNode() as { host?: AncestorLike | null } | null) : null
    return root && root.host ? root.host : null
  } catch {
    return null
  }
}

/** Valores de `zoom` de todos los ancestros de `el` (de cerca a lejos), cruzando shadow roots. `readZoom` devuelve el `zoom` calculado. */
export function ancestorZoomValues(el: AncestorLike, readZoom: (node: AncestorLike) => number): number[] {
  const values: number[] = []
  // Tope defensivo contra ciclos en objetos simulados o DOM corrupto.
  let n = nextAncestor(el)
  for (let i = 0; n && i < 10000; i++) {
    values.push(readZoom(n))
    n = nextAncestor(n)
  }
  return values
}

/** Zoom efectivo que los ancestros aplican al host (1 si no hay ninguno o si no se puede leer). No lanza. */
export function ancestorZoom(el: HTMLElement): number {
  try {
    return zoomProduct(ancestorZoomValues(el as unknown as AncestorLike, (n) => parseFloat(getComputedStyle(n as unknown as Element).zoom)))
  } catch {
    return 1
  }
}

/**
 * Fija el contrazoom del host para que el zoom efectivo del widget sea 1 (o lo quita si los ancestros no hacen zoom). Se llama al
 * montar, en `resize` y al abrir el widget. Limite: el navegador no avisa de un cambio de `zoom` en un ancestro, asi que un cambio
 * del sitio posterior al montaje se corrige en el siguiente `resize` o al abrir el widget, no al instante.
 */
export function applyCounterZoom(el: HTMLElement): void {
  try {
    const z = ancestorZoom(el)
    if (Math.abs(z - 1) < 0.001) el.style.removeProperty('zoom')
    else el.style.setProperty('zoom', String(counterZoomFor(z)), 'important')
  } catch {
    // sin contrazoom el widget solo se veria escalado igual que la pagina
  }
}
