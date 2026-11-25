// Transicion de las listas en grilla (Tickets y Usuarios) al cambiar filtros, orden, tamano o pagina.
// Puro y sin efectos: el hook useListTransition solo traduce estos calculos a fases y un unico temporizador.
//
// Dos fases sobre el bloque: 'out' (las tarjetas actuales se desvanecen rapido, sin interaccion) y 'in' (las nuevas
// entran escalonadas con tope total). Solo transform y opacity, sin medir el DOM.

export type TransitionPhase = 'idle' | 'out' | 'in'

/** Salida del bloque anterior. Se publica al CSS como --tx-out-ms. */
export const LIST_OUT_MS = 140
/** Entrada de cada tarjeta. Se publica al CSS como --tx-in-ms. */
export const LIST_IN_MS = 180
/** Tope del escalonado completo: con 60 tarjetas la ultima no espera mas que esto. */
export const LIST_STAGGER_CAP_MS = 140
/** Escalon maximo entre tarjetas (en listas cortas). */
export const LIST_STAGGER_STEP_MS = 35
/** Margen para limpiar la fase despues del ultimo frame de la animacion. */
const SLACK_MS = 30

/** Escalon entre tarjetas: el maximo, o menos si el total superaria el tope. */
export function staggerStepMs(count: number): number {
  if (!Number.isFinite(count) || count <= 1) return 0
  return Math.min(LIST_STAGGER_STEP_MS, LIST_STAGGER_CAP_MS / (count - 1))
}

/** Retraso de la tarjeta `index` (nunca supera el tope). */
export function staggerDelayMs(index: number, count: number): number {
  if (index <= 0) return 0
  return Math.min(LIST_STAGGER_CAP_MS, Math.max(0, Math.floor(index)) * staggerStepMs(count))
}

/** Tiempo hasta limpiar la fase 'in': la ultima tarjeta termina su entrada. */
export function inPhaseTotalMs(count: number): number {
  return LIST_IN_MS + staggerDelayMs(Math.max(0, count - 1), count) + SLACK_MS
}

/** Duracion de la fase 'out'. */
export function outPhaseTotalMs(): number {
  return LIST_OUT_MS + SLACK_MS
}

/** Nuevo valor del contador de cambios de vista: sube solo si el usuario cambio algo de verdad. */
export function bumpViewChange(token: number, changed: boolean): number {
  return changed ? token + 1 : token
}

/** Dos listas de ids contienen lo mismo en el mismo orden (para no animar una accion que no cambio nada). */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i])
}

interface DecideInput {
  /** Ultimo valor del contador que la lista proceso. */
  seen: number
  /** Valor actual del contador del store. */
  token: number
  /** false durante la entrada inicial de la lista. */
  enabled: boolean
  reducedMotion: boolean
}

/** Solo una accion del usuario (contador distinto) con movimiento permitido dispara la transicion.
 *  Los cambios en vivo, el refresco silencioso y volver de un detalle no tocan el contador. */
export function shouldAnimateChange({ seen, token, enabled, reducedMotion }: DecideInput): boolean {
  return token !== seen && enabled && !reducedMotion
}

/** Fase tras vencer el temporizador de la actual. */
export function phaseOnTimeout(phase: TransitionPhase): TransitionPhase {
  if (phase === 'out') return 'in'
  return 'idle'
}
