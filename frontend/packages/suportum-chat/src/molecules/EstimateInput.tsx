import { useEffect, useId, useState } from 'react'
import { useI18n } from '../i18n'
import {
  ESTIMATE_SHORTCUTS,
  estimateInRange,
  fromLocalInput,
  shortcutEstimate,
  toLocalInput,
} from '../lib/orderExecution'

interface EstimateInputProps {
  /** Fecha actual (ISO) o null. */
  value: string | null
  /** Se llama con la fecha elegida (atajo o fecha escrita) o con null (Quitar). Una fecha fuera de rango no se envia. */
  onPick: (iso: string | null) => void
  disabled?: boolean
}

// Control de la entrega estimada (solo staff): atajos, fecha y hora local y "Quitar". Es controlado desde fuera: en el detalle
// `onPick` guarda por PATCH; en el formulario de creacion solo fija el valor.
export function EstimateInput({ value, onPick, disabled = false }: EstimateInputProps) {
  const { t } = useI18n()
  const uid = useId()
  const [local, setLocal] = useState(() => toLocalInput(value))
  const [invalid, setInvalid] = useState(false)

  // Si la fecha cambia desde fuera (guardado, evento en vivo) el campo la sigue.
  useEffect(() => {
    setLocal(toLocalInput(value))
    setInvalid(false)
  }, [value])

  const saveLocal = () => {
    const iso = fromLocalInput(local)
    if (iso === null || !estimateInRange(new Date(iso).getTime(), Date.now())) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    onPick(iso)
  }

  return (
    <div className="estimate-input">
      <div className="estimate-input__shortcuts" role="group" aria-label={t('orders.estimate.shortcuts')}>
        {ESTIMATE_SHORTCUTS.map((s) => (
          <button
            key={s.id}
            type="button"
            className="estimate-chip"
            disabled={disabled}
            onClick={() => onPick(shortcutEstimate(s.id, Date.now()))}
          >
            {t(`orders.estimate.${s.id}`)}
          </button>
        ))}
      </div>
      <label className="estimate-input__label" htmlFor={`${uid}-dt`}>{t('orders.estimate.custom')}</label>
      <div className="estimate-input__row">
        <input
          id={`${uid}-dt`}
          type="datetime-local"
          className="field-input estimate-input__field"
          value={local}
          disabled={disabled}
          aria-invalid={invalid ? 'true' : 'false'}
          onChange={(e) => { setLocal(e.target.value); setInvalid(false) }}
        />
        <button type="button" className="estimate-btn" disabled={disabled || local === ''} onClick={saveLocal}>
          {t('orders.estimate.save')}
        </button>
        <button type="button" className="estimate-btn estimate-btn--ghost" disabled={disabled || value === null} onClick={() => onPick(null)}>
          {t('orders.estimate.remove')}
        </button>
      </div>
      <p className="estimate-input__error" role="alert">{invalid ? t('orders.estimate.invalid') : ''}</p>
    </div>
  )
}
