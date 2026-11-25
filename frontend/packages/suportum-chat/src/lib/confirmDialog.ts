// Dialogo de confirmacion reutilizable (molecules/ConfirmDialog). Logica pura: como avanza el estado (idle, loading, error,
// done), el tono visual y como convertir una accion que podria fallar en un resultado sin lanzar. Los textos los pone
// quien lo usa (i18n); aqui no hay ninguno.

export type ConfirmPhase = 'idle' | 'loading' | 'error' | 'done'

export interface ConfirmState {
  phase: ConfirmPhase
  /** Codigo de error del servidor cuando phase es 'error' (para depurar; el texto mostrado es generico). */
  code: string | null
}

export type ConfirmEvent =
  | { type: 'confirm' }
  | { type: 'failed'; code: string }
  | { type: 'succeeded' }

/** Resultado de la accion confirmada. Nunca se lanza: el exito o el fallo viajan como valor. */
export type ConfirmOutcome = { ok: true } | { ok: false; code: string }

/** danger: accion destructiva (boton rojo). warning: accion reversible (boton de advertencia). */
export type ConfirmTone = 'danger' | 'warning'

export const CONFIRM_IDLE: ConfirmState = { phase: 'idle', code: null }

/**
 * Avance del dialogo. Confirmar solo vale en idle o error (un segundo clic mientras corre no envia otra peticion);
 * un fallo o exito solo cuentan si hay una peticion en curso. Devuelve el mismo objeto si el evento no aplica.
 */
export function confirmReduce(state: ConfirmState, event: ConfirmEvent): ConfirmState {
  switch (event.type) {
    case 'confirm':
      return state.phase === 'idle' || state.phase === 'error' ? { phase: 'loading', code: null } : state
    case 'failed':
      return state.phase === 'loading' ? { phase: 'error', code: event.code } : state
    case 'succeeded':
      return state.phase === 'loading' ? { phase: 'done', code: null } : state
  }
}

/** Se puede cancelar o cerrar el dialogo (Escape, Cancelar)? No mientras corre ni una vez hecho. */
export function canDismissConfirm(state: ConfirmState): boolean {
  return state.phase === 'idle' || state.phase === 'error'
}

/** Los botones estan bloqueados (en curso o ya hecho). */
export function isConfirmBusy(state: ConfirmState): boolean {
  return state.phase === 'loading' || state.phase === 'done'
}

/** Clase del boton de confirmar segun el tono. Un tono desconocido cae en danger (la opcion mas cautelosa). */
export function confirmButtonClass(tone: ConfirmTone | null | undefined): string {
  return tone === 'warning' ? 'dialog__btn--warning' : 'dialog__btn--danger'
}

/** Rellena {name} en un texto. Sin nombre usa uno neutro para no dejar un hueco. */
export function fillName(template: string, name: string, fallback: string): string {
  const clean = name.trim()
  return template.split('{name}').join(clean === '' ? fallback : clean)
}

/**
 * Ejecuta una accion que podria fallar lanzando (una llamada de red) y devuelve el resultado como valor. Es el unico
 * punto donde se intercepta el fallo: del codigo del error solo se conserva un `code` de texto, si lo hay.
 */
export async function runConfirmAction(action: () => Promise<unknown>): Promise<ConfirmOutcome> {
  try {
    await action()
    return { ok: true }
  } catch (err: unknown) {
    const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined
    return { ok: false, code: typeof code === 'string' && code !== '' ? code : 'INTERNAL_ERROR' }
  }
}
