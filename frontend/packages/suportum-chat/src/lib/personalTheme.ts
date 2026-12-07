// Tema PERSONAL de la cuenta (f46). Logica pura, sin React ni red ni textos: leer la preferencia de `GET /auth/me`, guardar un cambio de
// forma optimista (se aplica al instante, se envia, y vuelve atras con un codigo de error si el servidor falla) y proteger la
// hidratacion de la cuenta mientras hay un guardado en curso. Nunca lanza.
import { parseTheme, type ThemeId } from './themes.ts'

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

/** La cuenta dijo que su tema es este (lectura de `/auth/me` o guardado correcto). */
export function noteAccountTheme(theme: ThemeId | null): void {
  confirmed = theme
}

/** Hay un cambio de tema en vuelo: no se debe pisar la eleccion con una lectura mas vieja de la cuenta. */
export function isPersonalThemeWriting(): boolean {
  return pending > 0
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
  const mine = latest
  pending += 1
  apply(next)
  let result: { ok: true } | { ok: false; code: string }
  try {
    result = await send(next)
  } catch {
    result = { ok: false, code: 'INTERNAL_ERROR' }
  }
  pending -= 1
  if (result.ok) {
    confirmed = next
    return { ok: true }
  }
  const isLatest = mine === latest
  if (isLatest) apply(confirmed !== undefined ? confirmed : previous)
  return { ok: false, code: result.code, reverted: isLatest }
}

/** Olvida el estado de modulo (solo para pruebas). */
export function resetPersonalThemeSync(): void {
  confirmed = undefined
  latest = 0
  pending = 0
}
