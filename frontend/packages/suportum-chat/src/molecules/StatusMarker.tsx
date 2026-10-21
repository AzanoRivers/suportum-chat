import { useI18n } from '../i18n'

interface StatusMarkerProps {
  /** Codigo del estado al que paso el chat ("closed", "priority", ...). */
  status: string
}

// Marca sutil dentro del chat cuando cambia su estado: "--- Chat Cerrado ---". El color sale
// de la clase de modificador (--marker-color en CSS), no de estilos inline.
export function StatusMarker({ status }: StatusMarkerProps) {
  const { t } = useI18n()
  const label = t(`tickets.status.${status}`)
  // Un estado desconocido (de una version futura) se muestra tal cual.
  const text = label === `tickets.status.${status}` ? status : label

  return (
    <div className={`status-marker status-marker--${status}`} role="status">
      <span className="status-marker__line status-marker__line--start" />
      <span className="status-marker__label">
        <span className="status-marker__dot" aria-hidden="true" />
        {t('chat.statusMarker')} {text}
      </span>
      <span className="status-marker__line status-marker__line--end" />
    </div>
  )
}
