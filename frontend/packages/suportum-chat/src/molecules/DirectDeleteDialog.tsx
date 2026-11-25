import { useI18n } from '../i18n'
import { ConfirmDialog, type ConfirmOutcome } from './ConfirmDialog'
import { deleteBodyKey, fillName } from '../lib/directDelete'

export type DeleteOutcome = ConfirmOutcome

interface DirectDeleteDialogProps {
  /** Nombre de la otra persona del chat (se nombra en el aviso). */
  name: string
  /** Rol de quien borra: decide el texto. */
  role: string | null
  /** Hace el borrado real. Nunca debe lanzar: devuelve el resultado. */
  onConfirm: () => Promise<DeleteOutcome>
  /** Se llama cuando el dialogo ya termino su salida (cancelado o borrado): quien lo monto lo desmonta. */
  onClosed: () => void
  /** Elemento al que volvio el foco antes de abrir (puede haberse desmontado). */
  returnFocusTo?: HTMLElement | null
  /** Donde mandar el foco si `returnFocusTo` ya no existe (por ejemplo, la tarjeta se borro). */
  fallbackFocus?: () => HTMLElement | null
}

/** Advertencia al borrar un chat directo: solo pone los textos; el comportamiento es el de ConfirmDialog. */
export function DirectDeleteDialog({ name, role, onConfirm, onClosed, returnFocusTo, fallbackFocus }: DirectDeleteDialogProps) {
  const { t } = useI18n()
  return (
    <ConfirmDialog
      title={t('inbox.delete.title')}
      description={fillName(t(deleteBodyKey(role)), name, t('inbox.delete.someone'))}
      confirmLabel={t('inbox.delete.confirm')}
      cancelLabel={t('inbox.delete.cancel')}
      busyLabel={t('inbox.delete.deleting')}
      errorText={t('inbox.delete.error')}
      tone="danger"
      onConfirm={onConfirm}
      onClosed={onClosed}
      returnFocusTo={returnFocusTo}
      fallbackFocus={fallbackFocus}
    />
  )
}
