interface StatusPillProps {
  label: string
  active: boolean
  onClick: () => void
  /** Estado cuyo color pinta la pildora cuando esta activa (clase status-accent--<estado>). Sin el, usa el acento. */
  status?: string
  disabled?: boolean
}

// Pildora toggle (aria-pressed). Activa, se pinta con el color de su estado.
export function StatusPill({ label, active, onClick, status, disabled = false }: StatusPillProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={[
        'status-pill',
        status ? `status-accent--${status}` : '',
        active ? 'status-pill--active' : '',
      ].filter(Boolean).join(' ')}
    >
      {label}
    </button>
  )
}
