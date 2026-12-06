// Cuando recargar los nombres de rol (f34): al llegar `roles:updated` (el admin los cambio o restablecio) y al reconectar el
// socket (lo ocurrido sin conexion no llega por evento). Logica pura sobre una interfaz minima de socket para poder probarla.
import { ROLE_NAMES_EVENT } from './roleNames.ts'

/** Lo unico que se necesita de un socket de socket.io. */
export interface SocketLike {
  on: (event: string, listener: () => void) => unknown
  off: (event: string, listener: () => void) => unknown
}

/**
 * Engancha `reload(force)` al socket: `roles:updated` recarga forzando (descarta una carga en vuelo posiblemente anterior al
 * cambio) y `connect` recarga sin forzar. Devuelve la funcion que retira los dos oyentes.
 */
export function attachRoleNamesListeners(socket: SocketLike, reload: (force: boolean) => void): () => void {
  const onUpdated = () => reload(true)
  const onConnect = () => reload(false)
  socket.on(ROLE_NAMES_EVENT, onUpdated)
  socket.on('connect', onConnect)
  return () => {
    socket.off(ROLE_NAMES_EVENT, onUpdated)
    socket.off('connect', onConnect)
  }
}
