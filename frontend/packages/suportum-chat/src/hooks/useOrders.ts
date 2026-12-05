import { useEffect, useMemo } from 'react'
import { useAuthStore } from '../store/authStore'
import { useOrderStore, type Order } from '../store/orderStore'
import { useOrderViewStore } from '../store/orderViewStore'
import { useSocket } from './useSocket'
import { apiClient } from '../lib/api'
import { claimListOwner } from '../store/sessionReset'
import { createDebouncer } from '../lib/debounce'
import { isNewestFirstPage, orderQueryString, ORDER_REFETCH_DEBOUNCE_MS } from '../lib/orderQuery'
import { shouldNoteNewOrder } from '../lib/orderIntake'
import { runConfirmAction, type ConfirmOutcome } from '../lib/confirmDialog'

/**
 * Mantiene al dia la lista de Ordenes mientras la app esta montada (solo la usa OrdersList). La vista (filtros, busqueda,
 * orden, pagina y tamano) sale de orderViewStore y se pide al servidor: cada cambio de la consulta dispara una peticion. Con
 * la app desmontada los eventos no llegan, asi que lo ocurrido entonces se recupera al volver a pedir la pagina al montar.
 *
 * Tiempo real (`order:updated`): una orden que ya esta en la pagina se reemplaza en el lugar y, en todo caso, se vuelve a
 * pedir la pagina tras una pausa (los contadores y los filtros pueden haber cambiado). Una orden creada no se inserta a mano:
 * en la vista "lo mas nuevo arriba" el refresco la muestra; en otra vista, el staff recibe el aviso "N ordenes nuevas".
 * Tras reconectar el socket se pudieron perder eventos: se vuelve a pedir la pagina.
 */
export function useOrderListSync(apiUrl: string, apiKey: string, staff: boolean): void {
  const role = useAuthStore((s) => s.role)
  const userId = useAuthStore((s) => s.userId)
  const socket = useSocket(apiKey)
  const statuses = useOrderViewStore((s) => s.statuses)
  const types = useOrderViewStore((s) => s.types)
  const priority = useOrderViewStore((s) => s.priority)
  const assignment = useOrderViewStore((s) => s.assignment)
  const source = useOrderViewStore((s) => s.source)
  const paymentStates = useOrderViewStore((s) => s.paymentStates)
  const search = useOrderViewStore((s) => s.search)
  const sortField = useOrderViewStore((s) => s.sortField)
  const sortDirection = useOrderViewStore((s) => s.sortDirection)
  const page = useOrderViewStore((s) => s.page)
  const pageSize = useOrderViewStore((s) => s.pageSize)

  const query = useMemo(
    () => orderQueryString({ statuses, types, priority, assignment, source, paymentStates, search, sortField, sortDirection, page, pageSize }, staff),
    [statuses, types, priority, assignment, source, paymentStates, search, sortField, sortDirection, page, pageSize, staff],
  )

  // Siempre se pide al montar y cada vez que cambia la consulta. Con datos ya cargados es silencioso (la grilla no parpadea)
  // y una peticion en vuelo de la misma consulta se reutiliza; una consulta distinta descarta la anterior.
  useEffect(() => {
    claimListOwner(apiUrl)
    void useOrderStore.getState().fetchPage(query)
  }, [apiUrl, userId, query])

  // Agent/admin: unirse al room orders:board para recibir updates en tiempo real
  useEffect(() => {
    if (!socket || role === 'client') return
    socket.emit('room:join', { room_id: 'orders:board' })
  }, [socket, role])

  useEffect(() => {
    if (!socket) return
    const refresh = createDebouncer(() => { void useOrderStore.getState().refetch() }, ORDER_REFETCH_DEBOUNCE_MS)
    const handler = ({ order, action }: { order?: Order; action?: string }) => {
      if (!order?.id) return
      if (action === 'created') {
        const view = useOrderViewStore.getState()
        if (shouldNoteNewOrder({ staff, newestFirstPage: isNewestFirstPage(view) })) view.noteNewOrders(1)
      } else {
        useOrderStore.getState().updateOrder(order)
      }
      refresh.call()
    }
    const onConnect = () => { void useOrderStore.getState().refetch(false) }
    socket.on('order:updated', handler)
    socket.on('connect', onConnect)
    return () => {
      refresh.cancel()
      socket.off('order:updated', handler)
      socket.off('connect', onConnect)
    }
  }, [socket, staff])
}

/** Acciones sobre ordenes (crear y cambiar de estado). No sincronizan la lista: eso lo hace useOrderListSync. */
export function useOrderActions() {
  const updateOrder = useOrderStore((s) => s.updateOrder)

  const createOrder = async (data: {
    type: string
    title: string
    details?: Record<string, unknown>
    /** ISO UTC; solo lo envia el staff (el servidor responde 403 si lo manda un client). */
    estimated_at?: string
    extra_details?: { label: string; value: string }[]
  }): Promise<void> => {
    await apiClient.post('/api/v1/orders', data)
    await useOrderStore.getState().refetch()
  }

  // agentId (opcional): asigna el agente en la misma peticion (un agent solo puede asignarse a si mismo).
  const updateOrderStatus = async (orderId: string, status: string, agentId?: string): Promise<void> => {
    const body: { status: string; agent_id?: string } = agentId ? { status, agent_id: agentId } : { status }
    const updated = await apiClient.patch<{ order: Order }>(
      `/api/v1/orders/${orderId}`,
      body,
    )
    updateOrder(updated.order)
  }

  // Edita campos de la orden (entrega estimada, estado de pago, detalles adicionales). Nunca lanza: el fallo viaja como valor.
  const patchOrder = (orderId: string, body: Record<string, unknown>): Promise<ConfirmOutcome> =>
    runConfirmAction(async () => {
      const updated = await apiClient.patch<{ order: Order }>(`/api/v1/orders/${orderId}`, body)
      updateOrder(updated.order)
    })

  return { createOrder, updateOrderStatus, patchOrder }
}
