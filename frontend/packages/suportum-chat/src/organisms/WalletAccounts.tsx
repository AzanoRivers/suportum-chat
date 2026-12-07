import { useEffect, useMemo, useState } from 'react'
import { Search, UserRound } from 'lucide-react'
import { useI18n } from '../i18n'
import { FeedbackBanner } from '../atoms/FeedbackBanner'
import { Spinner } from '../atoms/Spinner'
import { ExportButton } from '../molecules/ExportButton'
import { SegmentedControl } from '../molecules/SegmentedControl'
import { formatMinor } from '../lib/money'
import {
  ACCOUNT_ROLE_FILTERS,
  accountsExportParams,
  buildAccountsQuery,
  withoutAccount,
  type AccountRoleFilter,
  type WalletAccount,
} from '../lib/walletQuery'
import { useAuthStore } from '../store/authStore'
import { useWalletStore } from '../store/walletStore'
import { useRoleName } from '../hooks/useRoleName'
import { useExcelExport } from '../hooks/useExcelExport'

interface WalletAccountsProps {
  /** Se llama con la cuenta elegida (la vista del wallet la mira, o el formulario de envio la usa de destino). */
  onSelect: (account: WalletAccount) => void
  /** Cuenta que no se ofrece (por ejemplo el propio admin al enviar o retirar). */
  excludeId?: string | null
  /** Muestra el boton "Exportar a Excel" de la lista (solo admin). El selector de destino de un envio no lo lleva. */
  exportable?: boolean
}

const SEARCH_DEBOUNCE_MS = 300

// Selector de cuenta del admin: lista de las cuentas del proyecto con su saldo, busqueda por nombre y filtro por rol. Es una
// lista de tarjetas (no tabla). Solo se monta para el admin (el servidor lo exige tambien).
export function WalletAccounts({ onSelect, excludeId = null, exportable = false }: WalletAccountsProps) {
  const { t, locale } = useI18n()
  const roleName = useRoleName()
  const myId = useAuthStore((s) => s.userId)
  const viewerRole = useAuthStore((s) => s.role)
  const allAccounts = useWalletStore((s) => s.accounts)
  const accounts = useMemo(() => withoutAccount(allAccounts, excludeId), [allAccounts, excludeId])
  const loaded = useWalletStore((s) => s.accountsLoaded)
  const failed = useWalletStore((s) => s.accountsFailed)
  const [role, setRole] = useState<AccountRoleFilter>('all')
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState('')
  const accountsExport = useExcelExport('accounts')
  // Solo el admin ve la lista de cuentas y puede exportarla (el servidor lo exige tambien).
  const canExport = exportable && viewerRole === 'admin'

  useEffect(() => {
    const timer = setTimeout(() => setSearch(draft), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [draft])

  useEffect(() => {
    void useWalletStore.getState().fetchAccounts(buildAccountsQuery(role, search))
  }, [role, search])

  const roleOptions = ACCOUNT_ROLE_FILTERS.map((value) => ({ value, label: value === 'all' ? t('wallet.accounts.roleAll') : roleName(value, { plural: true }) }))

  return (
    <div className="wallet-accounts">
      <div className="wallet-accounts__bar">
        <div className="wallet-accounts__top">
          <label className="wallet-accounts__search">
            <Search size={14} aria-hidden="true" />
            <input
              type="text"
              className="field-input wallet-accounts__input"
              value={draft}
              maxLength={100}
              placeholder={t('wallet.accounts.search')}
              aria-label={t('wallet.accounts.search')}
              onChange={(e) => setDraft(e.target.value)}
            />
          </label>
          {canExport && (
            <ExportButton
              busy={accountsExport.busy}
              disabled={!loaded || accounts.length === 0}
              onExport={(opener) => { void accountsExport.run(accountsExportParams(role, search), opener) }}
            />
          )}
        </div>
        <SegmentedControl label={t('wallet.accounts.roleLabel')} options={roleOptions} value={role} onChange={setRole} />
        {canExport && <FeedbackBanner feedback={accountsExport.feedback} effect="none" />}
      </div>

      <div className="tickets-scroll smooth-scroll">
        {!loaded && !failed && (
          <div className="tickets-state"><Spinner size="md" /></div>
        )}
        {failed && !loaded && (
          <div className="tickets-state"><span className="tickets-state__text">{t('wallet.accounts.error')}</span></div>
        )}
        {loaded && accounts.length === 0 && (
          <div className="tickets-state"><span className="tickets-state__text">{t('wallet.accounts.empty')}</span></div>
        )}
        {accounts.length > 0 && (
          <ul className="wallet-accounts__list">
            {accounts.map((account) => (
              <li key={account.id}>
                <button type="button" className="wallet-account-card" onClick={() => onSelect(account)} title={t('wallet.accounts.select')}>
                  <span className="wallet-account-card__head">
                    <UserRound size={14} aria-hidden="true" />
                    <span className="wallet-account-card__name">{account.name}</span>
                    {account.id === myId && <span className="wallet-tag">{t('wallet.accounts.you')}</span>}
                    <span className="wallet-tag wallet-tag--role">{roleName(account.role)}</span>
                  </span>
                  <span className="wallet-account-card__balances">
                    {account.balances.length > 0
                      ? account.balances.map((b) => (
                          <span
                            key={b.currency}
                            className={['wallet-account-card__balance', b.balance < 0 ? 'wallet-account-card__balance--negative' : ''].filter(Boolean).join(' ')}
                          >
                            {formatMinor(b.balance, b.currency, locale)}
                          </span>
                        ))
                      : <span className="wallet-account-card__none">{t('wallet.accounts.none')}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
