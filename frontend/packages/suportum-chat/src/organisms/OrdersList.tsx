import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowUp, Package } from 'lucide-react'
import { ConnectionGate } from './ConnectionGate'
import { OrderFilters, type OrdersMode } from './OrderFilters'
import { OrderCreateForm } from './OrderCreateForm'
import { OrderClaimDialog } from './OrderClaimDialog'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { Spinner } from '../atoms/Spinner'
import { OrderCard } from '../molecules/OrderCard'
import { Pagination } from '../molecules/Pagination'
import { useListTransition } from '../hooks/useListTransition'
import { useScrollTopOnChange } from '../hooks/useScrollTopOnChange'
import { useOrderListSync } from '../hooks/useOrders'
import { useMinuteClock } from '../hooks/useMinuteClock'
import { clampPage } from '../lib/pagination'
import { hasNonStatusFilters, listEmptyKind, noMatchAction } from '../lib/orderView'
import { sumCounts, typesWithSelected } from '../lib/orderQuery'
import { useNotificationStore } from '../store/notificationStore'
import { useOrderStore, type Order } from '../store/orderStore'
import { useOrderViewStore } from '../store/orderViewStore'

interface OrdersListProps {
  apiUrl: string
  apiKey: string
  /** staff: agent y admin (con filtro de asignacion). client: solo sus ordenes, con "Nueva orden" y "Vincular una compra". */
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
// Cuanto dura el aviso de que la compra se vinculo.
const CLAIM_NOTICE_MS = 5000

// Ids de las ordenes que cambiaron (updated_at distinto o recien llegadas) desde la ultima pagina vista de la MISMA consulta.
// La primera pagina no cuenta (es la carga inicial) y al cambiar de consulta (otra pagina, filtro, orden o busqueda) la marca
// empieza de cero: navegar no pulsa. La marca se retira sola.
function useFreshIds(orders: readonly Order[], queryKey: string | null): ReadonlySet<string> {
  const seen = useRef<{ key: string | null; times: Map<string, string> }>({
    key: queryKey,
    times: new Map(orders.map((o) => [o.id, o.updated_at])),
  })
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const previous = seen.current
    seen.current = { key: queryKey, times: new Map(orders.map((o) => [o.id, o.updated_at])) }
    if (previous.key !== queryKey || previous.times.size === 0) return
    const changed = orders.filter((o) => previous.times.get(o.id) !== o.updated_at).map((o) => o.id)
    if (changed.length === 0) return
    setFresh((cur) => new Set([...cur, ...changed]))
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setFresh(new Set()), FRESH_MS)
  }, [orders, queryKey])

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  return fresh
}

// Lista de ordenes como tarjetas en grilla, con filtros por estado, tipo, prioridad y asignacion, busqueda, orden y
// paginacion. La comparten staff y cliente. El servidor filtra, busca, ordena y pagina (y da contadores y tipos): aqui solo
// se pinta la pagina que llega. El cliente solo ve las suyas, puede crear una nueva y vincular una compra.
function OrdersListContent({ apiUrl, apiKey, mode, onSelectOrder }: OrdersListProps) {
  const { t } = useI18n()
  const staff = mode === 'staff'
  useOrderListSync(apiUrl, apiKey, staff)
  const orders = useOrderStore((s) => s.orders)
  const total = useOrderStore((s) => s.total)
  const counts = useOrderStore((s) => s.counts)
  const serverTypes = useOrderStore((s) => s.types)
  const shownQuery = useOrderStore((s) => s.shownQuery)
  const refreshing = useOrderStore((s) => s.refreshing)
  const hasLoaded = useOrderStore((s) => s.hasLoaded)
  const types = useOrderViewStore((s) => s.types)
  const priority = useOrderViewStore((s) => s.priority)
  const assignment = useOrderViewStore((s) => s.assignment)
  const source = useOrderViewStore((s) => s.source)
  const paymentStates = useOrderViewStore((s) => s.paymentStates)
  const search = useOrderViewStore((s) => s.search)
  const newNotice = useOrderViewStore((s) => s.newNotice)
  const showNewOrders = useOrderViewStore((s) => s.showNewOrders)
  const resetFilters = useOrderViewStore((s) => s.resetFilters)
  const showAll = useOrderViewStore((s) => s.showAll)
  const page = useOrderViewStore((s) => s.page)
  const pageSize = useOrderViewStore((s) => s.pageSize)
  const setPage = useOrderViewStore((s) => s.setPage)
  const changePage = useOrderViewStore((s) => s.changePage)
  const viewChange = useOrderViewStore((s) => s.viewChange)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [intro, setIntro] = useState(!introPlayed)
  const [showForm, setShowForm] = useState(false)
  const [claim, setClaim] = useState<{ opener: HTMLElement | null } | null>(null)
  const [notice, setNotice] = useState<Feedback | null>(null)
  const fresh = useFreshIds(orders, shownQuery)
  const now = useMinuteClock()

  // Contadores de las pildoras y tipos salen de la respuesta (no de la pagina); un tipo elegido sin resultados sigue visible.
  const orderTypes = useMemo(() => typesWithSelected(serverTypes, types), [serverTypes, types])
  const allStatusesTotal = useMemo(() => sumCounts(counts), [counts])

  // La pagina se re-acota con el total del servidor si baja (cambios en vivo): se pinta la valida y el store se sincroniza,
  // lo que pide la pagina correcta. Solo con datos frescos: durante un refresco el total es el de la pagina anterior.
  const safePage = clampPage(page, total, pageSize)
  useEffect(() => {
    if (hasLoaded && !refreshing && safePage !== page) setPage(safePage)
  }, [hasLoaded, refreshing, safePage, page, setPage])
  useScrollTopOnChange(scrollRef, `${safePage}:${pageSize}`)
  const grid = useListTransition(orders, viewChange, !intro)

  // Con la app abierta el icono del escritorio deja de acumular las llegadas que ya se ven (abrirla limpia el contador).
  useEffect(() => {
    if (!staff) return
    const { setOrdersOpen } = useNotificationStore.getState()
    setOrdersOpen(true)
    return () => setOrdersOpen(false)
  }, [staff])

  const hasOrders = orders.length > 0
  const nonStatus = hasNonStatusFilters({ types, priority, assignment, source, paymentStates, search }, staff)
  const emptyKind = listEmptyKind(total, allStatusesTotal, nonStatus)
  const action = noMatchAction(nonStatus)
  useEffect(() => {
    if (!intro || !hasLoaded || !hasOrders) return
    const timer = setTimeout(() => {
      introPlayed = true
      setIntro(false)
    }, INTRO_MS)
    return () => clearTimeout(timer)
  }, [intro, hasLoaded, hasOrders])

  const handleCreated = useCallback(() => {
    setShowForm(false)
    void useOrderStore.getState().refetch()
  }, [])

  // La compra se vinculo: aviso breve y la lista se vuelve a pedir (la tarjeta aparece y pulsa; tambien llega order:updated).
  const handleClaimed = useCallback(() => {
    setNotice({ type: 'success', message: t('orders.claim.done') })
    void useOrderStore.getState().refetch()
  }, [t])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), CLAIM_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice])
  const closeClaim = useCallback(() => setClaim(null), [])

  return (
    <div className="orders-view" data-menu-bounds>
      <OrderFilters
        mode={mode}
        shown={total}
        total={allStatusesTotal}
        statusCounts={counts}
        types={orderTypes}
        onCreate={staff ? undefined : () => setShowForm(true)}
        onClaim={staff ? undefined : (opener) => setClaim({ opener })}
      />

      {!staff && <FeedbackBanner feedback={notice} effect="none" />}

      {staff && newNotice > 0 && (
        <div className="orders-new-notice">
          <button type="button" className="orders-new-notice__btn" onClick={showNewOrders}>
            <ArrowUp size={14} aria-hidden="true" />
            <span>{t(newNotice === 1 ? 'orders.newNoticeOne' : 'orders.newNotice').replace('{n}', String(newNotice))}</span>
          </button>
        </div>
      )}

      <div
        className={['orders-refresh', refreshing ? 'orders-refresh--on' : ''].filter(Boolean).join(' ')}
        role={refreshing ? 'status' : undefined}
        aria-label={refreshing ? t('orders.refreshing') : undefined}
        aria-hidden={refreshing ? undefined : true}
      />

      <div ref={scrollRef} className="tickets-scroll smooth-scroll" aria-busy={refreshing || undefined}>
        {!hasLoaded && (
          <div className="tickets-state">
            <Spinner size="md" />
          </div>
        )}

        {hasLoaded && !hasOrders && emptyKind === 'empty' && (
          <div className="tickets-state">
            <Package size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t(staff ? 'orders.empty' : 'orders.emptyClient')}</span>
            {!staff && <span className="tickets-state__text">{t('orders.emptyClientHint')}</span>}
          </div>
        )}

        {hasLoaded && !hasOrders && emptyKind === 'noMatch' && (
          <div className="tickets-state tx-fade-in">
            <Package size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t('orders.noMatch')}</span>
            <button type="button" className="filter-link filter-link--solid" onClick={action === 'clear' ? resetFilters : showAll}>
              {t(action === 'clear' ? 'orders.filters.clearAll' : 'orders.filters.showAll')}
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
                now={now}
                showPayment={staff}
                onOpen={onSelectOrder}
              />
            ))}
          </div>
        )}
      </div>

      <Pagination page={safePage} total={total} pageSize={pageSize} onPage={changePage} />

      {showForm && (
        <OrderCreateForm
          staff={staff}
          onCreated={handleCreated}
          onClose={() => setShowForm(false)}
        />
      )}

      {claim && <OrderClaimDialog onClaimed={handleClaimed} onClosed={closeClaim} returnFocusTo={claim.opener} />}
    </div>
  )
}

export function OrdersList(props: OrdersListProps) {
  const hasLoaded = useOrderStore((s) => s.hasLoaded)
  const failed = useOrderStore((s) => s.failed)
  const isLoading = useOrderStore((s) => s.isLoading)
  return (
    <ConnectionGate
      hasLoaded={hasLoaded}
      failed={failed}
      isLoading={isLoading}
      onRetry={() => void useOrderStore.getState().refetch(false)}
    >
      <OrdersListContent {...props} />
    </ConnectionGate>
  )
}
