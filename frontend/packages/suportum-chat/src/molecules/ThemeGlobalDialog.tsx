import { useCallback, useRef } from 'react'
import { useI18n } from '../i18n'
import { ConfirmDialog } from './ConfirmDialog'
import type { ConfirmOutcome } from '../lib/confirmDialog'

interface ThemeGlobalDialogProps {
  /** Guarda de verdad. Solo se llama si el admin confirmo, y despues de la salida del dialogo. */
  onApply: () => void
  /** El dialogo termino (confirmado o cancelado): quien lo monto lo desmonta. */
  onClosed: () => void
  /** Elemento al que vuelve el foco si se cancela (el boton Guardar). */
  returnFocusTo?: HTMLElement | null
  fallbackFocus?: () => HTMLElement | null
}

// Aviso previo a cambiar el tema GLOBAL del proyecto (f46): afecta a todos los clientes y agentes que no hayan elegido el suyo. Es el
// ConfirmDialog con la variante cyber, igual que el de cerrar sesion: Cancelar (foco inicial, boton seguro), Escape y un clic en el
// fondo lo cierran sin guardar nada. Confirmar deja terminar la salida glitch y entonces guarda el formulario.
export function ThemeGlobalDialog({ onApply, onClosed, returnFocusTo, fallbackFocus }: ThemeGlobalDialogProps) {
  const { t } = useI18n()
  const confirmed = useRef(false)
  // Las dos acciones se leen al cerrar: un cambio de identidad en el padre no reinicia el temporizador de salida del dialogo.
  const actions = useRef({ onApply, onClosed })
  actions.current = { onApply, onClosed }

  const confirm = useCallback(async (): Promise<ConfirmOutcome> => {
    confirmed.current = true
    return { ok: true }
  }, [])

  const closed = useCallback(() => {
    const apply = confirmed.current
    confirmed.current = false
    actions.current.onClosed()
    if (apply) actions.current.onApply()
  }, [])

  return (
    <ConfirmDialog
      variant="cyber"
      tone="warning"
      dismissOnOutside
      title={t('settings.themeScope.confirm.title')}
      description={t('settings.themeScope.confirm.body')}
      confirmLabel={t('settings.themeScope.confirm.confirm')}
      cancelLabel={t('settings.themeScope.confirm.cancel')}
      busyLabel={t('settings.themeScope.confirm.busy')}
      errorText={t('settings.themeScope.confirm.error')}
      onConfirm={confirm}
      onClosed={closed}
      returnFocusTo={returnFocusTo}
      fallbackFocus={fallbackFocus}
    />
  )
}
