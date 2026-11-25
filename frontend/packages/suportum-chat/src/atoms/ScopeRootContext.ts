import { createContext, useContext } from 'react'

/**
 * Shadow root que contiene al widget (lo expone `ShadowHost`). `null` fuera de `ShadowHost` o en el modo de respaldo sin shadow:
 * entonces el widget escucha solo en `document`. Ver `lib/scopeEvents.ts`.
 */
export const ScopeRootContext = createContext<ShadowRoot | null>(null)

export function useScopeRoot(): ShadowRoot | null {
  return useContext(ScopeRootContext)
}
