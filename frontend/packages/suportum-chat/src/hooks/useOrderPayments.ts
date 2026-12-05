import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient } from '../lib/api'
import { runConfirmAction, type ConfirmOutcome } from '../lib/confirmDialog'
import { parseOrderPayments, type OrderPayments, type PayRequest } from '../lib/orderPaymentFlow'
import { useOrderStore, type Order } from '../store/orderStore'

interface OrderPaymentsState {
  data: OrderPayments | null
  failed: boolean
  loading: boolean
}

/**
 * Pagos de una orden (`GET /orders/{id}/payments`, solo staff). Se piden al montar y cada vez que cambia `version` (el
 * `updated_at` de la orden: un pago registrado o un evento en vivo la actualiza). Una respuesta de otra orden o de una
 * version anterior se descarta. Nunca lanza.
 */
export function useOrderPayments(orderId: string, version: string, enabled: boolean): OrderPaymentsState {
  const [state, setState] = useState<OrderPaymentsState>({ data: null, failed: false, loading: enabled })
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    try {
      const data = parseOrderPayments(await apiClient.get<unknown>(`/api/v1/orders/${encodeURIComponent(orderId)}/payments`))
      if (mine !== seq.current) return
      setState(data === null ? (s) => ({ ...s, failed: true, loading: false }) : { data, failed: false, loading: false })
    } catch {
      if (mine !== seq.current) return
      setState((s) => ({ ...s, failed: true, loading: false }))
    }
  }, [orderId])

  useEffect(() => {
    if (!enabled) return
    void load()
    return () => { seq.current += 1 }
  }, [enabled, load, version])

  return state
}

/**
 * Registra un pago (`POST /orders/{id}/payment`, solo admin) con su `Idempotency-Key`. Con `completeFirst` y la orden aun en
 * "Tomada", la pasa antes a "Completada" (si ya esta completada, por ejemplo en un reintento, se salta ese paso). Al terminar
 * reemplaza la orden en el store con la que devuelve el servidor (estado, estado de pago). Nunca lanza.
 */
export function recordOrderPayment(
  orderId: string,
  request: PayRequest,
  completeFirst: boolean,
  key: string,
): Promise<ConfirmOutcome> {
  return runConfirmAction(async () => {
    const current = useOrderStore.getState().selectedOrder
    if (completeFirst && current?.id === orderId && current.status === 'taken') {
      const done = await apiClient.patch<{ order: Order }>(`/api/v1/orders/${encodeURIComponent(orderId)}`, { status: 'completed' })
      useOrderStore.getState().updateOrder(done.order)
    }
    const res = await apiClient.post<{ order?: Order }>(`/api/v1/orders/${encodeURIComponent(orderId)}/payment`, request, {
      'Idempotency-Key': key,
    })
    // La respuesta trae la orden ya actualizada (estado y estado de pago); si no vino, order:updated o el refresco la ponen al dia.
    if (res?.order && typeof res.order.id === 'string') useOrderStore.getState().updateOrder(res.order)
    void useOrderStore.getState().refetch()
  })
}
