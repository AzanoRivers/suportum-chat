// Tema guardado en el storage propio del widget (`suportum:theme`). Lee tambien el id obsoleto (`dark-dragon`, hoy `crew-dragon`)
// y escribe siempre el id actual. Respeta `persist` (apagado: no lee ni escribe). Nunca lanza.
import { LEGACY_KEYS, STORAGE_KEYS, readStorageMigrating, writeStorage } from './safeStorage.ts'
import { DEFAULT_THEME, normalizeTheme, parseTheme, type ThemeId, type ThemeInput } from './themes.ts'

/** Tema inicial: la prop `theme` si es un tema (el id viejo vale), si no el storage, si no el tema por defecto. */
export function resolveInitialTheme(prop: unknown, persist?: boolean): ThemeId {
  const fromProp = parseTheme(prop)
  if (fromProp) return fromProp
  const stored = readStorageMigrating(STORAGE_KEYS.theme, LEGACY_KEYS.theme, persist)
  return (stored.ok ? parseTheme(stored.value) : null) ?? DEFAULT_THEME
}

/** Guarda el tema elegido y devuelve el id actual aplicado (un id obsoleto se guarda como su equivalente nuevo). */
export function storeTheme(next: ThemeInput, persist?: boolean): ThemeId {
  const id = normalizeTheme(next)
  writeStorage(STORAGE_KEYS.theme, id, persist)
  return id
}
