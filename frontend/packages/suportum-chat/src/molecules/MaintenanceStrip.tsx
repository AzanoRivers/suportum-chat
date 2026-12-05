import { Wrench } from 'lucide-react'
import { useI18n } from '../i18n'

// Franja discreta "Mantenimiento activo": la ve el admin con sesion mientras dura.
export function MaintenanceStrip() {
  const { t } = useI18n()
  return (
    <div className="maintenance-strip" role="status">
      <Wrench size={12} strokeWidth={2} aria-hidden="true" />
      <span className="maintenance-strip__text">{t('maintenance.stripActive')}</span>
    </div>
  )
}
