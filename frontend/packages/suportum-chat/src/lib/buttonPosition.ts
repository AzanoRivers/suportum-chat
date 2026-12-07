// Esquina del boton flotante del chat (f38): precedencia entre la eleccion personal de este dispositivo, la posicion por defecto del
// proyecto, la prop del sitio y el defecto. Funciones puras, sin React ni textos. Nunca lanzan.
import type { Position } from './projectResponse.ts'

/** Esquina que se usa cuando nadie define otra. */
export const DEFAULT_POSITION: Position = 'bottom-right'

const POSITIONS: readonly Position[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left']

/** Esquina valida (texto recortado y en minusculas, exacto uno de los 4 valores) o null si no hay un valor util. */
export function parsePosition(value: unknown): Position | null {
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase()
  return POSITIONS.find((p) => p === text) ?? null
}

/**
 * Esquina del boton: 1) eleccion personal de este dispositivo, 2) posicion del proyecto, 3) prop `position` del sitio, 4) el defecto.
 * Los valores vacios, invalidos o que no son texto cuentan como "no hay".
 */
export function resolvePosition(personal: unknown, project: unknown, prop: unknown, fallback: Position = DEFAULT_POSITION): Position {
  return parsePosition(personal) ?? parsePosition(project) ?? parsePosition(prop) ?? fallback
}

/**
 * El boton puede mostrarse sin saltar de esquina: hay eleccion personal (no depende de la red) o la marca ya resolvio (bien o mal)
 * o se agoto la espera.
 */
export function isPositionReady(hasPersonal: boolean, brandingReady: boolean): boolean {
  return hasPersonal || brandingReady
}

// Clases literales de Tailwind (el escaner las ve) mas el refuerzo de zonas seguras del movil de floating-widget.css (`corner-safe`).
const CORNER_CLASSES: Record<Position, string> = {
  'bottom-right': 'bottom-6 right-6 corner-safe corner-bottom corner-right',
  'bottom-left': 'bottom-6 left-6 corner-safe corner-bottom corner-left',
  'top-right': 'top-6 right-6 corner-safe corner-top corner-right',
  'top-left': 'top-6 left-6 corner-safe corner-top corner-left',
}

/** Clases de anclaje del boton y de la barra minimizada: 24 px del borde, o la zona segura del movil si es mayor. */
export function cornerClasses(position: Position): string {
  return CORNER_CLASSES[position]
}

/**
 * Solo las clases de eje de la esquina (`corner-bottom corner-right`), sin anclaje ni margen. Las usa la vista previa del selector de
 * estilos (f47) para que la cola de la burbuja apunte a la esquina elegida sin posicionarse como el boton real.
 */
export function cornerAxes(position: Position): string {
  const [vertical, horizontal] = position.split('-')
  return `corner-${vertical} corner-${horizontal}`
}

// Ventana abierta (f40): en movil ocupa toda la pantalla (`fixed inset-0`), asi que el anclaje va solo con variantes `lg:`. Las clases
// `corner-*` dan el origen de las animaciones de entrada, cierre, minimizar y restaurar; `window-safe` sube el margen a la zona segura
// (solo en escritorio, ver floating-widget.css). Clases literales para que el escaner de Tailwind las vea.
const WINDOW_CORNER_CLASSES: Record<Position, string> = {
  'bottom-right': 'lg:bottom-6 lg:right-6 window-safe corner-bottom corner-right',
  'bottom-left': 'lg:bottom-6 lg:left-6 window-safe corner-bottom corner-left',
  'top-right': 'lg:top-6 lg:right-6 window-safe corner-top corner-right',
  'top-left': 'lg:top-6 lg:left-6 window-safe corner-top corner-left',
}

/** Clases de anclaje de la ventana abierta en escritorio: misma esquina y mismo margen que el boton y la barra minimizada. */
export function windowCornerClasses(position: Position): string {
  return WINDOW_CORNER_CLASSES[position]
}

/** La esquina esta en el lado izquierdo (la barra minimizada se cierra y anima desde ese lado). */
export function isLeftCorner(position: Position): boolean {
  return position.endsWith('left')
}
