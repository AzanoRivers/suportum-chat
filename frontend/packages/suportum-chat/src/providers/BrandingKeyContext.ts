import { createContext, useContext } from 'react'

/**
 * Clave publica del proyecto de ESTE widget (prop `apiKey` de `SuportumChat`, la que pasa el integrador). Es por instancia: la marca
 * publica (`/setup/branding`) se pide y se cachea por `apiUrl` y clave, asi dos widgets de proyectos distintos en una misma pagina no
 * comparten marca. Vacia fuera de un widget o en instalaciones viejas sin clave: se comporta como antes. No cambia al regenerar la clave
 * desde Ajustes (esa clave nueva solo la usan los sockets): la marca ya cacheada sigue siendo la de este widget.
 */
export const BrandingKeyContext = createContext<string>('')

export function useBrandingKey(): string {
  return useContext(BrandingKeyContext)
}
