import { useEffect, useState } from 'react'
import { useProjectBrandingPublic } from './useProjectBrandingPublic'
import { usePersonalPosition } from './usePersonalPosition'
import { BRANDING_WAIT_MS, isBrandingReady } from '../lib/buttonLabel'
import { isPositionReady, resolvePosition } from '../lib/buttonPosition'
import type { Position } from '../lib/projectResponse'

/**
 * Esquina del boton flotante: eleccion personal de este dispositivo, si no la posicion del proyecto, si no la prop del sitio, si no
 * abajo a la derecha. `defaultPosition` es lo mismo sin la eleccion personal. `ready` indica que ya puede mostrarse sin saltar de esquina: hay eleccion personal, o la marca resolvio (o
 * fallo, o pasaron 1500 ms). Sin `apiUrl` usa eleccion personal, prop o defecto al instante. Nunca bloquea ni rompe el boton por un
 * fallo de red. `deferred` es verdadero si en el primer render el boton aun no estaba listo (aparece despues de esperar la marca): solo
 * entonces lleva la animacion de llegada.
 */
export function useButtonPosition(apiUrl: string, propPosition: Position | undefined): { position: Position; defaultPosition: Position; ready: boolean; deferred: boolean } {
  const { personal } = usePersonalPosition()
  const { position: projectPosition, isLoading } = useProjectBrandingPublic(apiUrl)
  const [waited, setWaited] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), BRANDING_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  const ready = isPositionReady(personal !== null, isBrandingReady(isLoading, waited))
  // Se fija en el primer render: con eleccion personal (o sin apiUrl) el boton sale de inmediato y conserva su entrada de siempre.
  const [deferred] = useState(!ready)

  return {
    position: resolvePosition(personal, projectPosition, propPosition),
    defaultPosition: resolvePosition(null, projectPosition, propPosition),
    ready,
    deferred,
  }
}
