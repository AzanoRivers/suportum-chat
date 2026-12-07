// Tema guardado en el storage propio del widget (`suportum:theme`). Lee tambien el id obsoleto (`dark-dragon`, hoy `crew-dragon`)
// y escribe siempre el id actual. Respeta `persist` (apagado: no lee ni escribe). Nunca lanza.
import { LEGACY_KEYS, STORAGE_KEYS, readStorageMigrating, removeStorage, writeStorage } from './safeStorage.ts'
import { normalizeTheme, parseTheme, resolveTheme, type ThemeId, type ThemeInput } from './themes.ts'

/**
 * Cache local de la eleccion PERSONAL de tema (`suportum:theme`): la que el usuario guardo en su cuenta, copiada aqui para pintar sin
 * esperar red (tambien en el login). Lee tambien el id obsoleto y la clave heredada. Null si no hay nada valido o la persistencia esta apagada.
 */
export function readCachedTheme(persist?: boolean): ThemeId | null {
  const stored = readStorageMigrating(STORAGE_KEYS.theme, LEGACY_KEYS.theme, persist)
  return stored.ok ? parseTheme(stored.value) : null
}

/** Tema inicial: 1) cache personal, 2) tema del proyecto, 3) prop `theme` (el id viejo vale), 4) el tema por defecto. */
export function resolveInitialTheme(prop: unknown, persist?: boolean, project?: unknown): ThemeId {
  return resolveTheme({ personal: readCachedTheme(persist), project, prop })
}

/** Cache personal: guarda el tema (un id obsoleto se guarda como el actual) o, con `null`, la borra. Devuelve el id actual o null. */
export function cacheTheme(next: ThemeInput | null, persist?: boolean): ThemeId | null {
  const id = parseTheme(next)
  if (id === null) {
    removeStorage(STORAGE_KEYS.theme, persist)
    return null
  }
  return storeTheme(id, persist)
}

/** Guarda el tema elegido y devuelve el id actual aplicado (un id obsoleto se guarda como su equivalente nuevo). */
export function storeTheme(next: ThemeInput, persist?: boolean): ThemeId {
  const id = normalizeTheme(next)
  writeStorage(STORAGE_KEYS.theme, id, persist)
  return id
}
