// Fases de un panel de detalle que se desliza sobre una lista (organisms/SlideStack).
//   closed:  desmontado, la lista ocupa todo.
//   opening: montado fuera de pantalla, esperando un frame para activarse y deslizar.
//   open:    detalle visible.
//   closing: deslizando hacia afuera, sigue montado hasta que termina la animacion.
export type SlidePhase = 'closed' | 'opening' | 'open' | 'closing'
export type SlideEvent = 'show' | 'hide' | 'frame' | 'timeout'

// Duracion del deslizado (igual a la transicion de slide-stack.css y del escritorio).
export const SLIDE_MS = 270
// Margen sobre la duracion antes de desmontar el detalle.
export const SLIDE_UNMOUNT_MS = SLIDE_MS + 30

export function nextSlidePhase(phase: SlidePhase, event: SlideEvent): SlidePhase {
  switch (event) {
    case 'show':
      // Reabrir mientras sale: sigue montado y vuelve a entrar sin pasar por opening.
      if (phase === 'closed') return 'opening'
      if (phase === 'closing') return 'open'
      return phase
    case 'hide':
      // Si nunca llego a activarse no hay nada que animar: se desmonta ya.
      if (phase === 'opening') return 'closed'
      if (phase === 'open') return 'closing'
      return phase
    case 'frame':
      return phase === 'opening' ? 'open' : phase
    case 'timeout':
      return phase === 'closing' ? 'closed' : phase
  }
}

export function isSlideMounted(phase: SlidePhase): boolean {
  return phase !== 'closed'
}
