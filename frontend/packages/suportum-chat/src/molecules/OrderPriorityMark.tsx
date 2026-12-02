import { ChevronsUp, Flame, Minus, ChevronDown } from 'lucide-react'
import { useI18n } from '../i18n'
import type { OrderPriority } from '../lib/orderDetails'

interface OrderPriorityMarkProps {
  /** Prioridad de la orden (null: sin marca). */
  priority: OrderPriority | null
  /** Modo discreto (tarjeta): `low` y `normal` no muestran nada, solo `high` y `urgent`. */
  quiet?: boolean
}

const ICONS = { urgent: Flame, high: ChevronsUp, normal: Minus, low: ChevronDown } as const

// Marcador de prioridad con icono y texto, reutilizado en la tarjeta (discreto) y en el detalle (completo).
// El color sale de la clase order-priority--<prioridad> (CSS), nunca de estilos inline.
export function OrderPriorityMark({ priority, quiet = false }: OrderPriorityMarkProps) {
  const { t } = useI18n()
  if (priority === null) return null
  if (quiet && (priority === 'low' || priority === 'normal')) return null
  const Icon = ICONS[priority]
  const label = t(`orders.priority.${priority}`)
  return (
    <span className={`order-priority order-priority--${priority}`} title={`${t('orders.filters.priority')}: ${label}`}>
      <Icon size={12} className="order-priority__icon" aria-hidden="true" />
      <span className="order-priority__text">{label}</span>
    </span>
  )
}
