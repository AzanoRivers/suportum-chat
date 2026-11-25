// Navegacion "atras" interna del widget. No toca el historial del navegador (ni pushState ni popstate):
// el boton atras del header decide con estado propio.
//   inner: la app abierta tiene un nivel interno (detalle, formulario): lo cierra ese manejador.
//   launcher: no hay nivel interno, se vuelve al launcher.
//   none: no hay app abierta, el boton es solo el icono de inicio.

export type BackAction = 'inner' | 'launcher' | 'none'

export function resolveBackAction(hasActiveApp: boolean, hasInnerHandler: boolean): BackAction {
  if (!hasActiveApp) return 'none'
  return hasInnerHandler ? 'inner' : 'launcher'
}
