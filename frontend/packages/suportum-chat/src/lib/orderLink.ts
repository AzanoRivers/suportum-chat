// Enlace de otra app a una orden (por ejemplo desde un movimiento del Wallet): el estado inicial con el que se abre la app de
// Ordenes lleva el id. Funciones puras.

export interface OrderLinkState {
  orderId: string
}

/** Estado inicial para abrir Ordenes en el detalle de una orden. */
export function orderLinkState(orderId: string): OrderLinkState {
  return { orderId }
}

/** Id de orden del estado inicial de la app, o null si no trae uno usable. */
export function readOrderLinkId(state: unknown): string | null {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) return null
  const id = (state as { orderId?: unknown }).orderId
  return typeof id === 'string' && id.trim() !== '' && id.length <= 64 ? id : null
}
