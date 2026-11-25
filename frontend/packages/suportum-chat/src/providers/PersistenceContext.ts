import { createContext, useContext } from 'react'

/**
 * Persistencia de ESTE widget (prop `persist` de `SuportumChat`). `undefined` fuera de un widget: se usa la bandera global de
 * `lib/safeStorage.ts`. Es por instancia: dos widgets con distinto `persist` mantienen cada uno el suyo para el tema y el idioma.
 */
export const PersistenceContext = createContext<boolean | undefined>(undefined)

export function usePersistence(): boolean | undefined {
  return useContext(PersistenceContext)
}
