// Control de peticiones de las listas: una sola en vuelo por store y descarte de respuestas obsoletas.
// Si ya hay una peticion en vuelo se reutiliza su promesa (no se lanza otra solapada). invalidate()
// (al resetear el store por cambio de sesion) hace que la respuesta en vuelo se descarte al llegar.

export interface FetchGate {
  /** Ejecuta la tarea, o devuelve la promesa en vuelo. La tarea nunca debe lanzar y recibe isCurrent. */
  run: (task: (isCurrent: () => boolean) => Promise<boolean>) => Promise<boolean>
  /** Descarta lo que esta en vuelo y permite lanzar una nueva peticion de inmediato. */
  invalidate: () => void
}

export function createFetchGate(): FetchGate {
  let seq = 0
  let inFlight: Promise<boolean> | null = null

  return {
    run: (task) => {
      if (inFlight) return inFlight
      const mine = ++seq
      const promise: Promise<boolean> = task(() => mine === seq).finally(() => {
        if (inFlight === promise) inFlight = null
      })
      inFlight = promise
      return promise
    },
    invalidate: () => {
      seq += 1
      inFlight = null
    },
  }
}
