import { Wrench } from 'lucide-react'
import { HoloFrame } from '../atoms/HoloFrame'
import { GlitchText } from '../atoms/GlitchText'
import { Button } from '../atoms/Button'
import { useI18n } from '../i18n'

interface MaintenanceCardProps {
  /** Mensaje opcional que dejo el admin al activar el mantenimiento. */
  message: string | null
  /** Boton Ok: cierra la ventana. */
  onOk: () => void
  /** Id del titulo (aria-labelledby del dialogo) y del cuerpo (aria-describedby). */
  titleId: string
  bodyId: string
}

// Tarjeta holograma de la ventana de mantenimiento: que esta en mantenimiento, el mensaje del admin si existe y el boton Ok.
export function MaintenanceCard({ message, onOk, titleId, bodyId }: MaintenanceCardProps) {
  const { t } = useI18n()
  return (
    <HoloFrame className="maintenance-card">
      <Wrench size={30} strokeWidth={1.5} className="maintenance-card__icon" aria-hidden="true" />
      <h1 id={titleId} className="maintenance-card__title">
        <GlitchText>{t('maintenance.title')}</GlitchText>
      </h1>
      <p id={bodyId} className="maintenance-card__body">{t('maintenance.body')}</p>
      {message !== null && message !== '' && (
        <figure className="maintenance-card__message">
          <figcaption className="maintenance-card__message-label">{t('maintenance.messageLabel')}</figcaption>
          <blockquote className="maintenance-card__message-text">{message}</blockquote>
        </figure>
      )}
      <Button size="md" className="maintenance-card__ok" onClick={onOk}>{t('maintenance.ok')}</Button>
    </HoloFrame>
  )
}
