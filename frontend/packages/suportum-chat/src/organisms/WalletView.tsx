import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ArrowRightLeft, PiggyBank, Plus, Users } from 'lucide-react'
import { ConnectionGate } from './ConnectionGate'
import { WalletFilters } from './WalletFilters'
import { useI18n } from '../i18n'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { Spinner } from '../atoms/Spinner'
import { Pagination } from '../molecules/Pagination'
import { WalletBalanceCard } from '../molecules/WalletBalanceCard'
import { WalletEntryCard } from '../molecules/WalletEntryCard'
import { useGlitch } from '../hooks/useGlitch'
import { useListTransition } from '../hooks/useListTransition'
import { useScrollTopOnChange } from '../hooks/useScrollTopOnChange'
import { useWalletSync } from '../hooks/useWallet'
import { formatMinor } from '../lib/money'
import { fillTemplate } from '../lib/template'
import { clampPage } from '../lib/pagination'
import { appliedWalletFilterCount, currenciesOf, type WalletEntry } from '../lib/walletQuery'
import { useAuthStore } from '../store/authStore'
import { useWalletStore } from '../store/walletStore'
import { useWalletViewStore } from '../store/walletViewStore'
import { useCurrencyStore } from '../store/currencyStore'
import { orderedBalances } from '../lib/currency'

interface WalletViewProps {
  apiUrl: string
  apiKey: string
  /** Solo admin: abre el selector de cuenta. */
  onOpenAccounts?: () => void
  /** Solo admin: abre "Gestionar saldo". */
  onOpenSend?: () => void
  /** Abre el detalle de la orden de un movimiento (en la app de Ordenes). */
  onOpenOrder: (orderId: string) => void
}

// Cuanto dura la pulsacion de una tarjeta que llego en vivo (debe cubrir la animacion de wallet.css).
const FRESH_MS = 1600
// Cuanto dura el aviso de la funcion deshabilitada.
const NOTICE_MS = 3200

// Ids de los movimientos que llegaron desde la ultima pagina vista de la MISMA consulta (los movimientos son inmutables: un
// id nuevo es un movimiento nuevo). La carga inicial y navegar entre paginas o filtros no pulsan; la marca se retira sola.
function useFreshIds(entries: readonly WalletEntry[], queryKey: string | null): ReadonlySet<string> {
  const seen = useRef<{ key: string | null; ids: Set<string> }>({ key: queryKey, ids: new Set(entries.map((e) => e.id)) })
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const previous = seen.current
    seen.current = { key: queryKey, ids: new Set(entries.map((e) => e.id)) }
    if (previous.key !== queryKey || previous.ids.size === 0) return
    const added = entries.filter((e) => !previous.ids.has(e.id)).map((e) => e.id)
    if (added.length === 0) return
    setFresh((cur) => new Set([...cur, ...added]))
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setFresh(new Set()), FRESH_MS)
  }, [entries, queryKey])

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  return fresh
}

// Wallet: saldo por moneda (activos y pasivos), movimientos como tarjetas con filtros y paginacion del servidor, y totales
// del filtro. El cliente ve el boton "Recargar saldo" deshabilitado; el admin puede cambiar de cuenta y enviar dinero.
function WalletContent({ apiUrl, apiKey, onOpenAccounts, onOpenSend, onOpenOrder }: WalletViewProps) {
  const { t, locale } = useI18n()
  useWalletSync(apiUrl, apiKey)
  const role = useAuthStore((s) => s.role)
  const userId = useAuthStore((s) => s.userId)
  const ownBalances = useWalletStore((s) => s.balances)
  const accounts = useWalletStore((s) => s.accounts)
  const viewedAccount = useWalletViewStore((s) => s.viewedAccount)
  const refreshViewedAccount = useWalletViewStore((s) => s.refreshViewedAccount)
  const entries = useWalletStore((s) => s.entries)
  const total = useWalletStore((s) => s.total)
  const totals = useWalletStore((s) => s.totals)
  const shownQuery = useWalletStore((s) => s.shownQuery)
  const refreshing = useWalletStore((s) => s.refreshing)
  const hasLoaded = useWalletStore((s) => s.hasLoaded)
  const accountId = useWalletViewStore((s) => s.accountId)
  const kind = useWalletViewStore((s) => s.kind)
  const currency = useWalletViewStore((s) => s.currency)
  const from = useWalletViewStore((s) => s.from)
  const to = useWalletViewStore((s) => s.to)
  const search = useWalletViewStore((s) => s.search)
  const page = useWalletViewStore((s) => s.page)
  const pageSize = useWalletViewStore((s) => s.pageSize)
  const viewChange = useWalletViewStore((s) => s.viewChange)
  const setPage = useWalletViewStore((s) => s.setPage)
  const changePage = useWalletViewStore((s) => s.changePage)
  const resetFilters = useWalletViewStore((s) => s.resetFilters)
  const setAccount = useWalletViewStore((s) => s.setAccount)
  const scrollRef = useRef<HTMLDivElement>(null)

  const isAdmin = role === 'admin'
  const isClient = role === 'client'
  const viewingOther = isAdmin && accountId !== null && accountId !== userId
  // Nombre y saldos de la cuenta mirada vienen de su copia propia, no de la lista compartida (que cambian las busquedas).
  const viewed = viewingOther && viewedAccount !== null && viewedAccount.id === accountId ? viewedAccount : null
  const rawBalances = viewingOther ? (viewed?.balances ?? []) : ownBalances
  // Una tarjeta por moneda: la por defecto del chat siempre primero, las demas en el orden del servidor. Nunca se suman entre si.
  const balancesLoaded = useWalletStore((s) => s.balancesLoaded)
  const defaultCurrency = useCurrencyStore((s) => s.defaultCurrency)
  const knownDefault = (viewingOther ? viewed !== null : balancesLoaded) ? defaultCurrency : null
  const balances = useMemo(() => orderedBalances(rawBalances, knownDefault), [rawBalances, knownDefault])
  const currencies = useMemo(() => currenciesOf(balances, currency), [balances, currency])
  const fresh = useFreshIds(entries, shownQuery)

  useEffect(() => {
    if (viewingOther) refreshViewedAccount(accounts)
  }, [viewingOther, accounts, refreshViewedAccount])

  const safePage = clampPage(page, total, pageSize)
  useEffect(() => {
    if (hasLoaded && !refreshing && safePage !== page) setPage(safePage)
  }, [hasLoaded, refreshing, safePage, page, setPage])
  useScrollTopOnChange(scrollRef, `${safePage}:${pageSize}`)
  const grid = useListTransition(entries, viewChange, true)

  // Funcion deshabilitada (solo cliente): el boton se ve apagado pero responde con un aviso glitch. No llama a ningun endpoint.
  const glitch = useGlitch()
  const [notice, setNotice] = useState<Feedback | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onTopUp = () => {
    glitch.trigger()
    setNotice({ type: 'warning', message: t('wallet.topUpDisabled') })
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS)
  }
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
  }, [])

  const filtered = appliedWalletFilterCount({ kind, currency, from, to, search }) > 0
  const hasEntries = entries.length > 0
  const backToOwn = useCallback(() => setAccount(null), [setAccount])

  return (
    <div className="wallet-view" data-menu-bounds>
      <div className="wallet-top">
        {isAdmin && (
          <div className="wallet-account">
            <span className="wallet-account__name">
              {viewingOther ? fillTemplate(t('wallet.accountOf'), { name: viewed?.name ?? '' }) : t('wallet.own')}
            </span>
            <div className="wallet-account__actions">
              {viewingOther && (
                <button type="button" className="wallet-btn wallet-btn--ghost" onClick={backToOwn}>{t('wallet.own')}</button>
              )}
              <button type="button" className="wallet-btn" onClick={onOpenAccounts} title={t('wallet.accounts.open')}>
                <Users size={14} aria-hidden="true" />
                <span>{t('wallet.accounts.title')}</span>
              </button>
              <button type="button" className="wallet-btn wallet-btn--primary" onClick={onOpenSend} title={t('wallet.send.open')}>
                <ArrowRightLeft size={14} aria-hidden="true" />
                <span>{t('wallet.send.open')}</span>
              </button>
            </div>
          </div>
        )}

        {isClient && (
          <div className="wallet-account">
            <span className="wallet-account__name">{t('wallet.own')}</span>
            <div className="wallet-account__actions">
              <button
                type="button"
                className="wallet-btn wallet-btn--disabled"
                aria-disabled="true"
                title={t('wallet.topUpDisabled')}
                onClick={onTopUp}
              >
                <Plus size={14} className={glitch.shakeClass} aria-hidden="true" />
                <span className={glitch.shakeClass}>{t('wallet.topUp')}</span>
              </button>
            </div>
          </div>
        )}

        {isClient && <FeedbackBanner feedback={notice} />}

        <div className="wallet-balances">
          {balances.length > 0 ? (
            balances.map((b) => <WalletBalanceCard key={b.currency} balance={b} />)
          ) : (
            <div className="wallet-balance wallet-balance--empty">
              <PiggyBank size={20} strokeWidth={1.5} aria-hidden="true" />
              <span>{t('wallet.noBalance')}</span>
            </div>
          )}
        </div>
      </div>

      <WalletFilters shown={total} currencies={currencies} />

      {totals.length > 0 && (
        <div className="wallet-totals" aria-label={t('wallet.filteredTotal')}>
          <span className="wallet-totals__label">{t('wallet.filteredTotal')}</span>
          {totals.map((row) => (
            <span key={row.currency ?? 'x'} className="wallet-totals__row">
              <span className="wallet-totals__in">{t('wallet.inLabel')} {formatMinor(row.assets, row.currency, locale)}</span>
              <span className="wallet-totals__out">{t('wallet.outLabel')} {formatMinor(row.liabilities, row.currency, locale)}</span>
            </span>
          ))}
        </div>
      )}

      <div
        className={['orders-refresh', refreshing ? 'orders-refresh--on' : ''].filter(Boolean).join(' ')}
        role={refreshing ? 'status' : undefined}
        aria-label={refreshing ? t('wallet.refreshing') : undefined}
        aria-hidden={refreshing ? undefined : true}
      />

      <div ref={scrollRef} className="tickets-scroll smooth-scroll" aria-busy={refreshing || undefined}>
        {!hasLoaded && (
          <div className="tickets-state">
            <Spinner size="md" />
          </div>
        )}

        {hasLoaded && !hasEntries && (
          <div className="tickets-state tx-fade-in">
            <PiggyBank size={32} strokeWidth={1.5} />
            <span className="tickets-state__text">{t(filtered ? 'wallet.noMatch' : 'wallet.empty')}</span>
            {filtered && (
              <button type="button" className="filter-link filter-link--solid" onClick={resetFilters}>
                {t('wallet.filters.clearAll')}
              </button>
            )}
          </div>
        )}

        {grid.shown.length > 0 && (
          <div className={`wallet-grid ${grid.className}`} style={{ '--tx-step': grid.step } as CSSProperties}>
            {grid.shown.map((entry, index) => (
              <WalletEntryCard key={entry.id} entry={entry} index={index} fresh={fresh.has(entry.id)} onOpenOrder={onOpenOrder} />
            ))}
          </div>
        )}
      </div>

      <Pagination page={safePage} total={total} pageSize={pageSize} onPage={changePage} />
    </div>
  )
}

export function WalletView(props: WalletViewProps) {
  const hasLoaded = useWalletStore((s) => s.hasLoaded)
  const failed = useWalletStore((s) => s.failed)
  const isLoading = useWalletStore((s) => s.isLoading)
  return (
    <ConnectionGate
      hasLoaded={hasLoaded}
      failed={failed}
      isLoading={isLoading}
      onRetry={() => void useWalletStore.getState().refetch(false)}
    >
      <WalletContent {...props} />
    </ConnectionGate>
  )
}
