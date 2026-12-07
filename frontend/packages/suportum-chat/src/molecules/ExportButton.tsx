import { FileSpreadsheet } from 'lucide-react'
import { useI18n } from '../i18n'
import { Spinner } from '../atoms/Spinner'

interface ExportButtonProps {
  /** Hay un pedido en vuelo: muestra el spinner y no admite otro clic (sigue enfocable). */
  busy: boolean
  /** Sin resultados que exportar. */
  disabled?: boolean
  /** Recibe el boton pulsado: de el sale el lugar, dentro del widget, donde se cuelga el enlace temporal de descarga. */
  onExport: (opener: HTMLElement) => void
}

// Boton de solo icono "Exportar a Excel" de las barras de filtros (Ordenes, Wallet y Cuentas). Presentacional: la logica vive
// en useExcelExport y quien lo usa decide si renderizarlo (solo staff). Mismo objetivo de 44px que los demas botones de la barra.
export function ExportButton({ busy, disabled = false, onExport }: ExportButtonProps) {
  const { t } = useI18n()
  const label = t('excel.export')
  return (
    <button
      type="button"
      className="bar-icon-btn export-btn"
      title={label}
      aria-label={label}
      disabled={disabled}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={(e) => {
        if (!busy) onExport(e.currentTarget)
      }}
    >
      {busy ? <Spinner size="sm" label={t('excel.exporting')} /> : <FileSpreadsheet size={16} aria-hidden="true" />}
    </button>
  )
}
