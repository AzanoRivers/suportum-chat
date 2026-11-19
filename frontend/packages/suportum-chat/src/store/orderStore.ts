import { create } from 'zustand'
import { apiClient } from '../lib/api'
import { beginLoad, loadFailed, loadSucceeded } from '../lib/listLoad'
import { replaceById, upsertById } from '../lib/listOps'
import { createFetchGate } from '../lib/requestSeq'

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
  /** Descarta todo (cambio de sesion). */
  reset: () => void
}

const gate = createFetchGate()

export const useOrderStore = create<OrderState>((set) => ({
  orders: [],
  selectedOrder: null,
  isLoading: false,
  hasLoaded: false,
  failed: false,

  // Una sola peticion en vuelo; la respuesta de una sesion anterior (reset) se descarta.
  fetchOrders: (_apiUrl) =>
    gate.run(async (isCurrent) => {
      // Con datos ya cargados el refresco es silencioso (la lista no parpadea).
      set((s) => beginLoad(s))
      try {
        const data = await apiClient.get<{ orders: Order[] }>('/api/v1/orders')
        if (!isCurrent()) return false
        set({ orders: data.orders, ...loadSucceeded() })
        return true
      } catch {
        if (!isCurrent()) return false
        set(loadFailed())
        return false
      }
    }),

  // Sin duplicados: si el pedido ya esta (p. ej. llego por fetch y por socket) se reemplaza.
  addOrder: (order) =>
    set((s) => ({ orders: upsertById(s.orders, order) })),

  updateOrder: (order) =>
    set((s) => ({
      orders: replaceById(s.orders, order),
      selectedOrder: s.selectedOrder?.id === order.id ? order : s.selectedOrder,
    })),

  selectOrder: (order) => set({ selectedOrder: order }),

  reset: () => {
    gate.invalidate()
    set({ orders: [], selectedOrder: null, isLoading: false, hasLoaded: false, failed: false })
  },
}))
