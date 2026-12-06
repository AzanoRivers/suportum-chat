interface SettingsDividerProps {
  /** Texto corto del separador (por ejemplo "Admin"). Tambien es su nombre accesible. */
  label: string
}

// Separador pequeno entre grupos de opciones de una pantalla de Ajustes: linea fina de acento tenue y un texto corto a la izquierda.
// Todo lo que va debajo es del grupo que nombra (hoy "Admin": opciones que solo ve el administrador). Reutilizable.
export function SettingsDivider({ label }: SettingsDividerProps) {
  return (
    <div className="settings-divider" role="separator" aria-label={label}>
      <span className="settings-divider__text" aria-hidden="true">{label}</span>
      <span className="settings-divider__line" aria-hidden="true" />
    </div>
  )
}
