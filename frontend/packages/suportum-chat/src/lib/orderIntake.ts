// Logica pura de las ordenes que llegan en vivo (enviadas por el sitio del comercio tras un pago): decidir cuales cuentan como
// "no vistas", formatear la insignia del launcher y detectar ids de pago repetidos. Sin React ni stores, para probarla sola.

/** Tope visible de la insignia: por encima se muestra "99+". */
export const MAX_BADGE_COUNT = 99

/**
 * Una orden creada en vivo suma al aviso "N ordenes nuevas" de la lista solo para el staff y solo si la vista no esta en
 * "lo mas nuevo arriba" (pagina 1, actividad o creacion descendente, sin busqueda): ahi la propia lista la muestra al volver
 * a pedirse y un aviso sobraria. La lista no se rellena a mano: el aviso lleva a esa vista.
 */
export function shouldNoteNewOrder(input: { staff: boolean; newestFirstPage: boolean }): boolean {
  return input.staff && !input.newestFirstPage
}

/**
 * Una orden creada por otra persona cuenta para la insignia del launcher si la app Ordenes no esta abierta, o si lo esta
 * pero la lista no esta en la pagina 1. Una orden propia (el comprador soy yo) nunca cuenta.
 */
export function countsForLauncher(input: {
  ordersOpen: boolean
  page: number
  orderClientId: string | null | undefined
  userId: string | null
}): boolean {
  if (input.userId !== null && input.orderClientId === input.userId) return false
  return !input.ordersOpen || input.page !== 1
}

/** Texto de la insignia: vacio sin novedades, el numero hasta 99 y "99+" por encima. */
export function formatBadgeCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return ''
  const whole = Math.floor(count)
  return whole > MAX_BADGE_COUNT ? `${MAX_BADGE_COUNT}+` : String(whole)
}

/**
 * Cuantas OTRAS ordenes de una lista comparten el mismo `payment_id` (texto libre del comercio, no unico). Se compara
 * el texto recortado sin distinguir mayusculas y se excluye la propia orden por su `id` (la identidad real). Sin id de pago, 0.
 */
export function countSamePaymentId(
  orders: readonly { id: string; payment_id?: string | null }[],
  current: { id: string; payment_id?: string | null },
): number {
  const norm = (v: unknown): string => (typeof v === 'string' ? v.trim().toLowerCase() : '')
  const target = norm(current.payment_id)
  if (target === '') return 0
  let count = 0
  for (const o of orders) {
    if (o.id !== current.id && norm(o.payment_id) === target) count += 1
  }
  return count
}
