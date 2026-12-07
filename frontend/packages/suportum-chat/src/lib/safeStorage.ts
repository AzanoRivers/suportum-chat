// Unico punto de acceso al almacenamiento del navegador (localStorage). Reglas:
// - Solo claves propias con el prefijo `suportum:` (nunca se lee ni se pisa una clave de la pagina host).
// - Nada lanza: modo privado, cuota llena, Safari ITP o storage bloqueado devuelven un resultado controlado.
// - Se puede apagar toda la persistencia (`persist={false}` en SuportumChat): sin lecturas ni escrituras.
// - Nunca se guardan tokens ni datos sensibles: el access token vive en memoria y el refresh en cookie httpOnly.

export const STORAGE_PREFIX = 'suportum:'

/** Claves que el widget usa. Todas con prefijo propio. */
export const STORAGE_KEYS = {
  theme: 'suportum:theme',
  locale: 'suportum:locale',
  pageSize: 'suportum:pageSize',
  sound: 'suportum:sound',
  position: 'suportum:position',
  buttonStyle: 'suportum:button-style',
} as const

/** Claves de versiones anteriores (sin los dos puntos). Se migran una vez y se borran. */
export const LEGACY_KEYS = {
  theme: 'suportum-theme',
  locale: 'suportum-locale',
} as const

export interface StorageBackend {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export type StorageFailure = 'disabled' | 'unavailable' | 'invalid_key' | 'error'
export type StorageResult<T> = { ok: true; value: T } | { ok: false; reason: StorageFailure }

let persistEnabled = true
let backendOverride: StorageBackend | null = null

/**
 * Activa o apaga la persistencia GLOBAL del modulo (la usan los stores compartidos, como el tamano de pagina). Con `false` el widget no
 * lee ni escribe nada en el storage de la pagina. `SuportumChat` la fija desde un efecto (no en el render: asi es puro y seguro con
 * SSR). Con varios widgets montados gana el ultimo en montarse; el tema y el idioma (que son por instancia) usan el parametro `persist`
 * de las funciones de abajo, que sale del contexto de cada widget y manda sobre esta bandera.
 */
export function setPersistence(enabled: boolean): void {
  persistEnabled = enabled
}

export function isPersistenceEnabled(): boolean {
  return persistEnabled
}

/** Solo para pruebas: inyecta un storage falso (null vuelve al localStorage real). */
export function setStorageBackend(backend: StorageBackend | null): void {
  backendOverride = backend
}

function resolveBackend(): StorageBackend | null {
  if (backendOverride) return backendOverride
  try {
    // Con el storage bloqueado, el acceso a `localStorage` en si puede lanzar SecurityError.
    const store = (globalThis as { localStorage?: StorageBackend }).localStorage
    return store ?? null
  } catch {
    return null
  }
}

function guard(key: string, persist?: boolean): StorageResult<StorageBackend> {
  if (!(persist ?? persistEnabled)) return { ok: false, reason: 'disabled' }
  if (!key.startsWith(STORAGE_PREFIX) || key.length === STORAGE_PREFIX.length) return { ok: false, reason: 'invalid_key' }
  const backend = resolveBackend()
  if (!backend) return { ok: false, reason: 'unavailable' }
  return { ok: true, value: backend }
}

export function readStorage(key: string, persist?: boolean): StorageResult<string | null> {
  const g = guard(key, persist)
  if (!g.ok) return g
  try {
    return { ok: true, value: g.value.getItem(key) }
  } catch {
    return { ok: false, reason: 'error' }
  }
}

export function writeStorage(key: string, value: string, persist?: boolean): StorageResult<true> {
  const g = guard(key, persist)
  if (!g.ok) return g
  try {
    g.value.setItem(key, value)
    return { ok: true, value: true }
  } catch {
    return { ok: false, reason: 'error' }
  }
}

export function removeStorage(key: string, persist?: boolean): StorageResult<true> {
  const g = guard(key, persist)
  if (!g.ok) return g
  try {
    g.value.removeItem(key)
    return { ok: true, value: true }
  } catch {
    return { ok: false, reason: 'error' }
  }
}

/**
 * Lee `key`; si no existe, intenta la clave antigua `legacyKey` una sola vez: la copia a `key` y la borra.
 * La clave antigua es de este widget (sin los dos puntos), por eso es la unica excepcion al prefijo.
 */
export function readStorageMigrating(key: string, legacyKey: string, persist?: boolean): StorageResult<string | null> {
  const current = readStorage(key, persist)
  if (!current.ok || current.value !== null) return current
  const backendResult = guard(key, persist)
  if (!backendResult.ok) return backendResult
  try {
    const legacy = backendResult.value.getItem(legacyKey)
    if (legacy === null) return current
    backendResult.value.setItem(key, legacy)
    backendResult.value.removeItem(legacyKey)
    return { ok: true, value: legacy }
  } catch {
    return { ok: false, reason: 'error' }
  }
}
