import { useEffect, useState } from 'react'
import { useProjectBrandingPublic } from './useProjectBrandingPublic'
import { usePersonalButtonStyle } from './usePersonalButtonStyle'
import { BRANDING_WAIT_MS, isBrandingReady } from '../lib/buttonLabel'
import { isStyleReady, resolveButtonStyle, type ButtonStyle } from '../lib/buttonStyles'

/**
 * Estilo del boton flotante: eleccion personal de este dispositivo, si no el estilo del proyecto, si no `beacon`. `defaultStyle` es lo
 * mismo sin la eleccion personal. `ready` indica que ya puede mostrarse sin cambiar de estilo despues: hay eleccion personal, o la
 * marca resolvio (o fallo, o pasaron 1500 ms). Sin `apiUrl` usa la eleccion personal o `beacon` al instante. Un fallo de red cae a
 * `beacon` y nunca bloquea ni rompe el boton. `deferred` es verdadero si en el primer render el boton aun no estaba listo (aparece
 * despues de esperar la marca): solo entonces lleva la animacion de llegada.
 */
export function useButtonStyle(apiUrl: string): { style: ButtonStyle; defaultStyle: ButtonStyle; ready: boolean; deferred: boolean } {
  const { personal } = usePersonalButtonStyle()
  const { buttonStyle: projectStyle, isLoading } = useProjectBrandingPublic(apiUrl)
  const [waited, setWaited] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), BRANDING_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  const ready = isStyleReady(personal !== null, isBrandingReady(isLoading, waited))
  // Se fija en el primer render: con eleccion personal (o sin apiUrl) el boton sale de inmediato y conserva su entrada de siempre.
  const [deferred] = useState(!ready)

  return {
    style: resolveButtonStyle({ personal, project: projectStyle }),
    defaultStyle: resolveButtonStyle({ personal: null, project: projectStyle }),
    ready,
    deferred,
  }
}
