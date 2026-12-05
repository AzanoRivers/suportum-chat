import { useEffect, useState } from 'react'
import { apiClient } from '../lib/api'
import { countSamePaymentId } from '../lib/orderIntake'
import { paymentLookupQuery, parseOrderListResponse } from '../lib/orderQuery'

/**
 * Cuantas OTRAS ordenes comparten el id de pago de esta (texto libre del comercio, no unico). La lista ya no esta completa en
 * el cliente: se pregunta al servidor al abrir el detalle de una orden enviada por el sitio. Si la consulta falla, el aviso
 * se omite en silencio (0). Una respuesta de una orden anterior se descarta.
 */
export function useSamePaymentCount(orderId: string, paymentId: string | null, enabled: boolean): number {
  const [count, setCount] = useState(0)

  useEffect(() => {
    setCount(0)
    if (!enabled || !paymentId) return
    let cancelled = false
    apiClient
      .get<unknown>(`/api/v1/orders?${paymentLookupQuery(paymentId)}`)
      .then((raw) => {
        const page = parseOrderListResponse(raw)
        if (!cancelled && page) setCount(countSamePaymentId(page.orders, { id: orderId, payment_id: paymentId }))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [orderId, paymentId, enabled])

  return count
}
