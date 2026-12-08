// Marca publica del proyecto (`GET /api/v1/setup/branding`): cache de modulo por `apiUrl` y clave publica del proyecto (dos widgets de
// proyectos distintos en una misma pagina no comparten marca), peticion unica compartida y avisos de cambio. Lo usan el login, la
// carga, el encabezado y el boton flotante. La peticion va solo al `apiUrl` del propio widget, sin cookies ni almacenamiento; la
// clave viaja como `?api_key=` (igual que `/projects/verify`). Sin clave (instalacion vieja) se comporta como antes: marca del
// proyecto activo que decida el servidor. Nunca lanza: si falla, el resultado es una marca vacia (el widget usa prop o defecto)
// pero ese fallo NO se guarda como si fuera la marca: ver `FAILURE_TTL_MS`.
import { parseButtonLabel } from './buttonLabel.ts'
import { parsePosition } from './buttonPosition.ts'
import { parseButtonStyle, type ButtonStyle } from './buttonStyles.ts'
import { parseHomeTitle, sameHomeTitle, type HomeTitle } from './homeTitle.ts'
import { resolveLogoUrl } from './logoUrl.ts'
import type { Position } from './projectResponse.ts'
import { parseTheme, type ThemeId } from './themes.ts'

export interface BrandingData {
  logoUrl: string | null
  projectName: string | null
  buttonLabel: string | null
  /** Esquina por defecto del boton de chat elegida por el admin, o null si no hay (o el backend es viejo). */
  position: Position | null
  /** Titulo del inicio por idioma elegido por el admin, o null si no hay (o el backend es viejo). */
  homeTitle: HomeTitle | null
  /** Tema global del proyecto elegido por el admin (f46), o null si no hay (o el backend es viejo). */
  theme: ThemeId | null
  /** Estilo por defecto del boton de chat elegido por el admin (f47), o null si no hay (o el backend es viejo). */
  buttonStyle: ButtonStyle | null
}

export const EMPTY_BRANDING: BrandingData = { logoUrl: null, projectName: null, buttonLabel: null, position: null, homeTitle: null, theme: null, buttonStyle: null }

type FetchFn = (input: string) => Promise<{ ok?: boolean; json(): Promise<unknown> }>

/** Tiempo que un fallo (red, 429, 5xx, respuesta rara) evita volver a pedir la marca. Pasado, el siguiente uso reintenta. */
export const FAILURE_TTL_MS = 15000

const _cache = new Map<string, BrandingData>()
const _pending = new Map<string, Promise<BrandingData>>()
// Fallos recientes: `scope` -> instante hasta el que no se reintenta. Nunca se confunden con una marca valida (no estan en `_cache`).
const _failedUntil = new Map<string, number>()
const _listeners = new Set<() => void>()

/** Identidad de una marca en la cache: el backend + la clave publica del proyecto (vacia en instalaciones viejas). */
function scopeOf(apiUrl: string, apiKey: string): string {
  return `${apiUrl}\n${apiKey}`
}

function notify(): void {
  for (const listener of [..._listeners]) listener()
}

/** Convierte la respuesta del endpoint en datos de marca. Tolera campos ausentes (un backend viejo no manda `button_label`, `position`, `home_title`, `theme` ni `button_style`). */
export function parseBranding(apiUrl: string, data: unknown): BrandingData {
  const raw = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
  return {
    logoUrl: resolveLogoUrl(apiUrl, raw.logo_url),
    projectName: typeof raw.project_name === 'string' && raw.project_name ? raw.project_name : null,
    buttonLabel: parseButtonLabel(raw.button_label),
    position: parsePosition(raw.position),
    homeTitle: parseHomeTitle(raw.home_title),
    theme: parseTheme(raw.theme),
    buttonStyle: parseButtonStyle(raw.button_style),
  }
}

export function getCachedBranding(apiUrl: string, apiKey = ''): BrandingData | undefined {
  return _cache.get(scopeOf(apiUrl, apiKey))
}

/** Direccion del endpoint: con clave viaja como `api_key` (misma convencion que las demas lecturas publicas del widget). */
export function brandingUrl(apiUrl: string, apiKey: string): string {
  return `${apiUrl}/api/v1/setup/branding${apiKey ? `?api_key=${encodeURIComponent(apiKey)}` : ''}`
}

/**
 * Pide la marca (o devuelve la cacheada). Las llamadas en paralelo comparten una sola peticion. Solo una respuesta valida (2xx con un
 * objeto JSON) se cachea. Un fallo devuelve una marca vacia (el boton no se bloquea) sin cachearla: durante `FAILURE_TTL_MS` las
 * llamadas siguientes reciben esa marca vacia sin pedir de nuevo (no se martilla un 429), y pasado ese tiempo la proxima llamada
 * reintenta. Cuando el reintento sale bien, los suscritos reciben la marca real.
 */
export function loadBranding(
  apiUrl: string,
  apiKey = '',
  fetchFn: FetchFn = (url) => fetch(url),
  now: () => number = Date.now,
): Promise<BrandingData> {
  const scope = scopeOf(apiUrl, apiKey)
  const cached = _cache.get(scope)
  if (cached) return Promise.resolve(cached)
  const inFlight = _pending.get(scope)
  if (inFlight) return inFlight
  const retryAt = _failedUntil.get(scope)
  if (retryAt !== undefined && now() < retryAt) return Promise.resolve({ ...EMPTY_BRANDING })

  const succeed = (result: BrandingData): BrandingData => {
    _failedUntil.delete(scope)
    _cache.set(scope, result)
    _pending.delete(scope)
    notify()
    return result
  }
  const fail = (): BrandingData => {
    _failedUntil.set(scope, now() + FAILURE_TTL_MS)
    _pending.delete(scope)
    return { ...EMPTY_BRANDING }
  }
  let request: ReturnType<FetchFn>
  try {
    request = fetchFn(brandingUrl(apiUrl, apiKey))
  } catch {
    request = Promise.reject(new Error('fetch'))
  }
  const promise = request
    .then(async (r) => {
      if (r.ok === false) return fail()
      const data = await r.json()
      if (data === null || typeof data !== 'object' || Array.isArray(data)) return fail()
      return succeed(parseBranding(apiUrl, data))
    })
    .catch(() => fail())

  _pending.set(scope, promise)
  return promise
}

/**
 * Actualiza la etiqueta cacheada (Ajustes la guardó bien) y avisa a quien la muestre para que el boton cambie sin recargar. Si la
 * marca de ese `apiUrl` y clave no esta cacheada no hace nada: la proxima lectura pide la etiqueta fresca al servidor.
 */
export function setCachedButtonLabel(apiUrl: string, apiKey: string, value: unknown): void {
  const scope = scopeOf(apiUrl, apiKey)
  const current = _cache.get(scope)
  if (!current) return
  const next = parseButtonLabel(value)
  if (next === current.buttonLabel) return
  _cache.set(scope, { ...current, buttonLabel: next })
  notify()
}

/**
 * Actualiza la posicion por defecto cacheada (Ajustes la guardó bien) y avisa para que el boton se mueva sin recargar. Si la marca de
 * ese `apiUrl` no esta cacheada no hace nada. Un valor invalido o vacio deja "sin posicion del proyecto".
 */
export function setCachedPosition(apiUrl: string, apiKey: string, value: unknown): void {
  const scope = scopeOf(apiUrl, apiKey)
  const current = _cache.get(scope)
  if (!current) return
  const next = parsePosition(value)
  if (next === current.position) return
  _cache.set(scope, { ...current, position: next })
  notify()
}

/**
 * Actualiza el estilo por defecto del boton cacheado (Ajustes lo guardo bien) y avisa para que el boton cambie sin recargar en quien no
 * tenga eleccion personal. Si la marca de ese `apiUrl` no esta cacheada no hace nada. Un valor invalido o vacio deja "sin estilo del
 * proyecto" (rige `beacon`).
 */
export function setCachedButtonStyle(apiUrl: string, apiKey: string, value: unknown): void {
  const scope = scopeOf(apiUrl, apiKey)
  const current = _cache.get(scope)
  if (!current) return
  const next = parseButtonStyle(value)
  if (next === current.buttonStyle) return
  _cache.set(scope, { ...current, buttonStyle: next })
  notify()
}

/**
 * Actualiza el titulo del inicio cacheado (Ajustes lo guardó bien) y avisa para que la cabecera cambie sin recargar. Si la marca de
 * ese `apiUrl` no esta cacheada no hace nada. Un valor invalido o vacio deja "sin titulo del proyecto" (texto por defecto).
 */
export function setCachedHomeTitle(apiUrl: string, apiKey: string, value: unknown): void {
  const scope = scopeOf(apiUrl, apiKey)
  const current = _cache.get(scope)
  if (!current) return
  const next = parseHomeTitle(value)
  if (sameHomeTitle(next, current.homeTitle)) return
  _cache.set(scope, { ...current, homeTitle: next })
  notify()
}

/**
 * Actualiza el tema global cacheado (Ajustes lo guardo bien, o lo leyo del proyecto) y avisa para que el widget cambie sin recargar
 * en quien no tenga preferencia personal. Si la marca de ese `apiUrl` no esta cacheada no hace nada. Un valor invalido o vacio deja
 * "sin tema del proyecto" (rige la prop o el defecto). El id obsoleto `dark-dragon` vale como `crew-dragon`.
 */
export function setCachedTheme(apiUrl: string, apiKey: string, value: unknown): void {
  const scope = scopeOf(apiUrl, apiKey)
  const current = _cache.get(scope)
  if (!current) return
  const next = parseTheme(value)
  if (next === current.theme) return
  _cache.set(scope, { ...current, theme: next })
  notify()
}

/**
 * Actualiza el logo cacheado (Ajustes lo subio o lo quito bien) y avisa para que la cabecera, la carga y el login lo muestren sin
 * recargar. Recibe la ruta tal como la guarda el backend (relativa) y la resuelve contra `apiUrl`. Un valor vacio o invalido deja
 * "sin logo" (el widget usa el logo por defecto). Si la marca de ese `apiUrl` no esta cacheada no hace nada.
 */
export function setCachedLogoUrl(apiUrl: string, apiKey: string, value: unknown): void {
  const scope = scopeOf(apiUrl, apiKey)
  const current = _cache.get(scope)
  if (!current) return
  const next = resolveLogoUrl(apiUrl, value)
  if (next === current.logoUrl) return
  _cache.set(scope, { ...current, logoUrl: next })
  notify()
}

/** Avisa de cada cambio de la cache. Devuelve la funcion que retira el aviso. */
export function subscribeBranding(listener: () => void): () => void {
  _listeners.add(listener)
  return () => { _listeners.delete(listener) }
}

/** Vacia la cache y los avisos (solo para pruebas). */
export function resetBrandingCache(): void {
  _cache.clear()
  _pending.clear()
  _failedUntil.clear()
  _listeners.clear()
}
