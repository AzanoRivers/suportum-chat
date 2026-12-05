// Retraso de una accion que puede pedirse muchas veces seguidas: solo corre una vez, tras una pausa sin nuevas peticiones.
// Los temporizadores se inyectan para probarlo sin esperar; por defecto usa los del entorno.

export interface Debouncer {
  /** Pide la accion: reinicia la espera. */
  call: () => void
  /** Descarta la accion pendiente (por ejemplo al desmontar). */
  cancel: () => void
  /** Hay una accion esperando. */
  pending: () => boolean
}

export interface TimerApi {
  set: (fn: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

const ENV_TIMERS: TimerApi = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export function createDebouncer(task: () => void, ms: number, timers: TimerApi = ENV_TIMERS): Debouncer {
  let handle: unknown = null
  let waiting = false
  const cancel = (): void => {
    if (waiting) timers.clear(handle)
    handle = null
    waiting = false
  }
  return {
    call: () => {
      cancel()
      waiting = true
      handle = timers.set(() => {
        handle = null
        waiting = false
        task()
      }, ms)
    },
    cancel,
    pending: () => waiting,
  }
}
