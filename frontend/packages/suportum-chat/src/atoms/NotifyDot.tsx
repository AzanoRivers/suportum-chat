interface NotifyDotProps {
  className?: string
  /** Texto accesible. Sin el, el punto es decorativo. */
  label?: string
}

// Punto naranja titilante de "hay algo nuevo". Su tamano sale de --notify-dot-size.
export function NotifyDot({ className, label }: NotifyDotProps) {
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true }
  return <span className={['notify-dot', className].filter(Boolean).join(' ')} {...a11y} />
}
