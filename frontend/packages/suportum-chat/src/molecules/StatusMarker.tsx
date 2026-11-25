import { useI18n } from '../i18n'
import { DIRECT_MARKERS } from '../lib/machines/directMachine'

interface StatusMarkerProps {
  /** Codigo del estado al que paso el chat ("closed", "priority", ...) o marca de un chat directo ("direct_closed"). */
  status: string
  /** Quien lo provoco, si el servidor lo informa (marcas de chats directos: "Chat cerrado por X"). */
  username?: string
}

// Nombres que el servidor puede dejar en una marca sin que sean una persona: no se nombran.
const GENERIC_AUTHORS: readonly string[] = ['', 'system', 'sistema']

// Marca sutil dentro del chat cuando cambia su estado: "--- Chat Cerrado ---". El color sale de la clase de
// modificador (--marker-color en CSS), no de estilos inline.
export function StatusMarker({ status, username }: StatusMarkerProps) {
  const { t } = useI18n()
  const isDirect = status === DIRECT_MARKERS.closed || status === DIRECT_MARKERS.reopened
  const label = t(`tickets.status.${status}`)
  // Un estado desconocido (de una version futura) se muestra tal cual.
  const text = label === `tickets.status.${status}` ? status : label

  if (isDirect) {
    const who = (username ?? '').trim()
    const named = !GENERIC_AUTHORS.includes(who.toLowerCase())
    const closed = status === DIRECT_MARKERS.closed
    const directText = closed
      ? named ? t('inbox.marker.closedBy').replace('{user}', who) : t('inbox.marker.closed')
      : named ? t('inbox.marker.reopenedBy').replace('{user}', who) : t('inbox.marker.reopened')
    return (
      <div className={`status-marker status-marker--${status}`} role="status">
        <span className="status-marker__line status-marker__line--start" />
        <span className="status-marker__label">
          <span className="status-marker__dot" aria-hidden="true" />
          {directText}
        </span>
        <span className="status-marker__line status-marker__line--end" />
      </div>
    )
  }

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
