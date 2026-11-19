// Estado de carga de las listas (tickets, pedidos, usuarios, chats de Soporte).
// Stale-while-revalidate: solo la primera carga muestra "cargando". Con datos ya cargados
// el refresco es silencioso, para que la lista que sigue visible no parpadee ni se remonte.

export interface ListLoadState {
  isLoading: boolean
  hasLoaded: boolean
  failed: boolean
}

/** Cambio de estado al empezar una carga. Con datos cargados no cambia nada. */
export function beginLoad(state: ListLoadState): Partial<ListLoadState> {
  return state.hasLoaded ? {} : { isLoading: true }
}

/** Carga exitosa. */
export function loadSucceeded(): ListLoadState {
  return { isLoading: false, hasLoaded: true, failed: false }
}

/**
 * Carga fallida. No toca hasLoaded ni los datos: con datos previos el ConnectionGate mantiene
 * la lista visible y solo agrega la franja de aviso; sin datos reintenta o muestra el error.
 */
export function loadFailed(): Partial<ListLoadState> {
  return { isLoading: false, failed: true }
}
