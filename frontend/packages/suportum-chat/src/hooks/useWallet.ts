import { useEffect, useMemo } from 'react'
import { useAuthStore } from '../store/authStore'
import { useWalletStore } from '../store/walletStore'
import { useWalletViewStore } from '../store/walletViewStore'
import { useSocket } from './useSocket'
import { apiClient } from '../lib/api'
import { claimListOwner } from '../store/sessionReset'
import { createDebouncer } from '../lib/debounce'
import { runConfirmAction, type ConfirmOutcome } from '../lib/confirmDialog'
import { buildAccountsQuery, parseWalletEvent, walletQueryString, WALLET_REFETCH_DEBOUNCE_MS } from '../lib/walletQuery'
import { newIdempotencyKey } from '../lib/orderPaymentFlow'
import type { TransferRequest } from '../lib/walletTransfer'

/**
 * Mantiene al dia el Wallet mientras la app esta montada. La vista (filtros, busqueda, orden, pagina y tamano) sale de
 * walletViewStore y se pide al servidor: cada cambio de la consulta dispara una peticion. El admin puede mirar otra cuenta
 * (`accountId`); los demas roles siempre ven la propia (el servidor lo exige tambien).
 *
 * Tiempo real (`wallet:updated`, solo para el dueno): actualiza el saldo propio al instante y vuelve a pedir la pagina tras una
 * pausa. Tras reconectar el socket se pudieron perder eventos: se vuelve a pedir todo.
 */
export function useWalletSync(apiUrl: string, apiKey: string): void {
  const role = useAuthStore((s) => s.role)
  const userId = useAuthStore((s) => s.userId)
  const socket = useSocket(apiKey)
  const kind = useWalletViewStore((s) => s.kind)
  const currency = useWalletViewStore((s) => s.currency)
  const from = useWalletViewStore((s) => s.from)
  const to = useWalletViewStore((s) => s.to)
  const search = useWalletViewStore((s) => s.search)
  const sortField = useWalletViewStore((s) => s.sortField)
  const sortDirection = useWalletViewStore((s) => s.sortDirection)
  const page = useWalletViewStore((s) => s.page)
  const pageSize = useWalletViewStore((s) => s.pageSize)
  const accountId = useWalletViewStore((s) => s.accountId)
  const otherAccount = role === 'admin' && accountId !== null && accountId !== userId ? accountId : null

  const query = useMemo(
    () => walletQueryString({ kind, currency, from, to, search, sortField, sortDirection, page, pageSize }, otherAccount),
    [kind, currency, from, to, search, sortField, sortDirection, page, pageSize, otherAccount],
  )

  useEffect(() => {
    claimListOwner(apiUrl)
    void useWalletStore.getState().fetchPage(query)
  }, [apiUrl, userId, query])

  useEffect(() => {
    void useWalletStore.getState().fetchBalances()
  }, [apiUrl, userId])

  useEffect(() => {
    if (!socket) return
    const refresh = createDebouncer(() => {
      void useWalletStore.getState().refetch()
      void useWalletStore.getState().fetchBalances()
      if (useAuthStore.getState().role === 'admin') void useWalletStore.getState().fetchAccounts(buildAccountsQuery('all', ''))
    }, WALLET_REFETCH_DEBOUNCE_MS)
    const handler = (raw: unknown) => {
      const event = parseWalletEvent(raw)
      if (event === null || event.userId !== useAuthStore.getState().userId) return
      useWalletStore.getState().setBalances(event.balances)
      refresh.call()
    }
    const onConnect = () => {
      void useWalletStore.getState().refetch(false)
      void useWalletStore.getState().fetchBalances()
    }
    socket.on('wallet:updated', handler)
    socket.on('connect', onConnect)
    return () => {
      refresh.cancel()
      socket.off('wallet:updated', handler)
      socket.off('connect', onConnect)
    }
  }, [socket])
}

/** Envio de dinero del admin. No lanza: el fallo viaja como valor. `key` es la `Idempotency-Key` de ESTE envio. */
export async function sendTransfer(request: TransferRequest, key: string = newIdempotencyKey()): Promise<ConfirmOutcome> {
  const outcome = await runConfirmAction(() => apiClient.post('/api/v1/wallet/transfer', request, { 'Idempotency-Key': key }))
  if (outcome.ok) {
    void useWalletStore.getState().refetch()
    void useWalletStore.getState().fetchBalances()
    void useWalletStore.getState().fetchAccounts(buildAccountsQuery('all', ''))
  }
  return outcome
}
