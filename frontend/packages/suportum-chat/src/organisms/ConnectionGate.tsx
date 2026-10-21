import { useEffect, useRef, useState } from 'react'
import { ConnectionBanner } from '../molecules/ConnectionBanner'
import { ConnectionState } from '../molecules/ConnectionState'
import { CONNECTION_DEADLINE_MS } from '../hooks/useSocketStatus'

// Cada cuanto se reintenta la carga mientras no haya datos y no se agote el plazo.
const RETRY_EVERY_MS = 2500

interface ConnectionGateProps {
  /** Ya se cargaron datos al menos una vez. */
  hasLoaded: boolean
  /** El ultimo intento de carga fallo. */
  failed: boolean
  /** Hay una carga en curso (evita apilar reintentos). */
  isLoading: boolean
  onRetry: () => void
  children: React.ReactNode
}

/**
 * Envuelve una app que carga datos del backend. Sin datos y con la carga fallando, en vez de
 * mostrar una pantalla vacia muestra "Reintentando..." y reintenta sola. Si a los 15 s sigue
 * sin cargar (falle o simplemente no responda) muestra el error de conexion con un boton para
 * reintentar. Con datos ya cargados y un refresco fallido, deja ver el contenido con una
 * franja de aviso.
 */
export function ConnectionGate({ hasLoaded, failed, isLoading, onRetry, children }: ConnectionGateProps) {
  const [timedOut, setTimedOut] = useState(false)
  const [cycle, setCycle] = useState(0)
  const onRetryRef = useRef(onRetry)
  onRetryRef.current = onRetry
  const isLoadingRef = useRef(isLoading)
  isLoadingRef.current = isLoading

  // Plazo de 15 s desde que se monta (o desde el ultimo "reintentar" manual).
  useEffect(() => {
    if (hasLoaded) {
      setTimedOut(false)
      return
    }
    const id = setTimeout(() => setTimedOut(true), CONNECTION_DEADLINE_MS)
    return () => clearTimeout(id)
  }, [hasLoaded, cycle])

  // Reintentos automaticos mientras hay fallo y el plazo no se agoto.
  const retrying = !hasLoaded && failed && !timedOut
  useEffect(() => {
    if (!retrying) return
    const id = setInterval(() => {
      if (!isLoadingRef.current) onRetryRef.current()
    }, RETRY_EVERY_MS)
    return () => clearInterval(id)
  }, [retrying])

  const handleManualRetry = () => {
    setTimedOut(false)
    setCycle((c) => c + 1)
    onRetry()
  }

  if (!hasLoaded && timedOut) return <ConnectionState variant="error" onRetry={handleManualRetry} />
  if (retrying) return <ConnectionState variant="retrying" onRetry={handleManualRetry} />

  if (hasLoaded && failed) {
    return (
      <div className="connection-gate">
        <ConnectionBanner variant="reconnecting" />
        {children}
      </div>
    )
  }

  return <>{children}</>
}
