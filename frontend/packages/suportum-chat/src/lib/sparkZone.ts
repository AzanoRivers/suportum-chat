// Zona sensible a los clics del fondo del home: todo lo que NO sea un control. Funcion pura sobre el camino del evento
// (composedPath), compatible con Shadow DOM y con nodos simulados. Sin throw.

import { pathFindMatch } from './domScope.ts'

/** Controles y capas que nunca disparan chispas: iconos, selector de idioma, dialogos, aviso de sesion y tooltip. */
export const SPARK_EXCLUDE_SELECTOR = [
  'button', 'a', 'input', 'textarea', 'select',
  '[role="button"]', '[role="menuitem"]', '[role="dialog"]', '[role="alertdialog"]', '[role="tooltip"]',
  '.session-notice', '.app-tooltip',
  // Contenedores completos de cada control: aunque el clic caiga en un hijo no interactivo o en el hueco interno.
  '.app-icon-btn', '.app-user-strip', '.app-footer',
].join(',')

/** Fraccion superior del alto del launcher donde NO salen chispas (0.5 = solo la mitad inferior). Ajustable. */
export const SPARK_ZONE_TOP_RATIO = 0.5

/**
 * true si la posicion vertical `y` (relativa al borde superior del contenedor) cae en la region con chispas: desde
 * `height * ratio` hacia abajo. El borde exacto cuenta como dentro. Sin altura valida no hay region.
 */
export function isInSparkRegion(y: number, height: number, ratio: number = SPARK_ZONE_TOP_RATIO): boolean {
  if (!(height > 0) || !Number.isFinite(y)) return false
  return y >= height * ratio
}

/**
 * true si un clic con este camino debe generar chispas. Solo se examinan los nodos DESDE el destino HASTA el contenedor
 * (exclusive): los ancestros del launcher (el widget puede ser role=dialog) no cuentan. Sin contenedor en el camino no hay zona.
 */
export function isSparkZone(path: readonly unknown[], container: unknown): boolean {
  const end = path.indexOf(container)
  if (end < 0) return false
  return pathFindMatch(path.slice(0, end), SPARK_EXCLUDE_SELECTOR) === null
}
