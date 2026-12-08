// Tema PERSONAL de la cuenta (f46). Logica pura, sin React ni red ni textos: leer la preferencia de `GET /auth/me`, guardar un cambio de
// forma optimista (se aplica al instante, se envia, y vuelve atras con un codigo de error si el servidor falla) y proteger la
// hidratacion de la cuenta mientras hay un guardado en curso. Nunca lanza.
import { parseTheme, type ThemeId } from './themes.ts'

/**
 * Origen de una eleccion en el selector: `preview` (flechas, Inicio, Fin) se ve al instante pero se guarda en la cuenta con espera;
 * `commit` (clic, toque, Enter, espacio) se guarda sin esperar.
 */
export type ThemeChangeMode = 'preview' | 'commit'

/** Espera sin nuevas flechas antes de guardar la ultima eleccion en la cuenta (el limite del servidor es de 30 guardados por minuto). */
export const PREFERENCE_SAVE_DEBOUNCE_MS = 400

export type PersonalThemeResult = { ok: true } | { ok: false; code: string; reverted: boolean }

/**
 * Preferencia de tema de la respuesta de `GET /auth/me`. Devuelve null si la respuesta no trae `preferences` (backend viejo: no se sabe
 * nada y no se toca la cache local). Con `preferences` presente, un tema valido es ese id y cualquier otra cosa es "sin preferencia".
 */
export function parseAccountTheme(data: unknown): { theme: ThemeId | null } | null {
  const root = data !== null && typeof data === 'object' ? (data as Record<string, unknown>) : null
  const prefs = root?.preferences
  if (prefs === null || prefs === undefined || typeof prefs !== 'object' || Array.isArray(prefs)) return null
  return { theme: parseTheme((prefs as Record<string, unknown>).theme) }
}

// Ultimo valor que se sabe guardado en la cuenta: `undefined` si aun no se leyo. Sirve para volver atras con exactitud cuando
// varios cambios seguidos se cruzan (A guardado, B falla, C falla: se vuelve a A, nunca a B, que nunca se guardo).
let confirmed: ThemeId | null | undefined
let latest = 0
let pending = 0
// Version de la eleccion local: sube con cada guardado local (y al reiniciar). Una lectura de `/auth/me` que empezo con otra version
// es mas vieja que lo que el usuario hizo despues y no debe pisarlo.
let version = 0
// Generacion de la sesion: sube al cerrar sesion o cambiar de usuario. Un guardado que termina en otra generacion es de un usuario
// anterior y no toca el estado del actual.
let epoch = 0

/** La cuenta dijo que su tema es este (lectura de `/auth/me` o guardado correcto). */
export function noteAccountTheme(theme: ThemeId | null): void {
  confirmed = theme
}

/** Hay un cambio de tema en vuelo: no se debe pisar la eleccion con una lectura mas vieja de la cuenta. */
export function isPersonalThemeWriting(): boolean {
  return pending > 0
}

/** Version actual de la eleccion local: quien lee la cuenta la anota antes de pedir y la compara al recibir. */
export function personalThemeVersion(): number {
  return version
}

/**
 * Una lectura de la cuenta que empezo con la version `startedAt` puede aplicarse solo si no hay un guardado en curso y no hubo ningun
 * guardado local (ni reinicio) desde que empezo. Si no, es una lectura vieja: se descarta la parte de preferencias.
 */
export function canApplyAccountTheme(startedAt: number): boolean {
  return pending === 0 && version === startedAt
}

/**
 * Cambio optimista del tema personal: `apply(next)` lo aplica ya, `send(next)` lo guarda en la cuenta y, si falla, `apply` devuelve el
 * ultimo valor guardado (`revert` solo si este es el cambio mas reciente: uno viejo que llega tarde no pisa una eleccion posterior).
 * `send` no debe lanzar (devuelve un resultado); si lo hiciera se trata como fallo. `previous` es el valor visible antes del cambio.
 */
export async function savePersonalTheme(
  next: ThemeId | null,
  previous: ThemeId | null,
  apply: (value: ThemeId | null) => void,
  send: (value: ThemeId | null) => Promise<{ ok: true } | { ok: false; code: string }>,
): Promise<PersonalThemeResult> {
  latest += 1
  version += 1
  const mine = latest
  const generation = epoch
  pending += 1
  apply(next)
  let result: { ok: true } | { ok: false; code: string }
  try {
    result = await send(next)
  } catch {
    result = { ok: false, code: 'INTERNAL_ERROR' }
  }
  // La sesion cambio mientras se guardaba (logout u otro usuario): el estado ya es de otro, no se toca ni se revierte nada.
  if (generation !== epoch) return result.ok ? { ok: true } : { ok: false, code: result.code, reverted: false }
  pending -= 1
  if (result.ok) {
    confirmed = next
    return { ok: true }
  }
  const isLatest = mine === latest
  if (isLatest) apply(confirmed !== undefined ? confirmed : previous)
  return { ok: false, code: result.code, reverted: isLatest }
}

/**
 * Olvida el estado de modulo al cerrar sesion o cambiar de usuario: el ultimo valor guardado, los guardados en curso y la version no
 * pueden pasar de una cuenta a otra. Sube la generacion y la version (nunca las baja) para que ni un guardado ni una lectura de
 * `/auth/me` que venian de antes puedan pisar a la sesion nueva.
 */
export function resetPersonalThemeSync(): void {
  confirmed = undefined
  latest = 0
  pending = 0
  epoch += 1
  version += 1
}
