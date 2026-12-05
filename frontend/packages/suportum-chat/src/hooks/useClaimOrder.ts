import { useCallback } from 'react'
import { ApiError, apiClient } from '../lib/api'
import { classifyClaimFailure, type ClaimResult } from '../lib/orderClaim'

/**
 * Reclama una compra (`POST /api/v1/orders/claim`, solo cliente). Nunca lanza: devuelve un resultado. La referencia y el id
 * de pago solo viajan en la peticion: no se guardan en ningun store ni almacenamiento ni se escriben en consola.
 */
export function useClaimOrder(): (reference: string, paymentId: string) => Promise<ClaimResult> {
  return useCallback(async (reference, paymentId) => {
    try {
      await apiClient.post<unknown>('/api/v1/orders/claim', { reference, payment_id: paymentId })
      return { ok: true }
    } catch (error) {
      if (error instanceof ApiError) {
        return { ok: false, kind: classifyClaimFailure(error.status), retryAfterSeconds: error.retryAfter }
      }
      return { ok: false, kind: 'other' }
    }
  }, [])
}
