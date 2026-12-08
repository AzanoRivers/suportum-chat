import { useEffect, useState } from 'react'
import {
  EMPTY_BRANDING,
  getCachedBranding,
  loadBranding,
  subscribeBranding,
  type BrandingData,
} from '../lib/brandingStore'
import type { Position } from '../lib/projectResponse'
import type { HomeTitle } from '../lib/homeTitle'
import type { ThemeId } from '../lib/themes'
import type { ButtonStyle } from '../lib/buttonStyles'
import { useBrandingKey } from '../providers/BrandingKeyContext'

interface ProjectBranding {
  logoUrl: string | null
  projectName: string | null
  /** Etiqueta del boton de chat guardada por el admin (`button_label`), o null si no hay. */
  buttonLabel: string | null
  /** Esquina por defecto del boton de chat guardada por el admin (`position`), o null si no hay. */
  position: Position | null
  /** Titulo del inicio por idioma guardado por el admin (`home_title`), o null si no hay. */
  homeTitle: HomeTitle | null
  /** Tema global del proyecto guardado por el admin (`theme`), o null si no hay. */
  theme: ThemeId | null
  /** Estilo por defecto del boton de chat guardado por el admin (`button_style`), o null si no hay. */
  buttonStyle: ButtonStyle | null
  isLoading: boolean
}

// La cache de modulo y la peticion compartida viven en lib/brandingStore (evita fetches duplicados cuando varias vistas montan
// a la vez y permite actualizar la etiqueta en vivo al guardar Ajustes). Se indexa por `apiUrl` y por la clave publica del widget
// (BrandingKeyContext), asi los hooks y vistas que ya llamaban con `apiUrl` no cambian de firma.
export function useProjectBrandingPublic(apiUrl: string): ProjectBranding {
  const apiKey = useBrandingKey()
  const [data, setData] = useState<BrandingData>(() => getCachedBranding(apiUrl, apiKey) ?? EMPTY_BRANDING)
  const [isLoading, setIsLoading] = useState(!!apiUrl && !getCachedBranding(apiUrl, apiKey))

  useEffect(() => {
    if (!apiUrl) {
      setIsLoading(false)
      return
    }
    let alive = true
    const cached = getCachedBranding(apiUrl, apiKey)
    if (cached) {
      setData(cached)
      setIsLoading(false)
    } else {
      setIsLoading(true)
      void loadBranding(apiUrl, apiKey).then((result) => {
        if (!alive) return
        setData(result)
        setIsLoading(false)
      })
    }
    // Cambios posteriores de la cache (p. ej. el admin guarda otra etiqueta en Ajustes).
    const unsubscribe = subscribeBranding(() => {
      const next = getCachedBranding(apiUrl, apiKey)
      if (alive && next) setData(next)
    })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [apiUrl, apiKey])

  return { logoUrl: data.logoUrl, projectName: data.projectName, buttonLabel: data.buttonLabel, position: data.position, homeTitle: data.homeTitle, theme: data.theme, buttonStyle: data.buttonStyle, isLoading }
}
