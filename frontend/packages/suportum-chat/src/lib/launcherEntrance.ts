// Tiempos puros de la entrada del home (AppLauncher): cascada de iconos con glitch.
// Sin DOM ni React para poder probarlo. El CSS (styles/organisms/launcher-entrance.css) usa
// estas cifras via variables, y AppLauncher las usa para limpiar el estado al terminar.

/** Espera antes del primer icono: deja que el deslizado del panel (290 ms) ya este avanzado. */
export const ENTRANCE_START_MS = 140
/** Duracion de la animacion de cada icono (debe coincidir con --launcher-icon-ms del CSS). */
export const ENTRANCE_ICON_MS = 380
/** Duracion corta para el avatar y el footer (debe coincidir con --launcher-lite-ms del CSS). */
export const ENTRANCE_LITE_MS = 260
/** Escalon maximo entre iconos consecutivos. */
export const ENTRANCE_MAX_STEP_MS = 50
/** Tope total: el ultimo icono queda asentado antes de este tiempo, sin importar cuantos haya. */
export const ENTRANCE_BUDGET_MS = 900
/** Margen sobre el total antes de limpiar el estado (quita will-change y la clase). */
export const ENTRANCE_CLEANUP_MARGIN_MS = 60
/** Escalon de la entrada suave (re-expandir ventana, sesion restaurada sin login). */
export const SOFT_STEP_MS = 32
export const SOFT_ICON_MS = 260
/** Vigencia de la senal "entrada con glitch": cubre red lenta entre el login y el montaje del home. */
export const ENTRANCE_ARM_TTL_MS = 10000

/** Escalon entre iconos: 50 ms con pocos iconos, se comprime para respetar el tope con muchos. */
export const entranceStepMs = (count: number): number => {
  if (count <= 1) return 0
  const room = ENTRANCE_BUDGET_MS - ENTRANCE_START_MS - ENTRANCE_ICON_MS
  return Math.max(0, Math.min(ENTRANCE_MAX_STEP_MS, Math.floor(room / (count - 1))))
}

/** Retraso del icono `index` dentro de una grilla de `count`. */
export const iconDelayMs = (index: number, count: number): number =>
  ENTRANCE_START_MS + Math.max(0, index) * entranceStepMs(count)

/** Direccion del salto lateral: alterna 1 y -1 para que la cascada no se vea mecanica. */
export const glitchDir = (index: number): 1 | -1 => (Math.abs(index) % 2 === 0 ? 1 : -1)

/** Momento (desde el inicio) en que el ultimo icono queda asentado. */
export const entranceTotalMs = (count: number): number =>
  count <= 0 ? 0 : iconDelayMs(count - 1, count) + ENTRANCE_ICON_MS

/** Total de la entrada suave. */
export const softTotalMs = (count: number): number =>
  count <= 0 ? 0 : (count - 1) * SOFT_STEP_MS + SOFT_ICON_MS

/** Cuanto esperar antes de limpiar el estado de entrada, segun el modo. */
export const entranceCleanupMs = (mode: 'glitch' | 'soft', count: number): number =>
  (mode === 'glitch' ? entranceTotalMs(count) : softTotalMs(count)) + ENTRANCE_CLEANUP_MARGIN_MS

/** true si la senal armada en `armedAt` sigue vigente en `now`. armedAt 0 significa desarmada. */
export const isEntranceArmFresh = (armedAt: number, now: number): boolean =>
  armedAt > 0 && now >= armedAt && now - armedAt <= ENTRANCE_ARM_TTL_MS
