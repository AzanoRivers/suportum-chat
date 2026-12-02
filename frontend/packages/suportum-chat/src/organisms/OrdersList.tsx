import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Package } from 'lucide-react'
import { ConnectionGate } from './ConnectionGate'
import { OrderFilters, type OrdersMode } from './OrderFilters'
import { OrderCreateForm } from './OrderCreateForm'
import { useI18n } from '../i18n'
import { Spinner } from '../atoms/Spinner'
import { OrderCard } from '../molecules/OrderCard'
import { Pagination } from '../molecules/Pagination'
import { useListTransition } from '../hooks/useListTransition'
import { useScrollTopOnChange } from '../hooks/useScrollTopOnChange'
import { useOrders } from '../hooks/useOrders'
import { clampPage, sliceAt } from '../lib/pagination'
import {
  buildOrderSearchIndex,
  countByStatus,
  filterOrders,
  searchOrders,
  sortOrders,
  typesOf,
} from '../lib/orderView'
import { useAuthStore } from '../store/authStore'
import { useOrderStore, type Order } from '../store/orderStore'
import { useOrderViewStore } from '../store/orderViewStore'

interface OrdersListProps {
  apiUrl: string
  apiKey: string
  /** staff: agent y admin (con filtro de asignacion). client: solo sus ordenes, con "Nueva orden". */
  mode: OrdersMode
  onSelectOrder: (order: Order) => void
}

// Duracion de la entrada escalonada completa: pasado ese tiempo las tarjetas ya no se animan.
const INTRO_MS = 900
// Se recuerda entre montajes (abrir una orden y volver) para que la entrada solo ocurra en la primera carga.
// A proposito no se reinicia entre sesiones: la entrada es solo para el primer vistazo del modulo.
let introPlayed = false
// Duracion de la pulsacion de una tarjeta que cambio en vivo (debe cubrir la animacion de orders.css).
const FRESH_MS = 1600

// Ids de las ordenes que cambiaron (updated_at distinto o recien llegadas) desde la ultima lista vista. La primera lista
// no cuenta (es la carga inicial) y la marca se retira sola. Reordenar por filtros no toca la lista: no pulsa.
function useFreshIds(orders: readonly Order[]): ReadonlySet<string> {
  const seen = useRef<Map<string, string>>(new Map(orders.map((o) => [o.id, o.updated_at])))
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const previous = seen.current
    seen.current = new Map(orders.map((o) => [o.id, o.updated_at]))
    if (previous.size === 0) return
    const changed = orders.filter((o) => previous.get(o.id) !== o.updated_at).map((o) => o.id)
    if (changed.length === 0) return
    setFresh((cur) => new Set([...cur, ...changed]))
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setFresh(new Set()), FRESH_MS)
  }, [orders])

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  return fresh
}

// Lista de ordenes como tarjetas en grilla, con filtros por estado, tipo, prioridad y asignacion, busqueda, orden y
// paginacion. La comparten staff y cliente. El cliente solo ve las suyas (lo decide el servidor) y puede crear una nueva.
function OrdersListContent({ apiUrl, apiKey, mode, onSelectOrder }: OrdersListProps) {
  const { t } = useI18n()
  const { orders, isLoading, fetchOrders } = useOrders(apiUrl, apiKey)
  const userId = useAuthStore((s) => s.userId)
  const statuses = useOrderViewStore((s) => s.statuses)
  const types = useOrderViewStore((s) => s.types)
  const priority = useOrderViewStore((s) => s.priority)
  const assignment = useOrderViewStore((s) => s.assignment)
  const sortField = useOrderViewStore((s) => s.sortField)
  const sortDirection = useOrderViewStore((s) => s.sortDirection)
  const resetFilters = useOrderViewStore((s) => s.resetFilters)
  const page = useOrderViewStore((s) => s.page)
  const pageSize = useOrderViewStore((s) => s.pageSize)
  const setPage = useOrderViewStore((s) => s.setPage)
  const changePage = useOrderViewStore((s) => s.changePage)
  const viewChange = useOrderViewStore((s) => s.viewChange)
  const search = useOrderViewStore((s) => s.search)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [intro, setIntro] = useState(!introPlayed)
  const [showForm, setShowForm] = useState(false)
  const fresh = useFreshIds(orders)
  const staff = mode === 'staff'

  // Texto buscable por orden: depende de la lista, no de la busqueda (cada tecla solo hace includes).
  const searchIndex = useMemo(() => buildOrderSearchIndex(orders), [orders])
  const searched = useMemo(() => searchOrders(orders, searchIndex, search), [orders, searchIndex, search])
  // Los contadores de las pildoras de estado se calculan antes de filtrar por estado (pero ya con el resto de filtros).
  const otherFilters = useMemo(
    () => ({ statuses: [], types, priority, assignment: staff ? assignment : 'all' as const }),
    [types, priority, assignment, staff],
  )
  const beforeStatus = useMemo(() => filterOrders(searched, otherFilters, userId), [searched, otherFilters, userId])
  const statusCounts = useMemo(() => countByStatus(beforeStatus), [beforeStatus])
  const orderTypes = useMemo(() => typesOf(orders), [orders])
  const visible = useMemo(
    () => sortOrders(filterOrders(beforeStatus, { ...otherFilters, statuses }, userId), sortField, sortDirection),
    [beforeStatus, otherFilters, statuses, userId, sortField, sortDirection],
  )

  // La pagina se re-acota si la lista se achica (filtrar, cambios en vivo): se pinta la valida y el store se sincroniza despues.
  const safePage = clampPage(page, visible.length, pageSize)
  useEffect(() => {
    if (safePage !== page) setPage(safePage)
  }, [safePage, page, setPage])
  const pageItems = useMemo(() => sliceAt(visible, safePage, pageSize), [visible, safePage, pageSize])
  useScrollTopOnChange(scrollRef, `${safePage}:${pageSize}`)
  const grid = useListTransition(pageItems, viewChange, !intro)

  const hasOrders = orders.length > 0
  useEffect(() => {
    if (!intro || isLoading || !hasOrders) return
    const timer = setTimeout(() => {
      introPlayed = true
      setIntro(false)
    }, INTRO_MS)
    return () => clearTimeout(timer)
  }, [intro, isLoading, hasOrders])

  const handleCreated = useCallback(() => {
    setShowForm(false)
    void fetchOrders(apiUrl)
  }, [fetchOrders, apiUrl])

  return (
    <div className="orders-view" data-menu-bounds>
      <OrderFilters
        mode={mode}
        shown={visible.length}
        total={orders.length}
        statusCounts={statusCounts}
        types={orderTypes}
        onCreate={staff ? undefined : () => setShowForm(true)}
      />

      <div ref={scrollRef} className="tickets-scroll smooth-scroll">
        {isLoading && !hasOrders && (
          <div className="tickets-state">
            <Spinner size="md" />
          </div>
        )}

        {!isLoading && !hasOrders && (
          <div className="tickets-state">
            <Package size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t(staff ? 'orders.empty' : 'orders.emptyClient')}</span>
          </div>
        )}

        {hasOrders && grid.shown.length === 0 && (
          <div className="tickets-state tx-fade-in">
            <Package size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t('orders.noMatch')}</span>
            <button type="button" className="filter-link filter-link--solid" onClick={resetFilters}>
              {t('orders.filters.clearAll')}
            </button>
          </div>
        )}

        {grid.shown.length > 0 && (
          <div className={`orders-grid ${grid.className}`} style={{ '--tx-step': grid.step } as CSSProperties}>
            {grid.shown.map((order, index) => (
              <OrderCard
                key={order.id}
                order={order}
                index={index}
                animate={intro && safePage === 1}
                fresh={fresh.has(order.id)}
                onOpen={onSelectOrder}
              />
            ))}
          </div>
        )}
      </div>

      <Pagination page={safePage} total={visible.length} pageSize={pageSize} onPage={changePage} />

      {showForm && (
        <OrderCreateForm
          apiUrl={apiUrl}
          apiKey={apiKey}
          onCreated={handleCreated}
          onClose={() => setShowForm(false)}
        />
      )}
    </div>
  )
}

export function OrdersList(props: OrdersListProps) {
  const hasLoaded = useOrderStore((s) => s.hasLoaded)
  const failed = useOrderStore((s) => s.failed)
  const isLoading = useOrderStore((s) => s.isLoading)
  const reload = useOrderStore((s) => s.fetchOrders)
  return (
    <ConnectionGate
      hasLoaded={hasLoaded}
      failed={failed}
      isLoading={isLoading}
      onRetry={() => void reload(props.apiUrl)}
    >
      <OrdersListContent {...props} />
    </ConnectionGate>
  )
}
