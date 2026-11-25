// Dialogo de advertencia al borrar un chat directo. Logica pura: que texto se muestra segun el rol y como avanza el
// estado (idle, loading, error, done). El borrado real lo hace la lista (removeDirectChat); esto solo decide la interfaz.

import {
  CONFIRM_IDLE, canDismissConfirm, confirmReduce, fillName as fillNameShared, isConfirmBusy,
  type ConfirmEvent, type ConfirmPhase, type ConfirmState,
} from './confirmDialog.ts'

// La maquina de estados es la del dialogo de confirmacion generico (lib/confirmDialog.ts); aqui solo cambian los nombres.
export type DeletePhase = ConfirmPhase
export type DeleteState = ConfirmState
export type DeleteEvent = ConfirmEvent
export const DELETE_IDLE: DeleteState = CONFIRM_IDLE
export const deleteReduce = confirmReduce
/** Se puede cancelar o cerrar el dialogo (Escape, Cancelar)? No mientras borra ni una vez borrado. */
export const canDismissDelete = canDismissConfirm
/** Los botones estan bloqueados (borrando o ya borrado). */
export const isDeleteBusy = isConfirmBusy
/** Rellena {name} en un texto. Sin nombre usa uno neutro para no dejar un hueco. */
export const fillName = fillNameShared

/** Clave i18n del cuerpo segun el rol: el client pierde la posibilidad de escribir; el staff solo quita el chat de su buzon. */
export function deleteBodyKey(role: string | null | undefined): 'inbox.delete.bodyClient' | 'inbox.delete.bodyStaff' {
  return role === 'admin' || role === 'agent' ? 'inbox.delete.bodyStaff' : 'inbox.delete.bodyClient'
}
