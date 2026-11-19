import { useEffect, useMemo } from 'react'
import { useAuthStore } from '../store/authStore'
import { useOrderStore, type Order } from '../store/orderStore'
import { useSocket } from './useSocket'
import { apiClient } from '../lib/api'
import { claimListOwner } from '../store/sessionReset'

// sync (por defecto true): mantiene la lista al dia (revalida al montar y al reconectar, y escucha
// order:updated). Los consumidores que solo ejecutan acciones pasan false para no repetirlo.
export function useOrders(apiUrl: string, apiKey: string, sync = true) {
  const { orders, selectedOrder, isLoading, fetchOrders, addOrder, updateOrder, selectOrder } =
    useOrderStore()
  const role = useAuthStore((s) => s.role)
  const userId = useAuthStore((s) => s.userId)
  const socket = useSocket(apiKey)

  // Siempre se revalida al montar: los listeners de socket solo existen con la app montada, asi que
  // lo ocurrido mientras estaba desmontada o sin conexion solo se recupera pidiendo la lista. Con
  // datos ya cargados es silencioso (no hay parpadeo) y una peticion en vuelo se reutiliza.
  useEffect(() => {
    if (!sync) return
    claimListOwner(apiUrl)
    void fetchOrders(apiUrl)
  }, [apiUrl, userId, sync, fetchOrders])

  // Agent/admin: unirse al room orders:board para recibir updates en tiempo real
  useEffect(() => {
    if (!socket || role === 'client') return
    socket.emit('room:join', { room_id: 'orders:board' })
  }, [socket, role])

  useEffect(() => {
    if (!socket || !sync) return
    const handler = ({ order, action }: { order: Order; action: string }) => {
      if (action === 'created') addOrder(order)
      else updateOrder(order)
    }
    // Tras una reconexion se pudieron perder actualizaciones: se vuelve a pedir la lista.
    const onConnect = () => { void fetchOrders(apiUrl) }
    socket.on('order:updated', handler)
    socket.on('connect', onConnect)
    return () => {
      socket.off('order:updated', handler)
      socket.off('connect', onConnect)
    }
  }, [socket, sync, apiUrl, addOrder, updateOrder, fetchOrders])

  const byStatus = useMemo(
    () => ({
      pending: orders.filter((o) => o.status === 'pending'),
      active: orders.filter((o) => o.status === 'active'),
      taken: orders.filter((o) => o.status === 'taken'),
      completed: orders.filter((o) => o.status === 'completed'),
      cancelled: orders.filter((o) => o.status === 'cancelled'),
    }),
    [orders],
  )

  const createOrder = async (data: {
    type: string
    title: string
    details?: Record<string, unknown>
  }): Promise<void> => {
    await apiClient.post('/api/v1/orders', data)
    await fetchOrders(apiUrl)
  }

  const updateOrderStatus = async (orderId: string, status: string): Promise<void> => {
    const updated = await apiClient.patch<{ order: Order }>(
      `/api/v1/orders/${orderId}`,
      { status },
    )
    updateOrder(updated.order)
  }

  return { orders, byStatus, isLoading, selectedOrder, createOrder, updateOrderStatus, selectOrder, fetchOrders }
}
