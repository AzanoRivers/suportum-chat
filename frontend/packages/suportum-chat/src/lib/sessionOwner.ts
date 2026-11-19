// Dueno de los datos cargados en los stores de listas: usuario + proyecto + apiUrl.
// Si cambia (otro usuario, otro proyecto, otra API) los datos del anterior se descartan.

export function ownerKey(userId: string | null, projectId: string | null, apiUrl: string): string {
  return `${userId ?? ''}|${projectId ?? ''}|${apiUrl}`
}

/**
 * True si pasar de prev a next es un cambio real de usuario o proyecto (con dueno previo ya conocido).
 * Si el userId o projectId previo estaba vacio (sesion externa que aun se verifica) no cuenta: es
 * completar la identidad de la misma sesion, y borrar datos vivos del chat seria un error.
 */
export function ownerSwitched(prev: string | null, next: string): boolean {
  if (prev === null || prev === next) return false
  const [pUser = '', pProject = ''] = prev.split('|')
  const [nUser = '', nProject = ''] = next.split('|')
  if (pUser === '' || pProject === '') return false
  return pUser !== nUser || pProject !== nProject
}

export interface OwnerTracker {
  /** Clave actual, o null si no hay dueno. */
  peek: () => string | null
  /** Registra la clave actual. Devuelve true si es distinta de la anterior (hay que resetear). */
  claim: (key: string) => boolean
  /** Olvida al dueno (logout). */
  clear: () => void
}

export function createOwnerTracker(): OwnerTracker {
  let current: string | null = null
  return {
    peek: () => current,
    claim: (key) => {
      const changed = current !== null && current !== key
      current = key
      return changed
    },
    clear: () => {
      current = null
    },
  }
}
