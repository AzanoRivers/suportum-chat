import { memo } from 'react'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { useI18n } from '../i18n'
import { formatMinor } from '../lib/money'
import type { WalletBalance } from '../lib/walletQuery'

interface WalletBalanceCardProps {
  balance: WalletBalance
}

// Saldo de una moneda: el saldo grande y, debajo, el total de activos (entra) y de pasivos (sale). Una tarjeta por moneda.
export const WalletBalanceCard = memo(function WalletBalanceCard({ balance }: WalletBalanceCardProps) {
  const { t, locale } = useI18n()
  const negative = balance.balance < 0
  return (
    <section className="wallet-balance" aria-label={`${t('wallet.balance')} ${balance.currency}`}>
      <header className="wallet-balance__head">
        <span className="wallet-balance__label">{t('wallet.balance')}</span>
        <span className="wallet-balance__code">{balance.currency}</span>
      </header>
      <span className={['wallet-balance__value', negative ? 'wallet-balance__value--negative' : ''].filter(Boolean).join(' ')}>
        {formatMinor(balance.balance, balance.currency, locale)}
      </span>
      <dl className="wallet-balance__split">
        <div className="wallet-balance__part wallet-balance__part--asset">
          <dt>
            <ArrowDownLeft size={12} aria-hidden="true" />
            {t('wallet.assets')}
          </dt>
          <dd>{formatMinor(balance.assets, balance.currency, locale)}</dd>
        </div>
        <div className="wallet-balance__part wallet-balance__part--liability">
          <dt>
            <ArrowUpRight size={12} aria-hidden="true" />
            {t('wallet.liabilities')}
          </dt>
          <dd>{formatMinor(balance.liabilities, balance.currency, locale)}</dd>
        </div>
      </dl>
    </section>
  )
})
