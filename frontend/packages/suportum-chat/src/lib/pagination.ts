// Paginacion en cliente de las listas de Tickets y Usuarios. Funciones puras, sin dependencias de React.
// Se aplica sobre la lista ya filtrada y ordenada: filtros, orden, conteos y cambios en vivo siguen correctos.

export const PAGE_SIZES = [20, 40, 60] as const
export type PageSize = (typeof PAGE_SIZES)[number]
export const DEFAULT_PAGE_SIZE: PageSize = 20

/** Elemento de la ventana de botones: numero de pagina o elipsis. */
export type PageWindowItem = number | 'ellipsis'

/** Cualquier valor fuera de PAGE_SIZES cae al tamano por defecto (20). */
export function normalizePageSize(size: unknown): PageSize {
  return (PAGE_SIZES as readonly unknown[]).includes(size) ? (size as PageSize) : DEFAULT_PAGE_SIZE
}

function safeTotal(total: number): number {
  return Number.isFinite(total) && total > 0 ? Math.floor(total) : 0
}

/** Cantidad de paginas (minimo 1, tambien con la lista vacia). */
export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(safeTotal(total) / normalizePageSize(size)))
}

/** Acota la pagina (1 basada) al rango valido. Un valor no numerico o fraccionario cae a un entero valido. */
export function clampPage(page: number, total: number, size: number): number {
  const count = pageCount(total, size)
  if (!Number.isFinite(page)) return 1
  return Math.min(count, Math.max(1, Math.floor(page)))
}

/** Elementos de la pagina. La pagina se acota, asi nunca devuelve una pagina fuera de rango. */
export function sliceAt<T>(items: readonly T[], page: number, size: number): T[] {
  const valid = normalizePageSize(size)
  const current = clampPage(page, items.length, valid)
  const start = (current - 1) * valid
  return items.slice(start, start + valid)
}

export interface PageRange {
  from: number
  to: number
  total: number
}

/** Rango "mostrando from-to de total" (1 basado). Lista vacia: 0-0 de 0. */
export function pageRange(page: number, total: number, size: number): PageRange {
  const count = safeTotal(total)
  if (count === 0) return { from: 0, to: 0, total: 0 }
  const valid = normalizePageSize(size)
  const current = clampPage(page, count, valid)
  const from = (current - 1) * valid + 1
  return { from, to: Math.min(count, current * valid), total: count }
}

/** Maximo de elementos de la ventana: cabe en el widget pequeno junto a anterior y siguiente. */
export const MAX_WINDOW_ITEMS = 5

/**
 * Botones numericos con elipsis, siempre incluyen la primera, la ultima y la actual, y nunca mas de 5:
 * 1 2 3 ... 20 | 1 ... 5 ... 20 | 1 ... 18 19 20. Hasta 5 paginas se muestran todas.
 */
export function pageWindow(page: number, count: number): PageWindowItem[] {
  const last = Math.max(1, Math.floor(Number.isFinite(count) ? count : 1))
  if (last <= MAX_WINDOW_ITEMS) return Array.from({ length: last }, (_, i) => i + 1)
  const current = Math.min(last, Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)))
  if (current <= 3) return [1, 2, 3, 'ellipsis', last]
  if (current >= last - 2) return [1, 'ellipsis', last - 2, last - 1, last]
  return [1, 'ellipsis', current, 'ellipsis', last]
}

// Preferencia de tamano por dispositivo (compartida por las dos listas). Lectura y escritura seguras:
// sin localStorage (SSR, tests, modo privado) o con un valor invalido se usa el defecto.
const STORAGE_KEY = 'suportum:pageSize'

export function readStoredPageSize(): PageSize {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_PAGE_SIZE
    return normalizePageSize(Number(localStorage.getItem(STORAGE_KEY)))
  } catch {
    return DEFAULT_PAGE_SIZE
  }
}

export function storePageSize(size: PageSize): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, String(size))
  } catch {
    // Sin almacenamiento: la preferencia vive solo en memoria.
  }
}

/** El paginador solo aparece cuando hay mas de una pagina (el selector de tamano vive en el menu de la barra). */
export function shouldShowPagination(total: number, size: number): boolean {
  return safeTotal(total) > normalizePageSize(size)
}
