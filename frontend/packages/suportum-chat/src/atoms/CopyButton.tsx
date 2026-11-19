import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'

interface CopyButtonProps {
  /** Texto que se copia al portapapeles. */
  value: string
  /** Nombre accesible del boton (por ejemplo "Copiar id"). */
  label: string
  /** Aviso breve tras copiar, anunciado con aria-live. */
  copiedLabel: string
}

const FEEDBACK_MS = 2000

// Boton icono que copia un texto. Si el portapapeles no esta disponible no hace nada.
export function CopyButton({ value, label, copiedLabel }: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const handleCopy = async () => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      return
    }
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), FEEDBACK_MS)
  }

  return (
    <button
      type="button"
      className={['copy-btn', copied ? 'copy-btn--copied' : ''].filter(Boolean).join(' ')}
      aria-label={label}
      title={copied ? copiedLabel : label}
      onClick={() => { void handleCopy() }}
    >
      {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
      <span className="sr-only" aria-live="polite">{copied ? copiedLabel : ''}</span>
    </button>
  )
}
