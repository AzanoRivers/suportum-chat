import { useEffect, useState } from 'react'
import { useProjectBrandingPublic } from './useProjectBrandingPublic'
import { BRANDING_WAIT_MS, isBrandingReady, resolveButtonLabel } from '../lib/buttonLabel'

/**
 * Texto del boton flotante: etiqueta del proyecto, si no la prop del sitio, si no el defecto. `ready` indica que ya puede
 * mostrarse sin que cambie despues (la marca resolvio, fallo, o pasaron 1500 ms). Sin `apiUrl` usa prop o defecto al instante.
 * Nunca bloquea ni rompe el boton por un fallo de red.
 */
export function useButtonLabel(apiUrl: string, propLabel: string | undefined, fallback: string): { label: string; ready: boolean } {
  const { buttonLabel, isLoading } = useProjectBrandingPublic(apiUrl)
  const [waited, setWaited] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), BRANDING_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  return {
    label: resolveButtonLabel(buttonLabel, propLabel, fallback),
    ready: isBrandingReady(isLoading, waited),
  }
}
