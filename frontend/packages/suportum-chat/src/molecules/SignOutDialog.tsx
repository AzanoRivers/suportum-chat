import { useCallback, useRef } from 'react'
import { useI18n } from '../i18n'
import { ConfirmDialog } from './ConfirmDialog'
import type { ConfirmOutcome } from '../lib/confirmDialog'

interface SignOutDialogProps {
  /** Cierra la sesion de verdad. Solo se llama si el usuario confirmo, y despues de la salida del dialogo. */
  onSignOut: () => void
  /** El dialogo termino (confirmado o cancelado): quien lo monto lo desmonta. */
  onClosed: () => void
  /** Elemento al que vuelve el foco si se cancela. */
  returnFocusTo?: HTMLElement | null
  fallbackFocus?: () => HTMLElement | null
}

// Confirmacion previa al cierre de sesion hecho por el usuario (los cierres automaticos, por expiracion, mantenimiento o
// expulsion, no pasan por aqui). Es el ConfirmDialog con la variante cyber: Cancelar (foco inicial, boton seguro), Escape y un
// clic en el fondo lo cierran sin cerrar la sesion. Confirmar deja terminar la salida glitch y entonces cierra la sesion.
export function SignOutDialog({ onSignOut, onClosed, returnFocusTo, fallbackFocus }: SignOutDialogProps) {
  const { t } = useI18n()
  const confirmed = useRef(false)

  const confirm = useCallback(async (): Promise<ConfirmOutcome> => {
    confirmed.current = true
    return { ok: true }
  }, [])

  const closed = useCallback(() => {
    const signOut = confirmed.current
    confirmed.current = false
    onClosed()
    if (signOut) onSignOut()
  }, [onClosed, onSignOut])

  return (
    <ConfirmDialog
      variant="cyber"
      tone="warning"
      dismissOnOutside
      title={t('auth.signOutConfirm.title')}
      description={t('auth.signOutConfirm.body')}
      confirmLabel={t('auth.signOutConfirm.confirm')}
      cancelLabel={t('auth.signOutConfirm.cancel')}
      busyLabel={t('auth.signOutConfirm.busy')}
      errorText={t('auth.signOutConfirm.error')}
      onConfirm={confirm}
      onClosed={closed}
      returnFocusTo={returnFocusTo}
      fallbackFocus={fallbackFocus}
    />
  )
}
