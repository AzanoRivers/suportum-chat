// Dialogo de advertencia al borrar un chat directo. Logica pura: que texto se muestra segun el rol y como avanza el
// estado (idle, loading, error, done). El borrado real lo hace la lista (removeDirectChat); esto solo decide la interfaz.

export type DeletePhase = 'idle' | 'loading' | 'error' | 'done'

export interface DeleteState {
  phase: DeletePhase
  /** Codigo de error del servidor cuando phase es 'error' (para depurar; el texto mostrado es generico). */
  code: string | null
}

export type DeleteEvent =
  | { type: 'confirm' }
  | { type: 'failed'; code: string }
  | { type: 'succeeded' }

export const DELETE_IDLE: DeleteState = { phase: 'idle', code: null }

/**
 * Avance del dialogo. Confirmar solo vale en idle o error (un segundo clic mientras borra no envia otra peticion);
 * un fallo o exito solo cuentan si hay una peticion en curso. Devuelve el mismo objeto si el evento no aplica.
 */
export function deleteReduce(state: DeleteState, event: DeleteEvent): DeleteState {
  switch (event.type) {
    case 'confirm':
      return state.phase === 'idle' || state.phase === 'error' ? { phase: 'loading', code: null } : state
    case 'failed':
      return state.phase === 'loading' ? { phase: 'error', code: event.code } : state
    case 'succeeded':
      return state.phase === 'loading' ? { phase: 'done', code: null } : state
  }
}

/** Se puede cancelar o cerrar el dialogo (Escape, Cancelar)? No mientras borra ni una vez borrado. */
export function canDismissDelete(state: DeleteState): boolean {
  return state.phase === 'idle' || state.phase === 'error'
}

/** Los botones estan bloqueados (borrando o ya borrado). */
export function isDeleteBusy(state: DeleteState): boolean {
  return state.phase === 'loading' || state.phase === 'done'
}

/** Clave i18n del cuerpo segun el rol: el client pierde la posibilidad de escribir; el staff solo quita el chat de su buzon. */
export function deleteBodyKey(role: string | null | undefined): 'inbox.delete.bodyClient' | 'inbox.delete.bodyStaff' {
  return role === 'admin' || role === 'agent' ? 'inbox.delete.bodyStaff' : 'inbox.delete.bodyClient'
}

/** Rellena {name} en un texto. Sin nombre usa uno neutro para no dejar un hueco. */
export function fillName(template: string, name: string, fallback: string): string {
  const clean = name.trim()
  return template.split('{name}').join(clean === '' ? fallback : clean)
}
