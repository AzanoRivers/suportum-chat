// Decision pura de un clic sobre el fondo del home, sin DOM ni React: el hook solo reune los datos y ejecuta la accion.
// Orden fijo (el primero que falla gana): bloqueo del despegue, boton del raton, zona sensible, region (mitad inferior) y,
// solo si todo pasa, la racha. Un clic ignorado NO toca la racha: ni suma ni rompe.

import { registerClick, STREAK_GAP_MS, type StreakState } from './clickStreak.ts'
import { isInSparkRegion } from './sparkZone.ts'

export interface SparkClickInput {
  /** Hay un despegue vivo (isLiftoffLocked): el clic no hace nada. */
  locked: boolean
  /** Clic de raton con un boton distinto del principal. */
  secondaryButton: boolean
  /** Evalua la zona sensible (camino del evento): se llama solo si los filtros anteriores pasaron. */
  inZone: () => boolean
  /** Posicion vertical del clic dentro del contenedor y alto del contenedor (misma unidad). */
  y: number
  height: number
  /** Reloj monotono (performance.now) y racha vigente. */
  now: number
  streak: StreakState | null
  gapMs?: number
}

export type SparkIgnoreReason = 'locked' | 'button' | 'zone' | 'region'

export type SparkClickAction =
  | { kind: 'ignore'; reason: SparkIgnoreReason; streak: StreakState | null }
  | { kind: 'burst'; count: number; liftoff: boolean; streak: StreakState | null }

export function handleSparkClick(input: SparkClickInput): SparkClickAction {
  if (input.locked) return { kind: 'ignore', reason: 'locked', streak: input.streak }
  if (input.secondaryButton) return { kind: 'ignore', reason: 'button', streak: input.streak }
  if (!input.inZone()) return { kind: 'ignore', reason: 'zone', streak: input.streak }
  if (!isInSparkRegion(input.y, input.height)) return { kind: 'ignore', reason: 'region', streak: input.streak }
  // Un reloj que retrocede (now menor que el clic anterior) reinicia la racha: registerClick lo trata como fuera de ventana.
  const click = registerClick(input.streak, input.now, input.gapMs ?? STREAK_GAP_MS)
  return { kind: 'burst', count: click.count, liftoff: click.liftoff, streak: click.state }
}

/** Movimiento maximo (px) entre tocar y soltar para que un toque cuente como clic: mas es scroll o gesto. */
export const TAP_SLOP_PX = 10

/** true si el desplazamiento entre pointerdown y pointerup sigue siendo un toque (no un arrastre). */
export function isTap(dx: number, dy: number, slop: number = TAP_SLOP_PX): boolean {
  return Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) <= slop
}
