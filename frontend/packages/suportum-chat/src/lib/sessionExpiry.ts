// Maquina de estados del aviso "Tu sesion expiro". Pura y sin efectos: el componente traduce sus eventos y programa
// el unico temporizador (la salida) solo mientras el panel es visible.
//
//   idle --expire--> overlay --ok--> leaving --leave_done--> idle
//
//   overlay: el aviso animado cubre el panel y queda abierto hasta que el usuario pulsa Ok. Sin temporizador.
//   leaving: el aviso se retira (salida glitch) y en ese instante se cierra la sesion, dejando ver el login.
//
// Un widget minimizado o cerrado no monta el aviso: espera en `overlay` y se muestra al abrirlo.

import { GLITCH_OUT_MS } from './exitPhase.ts'

export type NoticePhase = 'idle' | 'overlay' | 'leaving'
export type NoticeEvent = 'expire' | 'ok' | 'leave_done'

/** Entrada del aviso. Se publica al CSS como --session-notice-in-ms. */
export const NOTICE_IN_MS = 650
/** Salida del aviso. Es la misma glitch del proyecto y se publica como --session-notice-out-ms. */
export const NOTICE_OUT_MS = GLITCH_OUT_MS
/** Margen para desmontar despues del ultimo frame de la salida. */
const NOTICE_SLACK_MS = 30

export function nextNoticePhase(phase: NoticePhase, event: NoticeEvent): NoticePhase {
  switch (event) {
    case 'expire':
      // Un segundo aviso mientras ya hay uno en curso no lo duplica ni lo reinicia.
      return phase === 'idle' ? 'overlay' : phase
    case 'ok':
      return phase === 'overlay' ? 'leaving' : phase
    case 'leave_done':
      return phase === 'leaving' ? 'idle' : phase
  }
}

/** Duracion de la fase que lleva temporizador, o null si la fase espera a otro evento (overlay espera el Ok). */
export function phaseDurationMs(phase: NoticePhase): number | null {
  return phase === 'leaving' ? NOTICE_OUT_MS + NOTICE_SLACK_MS : null
}

/** Evento que dispara el temporizador de cada fase. */
export function phaseTimeoutEvent(phase: NoticePhase): NoticeEvent | null {
  return phase === 'leaving' ? 'leave_done' : null
}

/**
 * True si ahora hay que cerrar la sesion (clearSession). Con el panel visible se cierra al pulsar Ok (inicio de la
 * salida). Con el widget oculto (minimizado o cerrado) se cierra de inmediato: los datos no esperan a que se abra.
 */
export function shouldClearSession(phase: NoticePhase, visible: boolean, hasToken: boolean): boolean {
  if (!hasToken) return false
  if (phase === 'leaving') return true
  return phase === 'overlay' && !visible
}

/** True mientras el aviso esta abierto esperando el Ok: el contenido de debajo debe quedar inerte. */
export function isNoticeBlocking(phase: NoticePhase): boolean {
  return phase === 'overlay'
}
