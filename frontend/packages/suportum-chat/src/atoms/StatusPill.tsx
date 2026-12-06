import type { CSSProperties } from 'react'

interface StatusPillProps {
  label: string
  active: boolean
  onClick: () => void
  /** Estado cuyo color pinta la pildora cuando esta activa (clase status-accent--<estado>). Sin el, usa el acento. */
  status?: string
  disabled?: boolean
  /** Color (`#rrggbb`) que se muestra como muestra redonda antes del texto. Llega al CSS como --swatch. */
  swatch?: string
  /** Con muestra, deja solo la muestra a la vista: el texto sigue disponible para lectores de pantalla y como title. */
  swatchOnly?: boolean
  /** Contador que se muestra despues del texto (en una pildora con muestra). */
  count?: number
}

// Pildora toggle (aria-pressed). Activa, se pinta con el color de su estado.
export function StatusPill({ label, active, onClick, status, disabled = false, swatch, swatchOnly = false, count }: StatusPillProps) {
  const hideLabel = swatch !== undefined && swatchOnly
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      title={hideLabel ? label : undefined}
      className={[
        'status-pill',
        status ? `status-accent--${status}` : '',
        swatch !== undefined ? 'status-pill--swatch' : '',
        hideLabel ? 'status-pill--swatch-only' : '',
        active ? 'status-pill--active' : '',
      ].filter(Boolean).join(' ')}
    >
      {swatch !== undefined && (
        <span className="status-pill__swatch" aria-hidden="true" style={{ '--swatch': swatch } as CSSProperties} />
      )}
      {hideLabel ? <span className="sr-only">{label}</span> : label}
      {count !== undefined && <span className="status-pill__count">{count}</span>}
    </button>
  )
}
