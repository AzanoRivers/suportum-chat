// Cierre de un modal con un clic en el velo. Un clic solo cuenta si el puntero BAJO y SUBIO sobre el propio velo: arrastrar
// desde la rueda de color y soltar fuera de la tarjeta (sin captura de puntero) no debe cerrar el modal.

/** True si el clic debe cerrar: empezo en el velo y termino en el velo. */
export function isBackdropClick(downOnBackdrop: boolean, target: unknown, backdrop: unknown): boolean {
  return downOnBackdrop && target === backdrop
}

/**
 * Siguiente destino al tabular dentro de un modal con foco atrapado. Devuelve el indice al que ir (dando la vuelta) o null si
 * el navegador puede seguir su curso. `current` es el indice del elemento con foco (-1 si es el propio dialogo o ninguno).
 */
export function trapTarget(count: number, current: number, shift: boolean): number | null {
  if (count === 0) return null
  if (shift) return current <= 0 ? count - 1 : null
  return current === -1 || current === count - 1 ? 0 : null
}
