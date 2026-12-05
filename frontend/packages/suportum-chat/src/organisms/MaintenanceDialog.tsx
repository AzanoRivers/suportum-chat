import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { MaintenanceCard } from '../molecules/MaintenanceCard'
import { dismissMaintenance, useMaintenanceStore } from '../store/maintenanceStore'
import { useAuthStore } from '../store/authStore'
import { showMaintenanceDialog } from '../lib/maintenance'
import { useI18n } from '../i18n'

/**
 * Ventana modal de mantenimiento (f28): la tarjeta holograma cyberpunk SUPERPUESTA al login (o a donde estaba el usuario tras una
 * expulsion), nunca en su lugar. role="dialog" aria-modal, foco atrapado en el unico control (Ok) y Escape u Ok la cierran; el
 * contenido de debajo queda inerte mientras esta abierta (WidgetShell). Se abre sola por estado (lib/maintenance.ts): al abrir el
 * widget con mantenimiento activo, por un login rechazado con 503 y por una expulsion. Ok deja el login normal, donde los admin
 * pueden entrar. Los admin nunca la ven.
 */
export function MaintenanceDialog() {
  const { t } = useI18n()
  const open = useMaintenanceStore((s) => s.open)
  const message = useMaintenanceStore((s) => s.message)
  const role = useAuthStore((s) => s.role)
  const titleId = useId()
  const bodyId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const visible = showMaintenanceDialog({ open, role })

  useEffect(() => {
    if (visible) rootRef.current?.querySelector('button')?.focus()
  }, [visible])

  if (!visible) return null

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      dismissMaintenance()
    } else if (e.key === 'Tab') {
      // Un solo control enfocable: el foco no sale de la ventana.
      e.preventDefault()
      rootRef.current?.querySelector('button')?.focus()
    }
  }

  return (
    <div
      ref={rootRef}
      className="maintenance-dialog suportum-glitch-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      aria-label={t('maintenance.title')}
      onKeyDown={onKeyDown}
    >
      <MaintenanceCard message={message} onOk={dismissMaintenance} titleId={titleId} bodyId={bodyId} />
    </div>
  )
}
