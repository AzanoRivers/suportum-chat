import { memo, type CSSProperties } from 'react'
import { ArrowDownLeft, ArrowUpRight, ExternalLink, Undo2 } from 'lucide-react'
import { useI18n } from '../i18n'
import { formatNumericDateTime } from '../lib/dateFormat'
import { formatSigned } from '../lib/money'
import { entryOperationLabel, type WalletEntry } from '../lib/walletQuery'
import { fillTemplate } from '../lib/template'

interface WalletEntryCardProps {
  entry: WalletEntry
  /** Debe ser estable: la tarjeta es memo. Sin el, el enlace a la orden no se ofrece. */
  onOpenOrder?: (orderId: string) => void
  /** Posicion en la pagina: escalona la transicion de la grilla. */
  index?: number
  /** El movimiento llego por tiempo real: pulsacion breve del acento. */
  fresh?: boolean
}

// Movimiento como tarjeta (nunca tabla): distintivo Activo (entra, verde) o Pasivo (sale, rojo), monto con signo, concepto,
// fecha y enlace a la orden si existe. Los contra-movimientos se rotulan como reversa. El concepto se pinta como texto.
// La unica propiedad inline es --i (posicion, para el escalonado de la grilla).
export const WalletEntryCard = memo(function WalletEntryCard({ entry, onOpenOrder, index = 0, fresh = false }: WalletEntryCardProps) {
  const { t, locale } = useI18n()
  const asset = entry.kind === 'asset'
  const Icon = asset ? ArrowDownLeft : ArrowUpRight
  const reference = entry.orderReference ?? ''
  const style = { '--i': index } as CSSProperties
  // Operacion y contraparte ("Enviado a Ana"): solo los movimientos con `operation`; el resto se ve como siempre.
  const operation = entryOperationLabel(entry)
  const operationText = operation === null
    ? ''
    : fillTemplate(t(`wallet.op.${operation.key}`), { name: operation.name ?? t('wallet.op.unknownAccount') })
  return (
    <article
      style={style}
      data-entry-id={entry.id}
      className={['wallet-card', asset ? 'wallet-card--asset' : 'wallet-card--liability', fresh ? 'wallet-card--fresh' : ''].filter(Boolean).join(' ')}
    >
      <header className="wallet-card__head">
        <span className="wallet-kind">
          <Icon size={12} aria-hidden="true" />
          {t(asset ? 'wallet.kind.asset' : 'wallet.kind.liability')}
        </span>
        {entry.reversed && entry.reversalOf === null && (
          <span className="wallet-tag">
            <Undo2 size={11} aria-hidden="true" />
            {t('wallet.reversed')}
          </span>
        )}
        {entry.reversalOf !== null && (
          <span className="wallet-tag">
            <Undo2 size={11} aria-hidden="true" />
            {t('wallet.reversal')}
          </span>
        )}
      </header>
      <span className="wallet-card__amount">{formatSigned(entry.kind, entry.amount, entry.currency, locale)}</span>
      {operation !== null && <span className="wallet-card__op" title={operationText}>{operationText}</span>}
      <span className="wallet-card__concept" title={entry.concept}>{entry.concept}</span>
      <footer className="wallet-card__foot">
        <time className="wallet-card__date" dateTime={entry.createdAt}>{formatNumericDateTime(entry.createdAt)}</time>
        {entry.orderId !== null && onOpenOrder && (
          <button
            type="button"
            className="wallet-card__order"
            title={t('wallet.openOrder').replace('{ref}', reference)}
            aria-label={t('wallet.openOrder').replace('{ref}', reference)}
            onClick={() => onOpenOrder(entry.orderId ?? '')}
          >
            <ExternalLink size={12} aria-hidden="true" />
            <span className="wallet-card__order-text">{reference !== '' ? reference : t('wallet.orderLink')}</span>
          </button>
        )}
      </footer>
    </article>
  )
})
