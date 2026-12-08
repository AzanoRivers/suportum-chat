// Guardado con espera (debounce) de un valor: cada `schedule` reinicia la cuenta y gana el ultimo valor; `flush` lo guarda ya (sin esperar)
// y `cancel` lo descarta. Logica pura: los temporizadores se inyectan para probarla sin reloj real. Nunca lanza (si `run` lanza, el
// error no se propaga: quien guarda es responsable de devolver resultados, no de lanzar).

export interface DebouncedSaver<T> {
  /** Guarda `value` tras la espera; una llamada nueva antes de que venza la reemplaza. */
  schedule: (value: T) => void
  /** Guarda ya el valor pendiente, si lo hay. Devuelve true si habia algo. */
  flush: () => boolean
  /** Descarta el valor pendiente sin guardarlo. */
  cancel: () => void
  /** Hay un valor esperando. */
  hasPending: () => boolean
}

export interface SaverTimers {
  set: (callback: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

const REAL_TIMERS: SaverTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export function createDebouncedSaver<T>(run: (value: T) => void, delayMs: number, timers: SaverTimers = REAL_TIMERS): DebouncedSaver<T> {
  let handle: unknown = null
  let pending: { value: T } | null = null

  const stop = () => {
    if (handle !== null) timers.clear(handle)
    handle = null
  }
  const fire = (): boolean => {
    stop()
    const item = pending
    pending = null
    if (!item) return false
    try {
      run(item.value)
    } catch {
      // `run` no debe lanzar; si lo hace, no se rompe quien programo el guardado.
    }
    return true
  }

  return {
    schedule: (value) => {
      stop()
      pending = { value }
      handle = timers.set(() => { handle = null; fire() }, delayMs)
    },
    flush: fire,
    cancel: () => {
      stop()
      pending = null
    },
    hasPending: () => pending !== null,
  }
}
