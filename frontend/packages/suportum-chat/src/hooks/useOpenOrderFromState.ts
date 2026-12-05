import { useEffect } from 'react'
import { apiClient } from '../lib/api'
import { readOrderLinkId } from '../lib/orderLink'
import { useOrderStore, type Order } from '../store/orderStore'

/**
 * Si la app de Ordenes se abrio desde otra (por ejemplo un movimiento del Wallet) con el id de una orden, la trae y abre su
 * detalle. Un id que no existe o un fallo de red no hacen nada (queda la lista). Nunca lanza.
 */
export function useOpenOrderFromState(initialState: unknown): void {
  useEffect(() => {
    const id = readOrderLinkId(initialState)
    if (id === null) return
    let alive = true
    void (async () => {
      try {
        const res = await apiClient.get<{ order?: Order }>(`/api/v1/orders/${encodeURIComponent(id)}`)
        if (alive && res.order && typeof res.order.id === 'string') useOrderStore.getState().selectOrder(res.order)
      } catch {
        // Sin la orden se queda en la lista.
      }
    })()
    return () => { alive = false }
  }, [initialState])
}
