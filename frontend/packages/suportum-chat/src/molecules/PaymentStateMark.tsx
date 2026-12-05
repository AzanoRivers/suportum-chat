import { useI18n } from '../i18n'
import type { PaymentState } from '../lib/orderExecution'

interface PaymentStateMarkProps {
  state: PaymentState
}

// Etiqueta del estado de pago interno. Solo la pintan las vistas de agent y admin: el client nunca recibe el dato.
export function PaymentStateMark({ state }: PaymentStateMarkProps) {
  const { t } = useI18n()
  return (
    <span className={`pay-state pay-state--${state}`}>
      <span className="pay-state__dot" aria-hidden="true" />
      {t(`orders.payState.${state}`)}
    </span>
  )
}
