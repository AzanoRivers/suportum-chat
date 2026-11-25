import { createContext } from 'react'

/** Reafirma la posicion del widget en la capa superior (ver `lib/topLayer.ts`). Sin efecto fuera de `ShadowHost`. */
export const TopLayerContext = createContext<(() => void) | null>(null)
