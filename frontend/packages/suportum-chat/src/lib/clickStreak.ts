// Contador de clics seguidos sobre el fondo del home. Funcion pura: la racha vive en una ref del hook, sin estado de React.

/** Ventana maxima entre dos clics para que cuenten como seguidos (inclusive). Unico valor ajustable. */
export const STREAK_GAP_MS = 700

export interface StreakState {
  count: number
  at: number
}

/** Racha tras un clic en `now`: suma si llega dentro de `gapMs` del anterior (borde inclusive), si no reinicia a 1. */
export function nextStreak(prev: StreakState | null, now: number, gapMs: number = STREAK_GAP_MS): StreakState {
  if (prev && now - prev.at >= 0 && now - prev.at <= gapMs) return { count: prev.count + 1, at: now }
  return { count: 1, at: now }
}

/** Racha en la que se dispara el despegue y la cuenta vuelve a empezar. */
export const STREAK_LIFTOFF = 10

export interface ClickResult {
  /** Valor mostrado (+N). En el despegue es STREAK_LIFTOFF. */
  count: number
  /** true exactamente una vez por despegue (el clic que llega a STREAK_LIFTOFF). */
  liftoff: boolean
  /** Estado a guardar: null tras el despegue, asi el siguiente clic (aun dentro de la ventana) es +1. */
  state: StreakState | null
}

/** Registra un clic: como nextStreak, pero al llegar a `liftoffAt` marca el despegue y reinicia la racha (state null). */
export function registerClick(prev: StreakState | null, now: number, gapMs: number = STREAK_GAP_MS, liftoffAt: number = STREAK_LIFTOFF): ClickResult {
  const s = nextStreak(prev, now, gapMs)
  if (s.count >= liftoffAt) return { count: s.count, liftoff: true, state: null }
  return { count: s.count, liftoff: false, state: s }
}
