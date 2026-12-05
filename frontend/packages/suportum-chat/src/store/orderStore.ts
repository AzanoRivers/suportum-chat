import { create } from 'zustand'
import { apiClient } from '../lib/api'
import { beginLoad, loadFailed, loadSucceeded } from '../lib/listLoad'
import { replaceById } from '../lib/listOps'
import { createPageLoader } from '../lib/pageLoader'
import { emptyStatusCounts, parseOrderListResponse, type OrderListPage } from '../lib/orderQuery'
import type { OrderStatus } from '../lib/orderDetails'

export interface Order {
  id: string
  project_id: string
  type: string
  title: string
  details: Record<string, unknown>
  status: 'pending' | 'active' | 'taken' | 'completed' | 'settled' | 'cancelled'
  /** Nulo cuando el comprador no tiene cuenta en el chat (orden de invitado que llego por la API de ingreso). */
  client_id: string | null
  /** Siempre llega resuelto por el servidor: usuario, o nombre o correo del comprador. */
  client_name: string
  /** `chat`: creada desde el chat. `api`: enviada por el sitio del comercio tras un pago. Puede faltar en datos viejos. */
  source?: 'chat' | 'api'
  /** Referencia de Suportum (`ORD-XXXXXXXX`, derivada del id): la que el comprador cita en un ticket. */
  reference?: string | null
  /** Id de pago del comercio: texto libre, NO unico y NO validado. Nunca es llave de React ni de busqueda exacta. */
  payment_id?: string | null
  /** Numero de pedido propio del comercio (texto libre). */
  external_order_id?: string | null
  customer_email?: string | null
  /** Entrega estimada (ISO UTC) que fija el staff. Distinta de `details.due_at`. Puede faltar o ser nula. */
  estimated_at?: string | null
  /** Estado de pago interno: solo lo reciben agent y admin (el client nunca). */
  payment_state?: string | null
  /** Detalles adicionales `{ label, value }` editables por todos; se lee con readExtraDetails (forma no confiable). */
  extra_details?: unknown
  agent_id?: string | null
  agent_name?: string | null
  created_at: string
  updated_at: string
}

interface OrderState {
  /** Solo la pagina visible (el servidor filtra, busca, ordena y pagina). */
  orders: Order[]
  /** Ordenes que cumplen todos los filtros (no solo la pagina). */
  total: number
  /** Ordenes por estado con todos los filtros menos el de estado (pildoras). */
  counts: Record<OrderStatus, number>
  /** Tipos presentes con todos los filtros menos el de tipo. */
  types: string[]
  /** Consulta (cadena canonica de orderQuery) de lo que muestra `orders`; null antes de la primera carga. */
  shownQuery: string | null
  /** Ultima consulta pedida: la que se repite al refrescar. */
  query: string | null
  selectedOrder: Order | null
  /** Primera carga en curso (sin datos que mostrar todavia). */
  isLoading: boolean
  /** Ya hay datos y llega una pagina nueva: la grilla se queda y la barra muestra un indicador discreto. */
  refreshing: boolean
  // hasLoaded: se cargo con exito al menos una vez; failed: el ultimo intento fallo
  hasLoaded: boolean
  failed: boolean
  /** Pide una pagina. La ultima consulta gana; la pagina anterior se conserva hasta que llega la nueva. */
  fetchPage: (query: string, force?: boolean) => Promise<boolean>
  /** Vuelve a pedir la ultima consulta (evento en vivo: descarta lo que estuviera en vuelo). */
  refetch: (force?: boolean) => Promise<boolean>
  /** Reemplaza en el lugar una orden de la pagina visible (y el detalle abierto). Una que no esta no se agrega. */
  updateOrder: (order: Order) => void
  selectOrder: (order: Order | null) => void
  /** Descarta todo (cambio de sesion). */
  reset: () => void
}

const initialData = () => ({
  orders: [] as Order[],
  total: 0,
  counts: emptyStatusCounts(),
  types: [] as string[],
  shownQuery: null as string | null,
  query: null as string | null,
})

export const useOrderStore = create<OrderState>((set, get) => {
  // Una sola peticion en vuelo; una consulta distinta o una sesion anterior (reset) descarta la respuesta vieja.
  const loader = createPageLoader<OrderListPage>({
    fetchPage: async (query) => parseOrderListResponse(await apiClient.get<unknown>(`/api/v1/orders?${query}`)),
    // Con datos ya cargados el refresco es silencioso (la grilla no parpadea ni se vacia).
    onStart: () => set((s) => ({ ...beginLoad(s), refreshing: s.hasLoaded })),
    onApplied: (page, query) => set({ ...page, shownQuery: query, refreshing: false, ...loadSucceeded() }),
    onFailed: () => set({ refreshing: false, ...loadFailed() }),
  })

  return {
    ...initialData(),
    selectedOrder: null,
    isLoading: false,
    refreshing: false,
    hasLoaded: false,
    failed: false,

    fetchPage: (query, force = false) => {
      set({ query })
      return loader.load(query, force)
    },

    refetch: (force = true) => {
      const { query } = get()
      return query === null ? Promise.resolve(false) : get().fetchPage(query, force)
    },

    updateOrder: (order) =>
      set((s) => ({
        orders: replaceById(s.orders, order),
        selectedOrder: s.selectedOrder?.id === order.id ? order : s.selectedOrder,
      })),

    selectOrder: (order) => set({ selectedOrder: order }),

    reset: () => {
      loader.invalidate()
      set({ ...initialData(), selectedOrder: null, isLoading: false, refreshing: false, hasLoaded: false, failed: false })
    },
  }
})
