import { useState } from 'react'
import { CopyButton } from '../atoms/CopyButton'

interface CopyFieldProps {
  /** Texto que se muestra y se copia. Siempre como texto de React (nunca HTML). */
  value: string
  /** Nombre accesible del boton Copiar y del campo. */
  label: string
  /** Aviso breve tras copiar (aria-live). */
  copiedLabel: string
  /** Mensaje visible si el portapapeles falla (por ejemplo "No se pudo copiar, seleccionala a mano"). Sin el, el fallo es silencioso. */
  failedLabel?: string
  /** Bloque de varias lineas (por ejemplo un ejemplo de codigo) en vez de una sola linea. */
  multiline?: boolean
  /** Texto mostrado en lugar del valor (por ejemplo la clave enmascarada). Lo que se copia sigue siendo `value`. */
  display?: string
}

// Campo de solo lectura con boton Copiar. El portapapeles solo se escribe desde el clic del boton (CopyButton) y nunca se lee.
// Una sola linea: recorta con puntos suspensivos y el valor completo va en el title. Varias lineas: se ajusta y se desplaza.
export function CopyField({ value, label, copiedLabel, failedLabel, multiline = false, display }: CopyFieldProps) {
  const [failed, setFailed] = useState(false)
  const shown = display ?? value
  return (
    <div className={['copy-field', multiline ? 'copy-field--multiline' : ''].filter(Boolean).join(' ')}>
      {multiline
        ? <pre className="copy-field__value copy-field__value--block" aria-label={label} tabIndex={0}>{shown}</pre>
        : <code className="copy-field__value" title={shown} aria-label={label}>{shown}</code>}
      <CopyButton value={value} label={label} copiedLabel={copiedLabel} onResult={(ok) => setFailed(!ok)} />
      {failedLabel !== undefined && (
        <span className="copy-field__error" role="status" aria-live="polite">{failed ? failedLabel : ''}</span>
      )}
    </div>
  )
}
