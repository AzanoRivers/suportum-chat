// Logica pura de la pantalla de apariencia (f36): navegacion con flechas de los grupos de tarjetas y del selector de esquina,
// contador y vista previa de la etiqueta del boton. Sin React ni textos. Nunca lanza.
import type { Position } from './projectResponse.ts'

/** Largo maximo de la etiqueta del boton de chat (el backend y el campo la limitan igual). */
export const BUTTON_LABEL_MAX = 60

/** Esquinas en el orden visual de la cuadricula 2x2 (fila de arriba y fila de abajo). */
export const POSITION_GRID: readonly Position[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']

/** Caracteres del texto tal como lo cuenta `maxLength` del campo. */
export function labelLength(value: string): number {
  return value.length
}

/** Texto del chip de vista previa: la etiqueta recortada o, si esta vacia, la de respaldo. */
export function previewLabel(value: string, fallback: string): string {
  const text = value.trim()
  return text === '' ? fallback : text
}

/** Se paso del maximo (solo ocurre al pegar texto o con un valor guardado antiguo). */
export function isLabelOver(value: string, max: number = BUTTON_LABEL_MAX): boolean {
  return labelLength(value) > max
}

/**
 * Indice al que lleva una flecha en un grupo lineal de `count` opciones (con vuelta al otro extremo). Derecha y abajo avanzan,
 * izquierda y arriba retroceden, Inicio y Fin saltan a los extremos. Null si la tecla no aplica o no hay opciones.
 */
export function stepIndex(count: number, current: number, key: string): number | null {
  if (!Number.isInteger(count) || count < 1) return null
  const at = Number.isInteger(current) && current >= 0 && current < count ? current : 0
  if (key === 'ArrowRight' || key === 'ArrowDown') return (at + 1) % count
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (at - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

/**
 * Esquina a la que lleva una tecla en el selector 2x2: las flechas se mueven en la cuadricula (sin dar la vuelta: en el borde se
 * queda), Inicio va arriba a la izquierda y Fin abajo a la derecha. Null si la tecla no aplica.
 */
export function stepCorner(current: Position, key: string): Position | null {
  const right = current === 'top-right' || current === 'bottom-right'
  const bottom = current === 'bottom-left' || current === 'bottom-right'
  let col = right ? 1 : 0
  let row = bottom ? 1 : 0
  if (key === 'ArrowRight') col = 1
  else if (key === 'ArrowLeft') col = 0
  else if (key === 'ArrowDown') row = 1
  else if (key === 'ArrowUp') row = 0
  else if (key === 'Home') { col = 0; row = 0 }
  else if (key === 'End') { col = 1; row = 1 }
  else return null
  return POSITION_GRID[row * 2 + col]
}
