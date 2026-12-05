// Carga de paginas de una lista dirigida por el servidor: una sola peticion en vuelo y la ultima consulta gana.
// Si llega una consulta distinta (otro filtro, otra pagina) la respuesta en vuelo se descarta al llegar; la misma consulta
// reutiliza la peticion en vuelo. Las llamadas de quien carga son opacas: aqui no hay fetch, React ni stores, asi que se
// prueba sola. Lo que la pantalla ya muestra no se toca hasta que llega una respuesta vigente (la pagina anterior se conserva).
import { createFetchGate } from './requestSeq.ts'

export interface PageLoaderHooks<T> {
  /** Pide la pagina. Devuelve null si la respuesta no sirve; puede lanzar (se trata como fallo). */
  fetchPage: (query: string) => Promise<T | null>
  /** Empieza una carga vigente. */
  onStart: (query: string) => void
  /** Llego una respuesta vigente y valida. */
  onApplied: (data: T, query: string) => void
  /** La carga vigente fallo. */
  onFailed: (query: string) => void
}

export interface PageLoader {
  /**
   * Carga la consulta. Devuelve true si se aplico una respuesta vigente. `force` descarta lo que esta en vuelo aunque sea la
   * misma consulta (un evento en vivo ocurrio despues de que salio la peticion: su respuesta podria estar vieja).
   */
  load: (query: string, force?: boolean) => Promise<boolean>
  /** Descarta lo que esta en vuelo (cambio de sesion). */
  invalidate: () => void
}

export function createPageLoader<T>(hooks: PageLoaderHooks<T>): PageLoader {
  const gate = createFetchGate()
  let inFlight: string | null = null

  return {
    load: (query, force = false) => {
      if (inFlight !== null && (force || inFlight !== query)) gate.invalidate()
      return gate.run(async (isCurrent) => {
        inFlight = query
        hooks.onStart(query)
        let data: T | null = null
        try {
          data = await hooks.fetchPage(query)
        } catch {
          data = null
        }
        if (!isCurrent()) return false
        inFlight = null
        if (data === null) {
          hooks.onFailed(query)
          return false
        }
        hooks.onApplied(data, query)
        return true
      })
    },
    invalidate: () => {
      gate.invalidate()
      inFlight = null
    },
  }
}
