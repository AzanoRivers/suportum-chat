import { useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { useI18n } from '../i18n'
import { Button } from '../atoms/Button'
import { Spinner } from '../atoms/Spinner'

interface ErrorPlaceholderProps {
  code: string
  /**
   * Si se indica, muestra un boton para volver a intentar la operacion que fallo. Si devuelve una promesa, el boton
   * muestra un loader y queda deshabilitado hasta que termine.
   */
  onRetry?: () => void | Promise<void>
}

export function ErrorPlaceholder({ code, onRetry }: ErrorPlaceholderProps) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)

  const retry = () => {
    if (!onRetry || busy) return
    const result = onRetry()
    if (result instanceof Promise) {
      setBusy(true)
      void result.finally(() => setBusy(false))
    }
  }

  const message = t(`errors.${code}`)
  // If translation key missing, t() returns the key itself - show code directly
  const display = message === `errors.${code}` ? code : message

  return (
    <div className="flex flex-col items-center justify-center gap-3 h-full text-(--color-status-cancelled)">
      <AlertCircle size={32} />
      <p className="text-sm text-center">{display}</p>
      {onRetry && (
        <Button type="button" variant="ghost" size="sm" onClick={retry} disabled={busy}>
          {busy && <Spinner size="sm" label={t('common.retry')} />}
          {t('common.retry')}
        </Button>
      )}
    </div>
  )
}
