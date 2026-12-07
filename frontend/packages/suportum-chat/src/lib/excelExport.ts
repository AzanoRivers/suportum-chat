// Exportar a Excel (f41, contrato en backend/features/35-feature-excel-export.md). Funciones puras, sin React ni stores: la
// URL de cada recurso con los filtros actuales mas el idioma, el nombre del archivo, el mapeo de errores a claves i18n y el
// flujo de una exportacion con sus dependencias inyectadas (para probarlo sin red ni DOM). El archivo lo genera el servidor.
// Nunca se lanza: el fallo viaja como resultado.

export type ExportResource = 'orders' | 'wallet' | 'accounts'
export type ExportLang = 'es' | 'en'

/** Ruta de cada exportacion (todas GET autenticadas, solo staff; las cuentas solo admin). */
export const EXPORT_PATHS: Record<ExportResource, string> = {
  orders: '/api/v1/orders/export',
  wallet: '/api/v1/wallet/entries/export',
  accounts: '/api/v1/wallet/accounts/export',
}

/** Recurso dentro del nombre del archivo: `suportum-<recurso>-YYYY-MM-DD.xlsx`. */
export const EXPORT_FILE_SLUGS: Record<ExportResource, string> = {
  orders: 'ordenes',
  wallet: 'wallet',
  accounts: 'cuentas',
}

/** Parametros de paginacion: la exportacion nunca los envia (el servidor exporta todas las filas que coinciden). */
const PAGING_PARAMS = ['page', 'limit', 'offset'] as const

/** Idioma que se pide al servidor: el activo del widget; cualquier otro valor cae a ingles (igual que el servidor). */
export function exportLang(locale: unknown): ExportLang {
  return locale === 'es' ? 'es' : 'en'
}

/**
 * Ruta con los filtros actuales y `lang`. Copia los parametros (nunca modifica los de la vista) y descarta `page`, `limit` y
 * `offset` por si alguien los dejo: una exportacion siempre es "todo lo que coincide".
 */
export function exportUrl(resource: ExportResource, params: URLSearchParams, locale: unknown): string {
  const query = new URLSearchParams(params)
  for (const name of PAGING_PARAMS) query.delete(name)
  query.set('lang', exportLang(locale))
  return `${EXPORT_PATHS[resource]}?${query.toString()}`
}

function two(value: number): string {
  return String(value).padStart(2, '0')
}

/** Fecha local `YYYY-MM-DD` (no UTC: el usuario ve el dia de su reloj). Una fecha invalida cae a `0000-00-00`. */
export function localDateStamp(date: Date): string {
  if (Number.isNaN(date.getTime())) return '0000-00-00'
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** `suportum-<ordenes|wallet|cuentas>-YYYY-MM-DD.xlsx` con la fecha local. */
export function exportFileName(resource: ExportResource, date: Date): string {
  return `suportum-${EXPORT_FILE_SLUGS[resource]}-${localDateStamp(date)}.xlsx`
}

export type ExportErrorKey = 'errors.EXPORT_TOO_LARGE' | 'errors.EXPORT_RATE_LIMITED' | 'errors.EXPORT_FAILED'

/**
 * Clave i18n del aviso segun el fallo. `error` es lo que lanzo el cliente de API (`status` y `code`, de forma estructural):
 * 422 `EXPORT_TOO_LARGE` pide afinar filtros, 429 pide esperar y todo lo demas (403, red, 5xx) es el error generico.
 */
export function exportErrorKey(error: unknown): ExportErrorKey {
  const info = error !== null && typeof error === 'object' ? (error as { status?: unknown; code?: unknown }) : {}
  if (info.code === 'EXPORT_TOO_LARGE') return 'errors.EXPORT_TOO_LARGE'
  if (info.status === 429) return 'errors.EXPORT_RATE_LIMITED'
  return 'errors.EXPORT_FAILED'
}

/** Tipo de aviso: lo que el usuario puede arreglar (filtros, esperar) es advertencia; lo demas, error. */
export function exportErrorTone(key: ExportErrorKey): 'warning' | 'error' {
  return key === 'errors.EXPORT_FAILED' ? 'error' : 'warning'
}

export interface ExportDeps {
  /** Pide la ruta autenticada y devuelve el archivo. Puede lanzar (es el cliente de API): aqui se intercepta. */
  fetchBlob: (url: string) => Promise<Blob>
  /** Entrega el archivo al usuario. Devuelve false si no pudo (sin lanzar). */
  save: (blob: Blob, fileName: string) => boolean
}

export interface ExportRequest {
  resource: ExportResource
  params: URLSearchParams
  locale: unknown
  now: Date
}

export type ExportOutcome =
  | { status: 'done' }
  /** El resultado llego cuando ya no valia (otra pantalla o sesion): no se descarga ni se avisa. */
  | { status: 'stale' }
  | { status: 'failed'; key: ExportErrorKey }

/**
 * Una exportacion de punta a punta: pide el archivo, descarta el resultado si `isCurrent()` ya es falso (cambio de pantalla o
 * cierre de sesion a mitad) y lo entrega. Es el unico punto donde se intercepta el fallo del cliente de API.
 */
export async function performExport(deps: ExportDeps, request: ExportRequest, isCurrent: () => boolean): Promise<ExportOutcome> {
  let blob: Blob
  try {
    blob = await deps.fetchBlob(exportUrl(request.resource, request.params, request.locale))
  } catch (error: unknown) {
    return isCurrent() ? { status: 'failed', key: exportErrorKey(error) } : { status: 'stale' }
  }
  if (!isCurrent()) return { status: 'stale' }
  const saved = deps.save(blob, exportFileName(request.resource, request.now))
  return saved ? { status: 'done' } : { status: 'failed', key: 'errors.EXPORT_FAILED' }
}
