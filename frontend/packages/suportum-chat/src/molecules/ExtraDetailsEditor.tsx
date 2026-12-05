import { Plus, X } from 'lucide-react'
import { useI18n } from '../i18n'
import {
  EXTRA_LABEL_MAX,
  EXTRA_MAX_ITEMS,
  EXTRA_VALUE_MAX,
  canAddRow,
  type ExtraDraftError,
  type ExtraDraftRow,
} from '../lib/orderExecution'

interface ExtraDetailsEditorProps {
  rows: ExtraDraftRow[]
  onChange: (rows: ExtraDraftRow[]) => void
  /** Error de validacion y la fila (0 basada) a la que corresponde. */
  error?: { error: ExtraDraftError; row: number } | null
  disabled?: boolean
}

// Editor de filas etiqueta y valor (maximo 20, con contadores 60 y 500). Texto plano: lo escrito se envia tal cual.
export function ExtraDetailsEditor({ rows, onChange, error = null, disabled = false }: ExtraDetailsEditorProps) {
  const { t } = useI18n()

  const nextKey = rows.reduce((max, r) => Math.max(max, r.key), 0) + 1
  const setRow = (key: number, patch: Partial<Pick<ExtraDraftRow, 'label' | 'value'>>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  return (
    <div className="extra-editor">
      {rows.map((row, index) => {
        const rowError = error !== null && error.row === index ? t(`orders.extra.${error.error}`) : ''
        const labelBad = rowError !== '' && error?.error !== 'valueTooLong'
        return (
          <div key={row.key} className="extra-row" role="group" aria-label={t('orders.extra.row').replace('{n}', String(index + 1))}>
            <div className="extra-row__fields">
              <div className="extra-row__field">
                <input
                  type="text"
                  className={['field-input', labelBad ? 'field-input--error' : ''].filter(Boolean).join(' ')}
                  value={row.label}
                  maxLength={EXTRA_LABEL_MAX}
                  placeholder={t('orders.extra.label')}
                  aria-label={t('orders.extra.label')}
                  disabled={disabled}
                  onChange={(e) => setRow(row.key, { label: e.target.value })}
                />
                <span className="extra-counter">{row.label.length}/{EXTRA_LABEL_MAX}</span>
              </div>
              <div className="extra-row__field">
                <textarea
                  className="field-input extra-row__value"
                  rows={2}
                  value={row.value}
                  maxLength={EXTRA_VALUE_MAX}
                  placeholder={t('orders.extra.value')}
                  aria-label={t('orders.extra.value')}
                  disabled={disabled}
                  onChange={(e) => setRow(row.key, { value: e.target.value })}
                />
                <span className="extra-counter">{row.value.length}/{EXTRA_VALUE_MAX}</span>
              </div>
              <p className="extra-row__error" role="alert">{rowError}</p>
            </div>
            <button
              type="button"
              className="extra-row__remove"
              title={t('orders.extra.remove')}
              aria-label={t('orders.extra.remove')}
              disabled={disabled}
              onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )
      })}
      <div className="extra-editor__foot">
        <button
          type="button"
          className="estimate-btn"
          disabled={disabled || !canAddRow(rows.length)}
          onClick={() => onChange([...rows, { key: nextKey, label: '', value: '' }])}
        >
          <Plus size={14} aria-hidden="true" />
          {t('orders.extra.add')}
        </button>
        {!canAddRow(rows.length) && (
          <span className="extra-counter" role="status">{t('orders.extra.limit').replace('{n}', String(EXTRA_MAX_ITEMS))}</span>
        )}
      </div>
    </div>
  )
}
