import { currencyChoices } from '../lib/currency'
import { currencyLabel } from '../lib/money'

interface CurrencySelectProps {
  value: string
  onChange: (code: string) => void
  /** Monedas aceptadas (lista del servidor). La actual siempre se ofrece aunque no este. */
  supported: readonly string[]
  id?: string
  disabled?: boolean
  /** Nombre accesible cuando no hay un label asociado por `id`. */
  ariaLabel?: string
}

// Selector de moneda: lista nativa (teclado y rueda de iOS gratis) con simbolo y codigo ("$ USD", "MX$ MXN"). El texto 16px del
// campo evita el auto-zoom de iOS Safari. Los colores del desplegable salen del tema (atoms/inputs.css, .field-select).
export function CurrencySelect({ value, onChange, supported, id, disabled = false, ariaLabel }: CurrencySelectProps) {
  const options = currencyChoices(supported, value)
  return (
    <select
      id={id}
      className="field-input field-select"
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((code) => (
        <option key={code} value={code}>{currencyLabel(code)}</option>
      ))}
    </select>
  )
}
