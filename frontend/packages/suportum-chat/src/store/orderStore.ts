import { create } from 'zustand'
import { apiClient } from '../lib/api'

export interface Order {
  id: string
  project_id: string
  type: string
  title: string
  details: Record<string, unknown>
  status: 'pending' | 'active' | 'taken' | 'completed' | 'cancelled'
  client_id: string
  client_name: string
  agent_id?: string | null
  agent_name?: string | null
  created_at: string
  updated_at: string
}

interface OrderState {
  orders: Order[]
  selectedOrder: Order | null
  isLoading: boolean
  // hasLoaded: se cargo con exito al menos una vez; failed: el ultimo intento fallo
  hasLoaded: boolean
  failed: boolean
  fetchOrders: (apiUrl: string) => Promise<boolean>
  addOrder: (order: Order) => void
  updateOrder: (order: Order) => void
  selectOrder: (order: Order | null) => void
}

export const useOrderStore = create<OrderState>((set) => ({
  orders: [],
  selectedOrder: null,
  isLoading: false,
  hasLoaded: false,
  failed: false,

  fetchOrders: async (_apiUrl) => {
    set({ isLoading: true })
    try {
      const data = await apiClient.get<{ orders: Order[] }>('/api/v1/orders')
      set({ orders: data.orders, isLoading: false, hasLoaded: true, failed: false })
      return true
    } catch {
      set({ isLoading: false, failed: true })
      return false
    }
  },

  addOrder: (order) =>
    set((s) => ({ orders: [order, ...s.orders] })),

  updateOrder: (order) =>
    set((s) => ({
      orders: s.orders.map((o) => (o.id === order.id ? order : o)),
      selectedOrder: s.selectedOrder?.id === order.id ? order : s.selectedOrder,
    })),

  selectOrder: (order) => set({ selectedOrder: order }),
}))
