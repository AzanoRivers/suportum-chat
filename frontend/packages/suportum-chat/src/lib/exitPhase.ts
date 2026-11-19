// Fases de salida de un aviso transitorio: visible, leaving (animacion de salida) y hidden (desmontado).
// Puro y sin efectos: el componente solo traduce sus eventos y programa un unico temporizador.

export type ExitPhase = 'visible' | 'leaving' | 'hidden'
export type ExitEvent = 'show' | 'hide' | 'timeout'

/** Duracion de la salida glitch. Se publica al CSS como --glitch-out-ms, asi timer y animacion no se desfasan. */
export const GLITCH_OUT_MS = 420
/** Duracion de la salida suave (effect="none"). Se publica al CSS como --feedback-out-ms. */
export const SOFT_OUT_MS = 180
/** Colapso del alto del espacio tras la salida (solo sin reserva). Se publica como --feedback-collapse-ms. */
export const COLLAPSE_MS = 200
/** Margen para que el desmontaje ocurra despues del ultimo frame de la animacion. */
const UNMOUNT_SLACK_MS = 30

export function nextExitPhase(phase: ExitPhase, event: ExitEvent): ExitPhase {
  if (event === 'show') return 'visible'
  if (event === 'hide') return phase === 'visible' ? 'leaving' : phase
  return phase === 'leaving' ? 'hidden' : phase
}

export function outDuration(effect: 'glitch' | 'none'): number {
  return effect === 'glitch' ? GLITCH_OUT_MS : SOFT_OUT_MS
}

/** Tiempo total hasta desmontar: salida, y colapso del alto si el espacio no esta reservado. */
export function exitTotalMs(effect: 'glitch' | 'none', reserve: boolean): number {
  return outDuration(effect) + (reserve ? 0 : COLLAPSE_MS) + UNMOUNT_SLACK_MS
}
