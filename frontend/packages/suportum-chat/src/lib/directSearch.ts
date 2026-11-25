// Buscador de personas del modal "Iniciar chat directo". Logica pura (sin React, stores ni red): normaliza la consulta,
// limita los resultados, decide que se puede elegir y secuencia las peticiones para descartar respuestas viejas.
// El backend ya limita a 10 y valida q (1 a 40 caracteres): aqui se aplica lo mismo para no pedir ni pintar de mas.
import type { DirectSearchUser, SearchUsersResult } from './inboxApi.ts'

export const SEARCH_MIN_LENGTH = 1
export const SEARCH_MAX_LENGTH = 40
export const SEARCH_DEBOUNCE_MS = 250
export const SEARCH_MAX_RESULTS = 10

/** Consulta lista para enviar: espacios colapsados y recortados, maximo 40 caracteres. Vacia si no hay nada que buscar. */
export function normalizeDirectQuery(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const collapsed = raw.replace(/\s+/g, ' ').trim().slice(0, SEARCH_MAX_LENGTH).trim()
  return collapsed.length >= SEARCH_MIN_LENGTH ? collapsed : ''
}

/** Una persona bloqueada se muestra pero no se puede elegir (el servidor tambien lo rechaza con TARGET_BANNED). */
export function isUserSelectable(user: Pick<DirectSearchUser, 'banned'>): boolean {
  return user.banned !== true
}

function isValidUser(u: unknown): u is DirectSearchUser {
  if (typeof u !== 'object' || u === null) return false
  const r = u as Record<string, unknown>
  return typeof r.id === 'string' && r.id !== '' && typeof r.username === 'string'
}

/** Resultados validos, sin repetidos y como mucho 10, en el orden recibido. */
export function prepareResults(users: unknown): DirectSearchUser[] {
  if (!Array.isArray(users)) return []
  const seen = new Set<string>()
  const out: DirectSearchUser[] = []
  for (const u of users) {
    if (out.length >= SEARCH_MAX_RESULTS) break
    if (!isValidUser(u) || seen.has(u.id)) continue
    seen.add(u.id)
    out.push(u)
  }
  return out
}

export type NavKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End'

/**
 * Siguiente opcion activa con el teclado, saltando las no seleccionables. Las flechas dan la vuelta. Devuelve -1 si no hay
 * ninguna elegible. `current` -1 (nada activo): ArrowDown va a la primera y ArrowUp a la ultima.
 */
export function nextActiveIndex(users: readonly Pick<DirectSearchUser, 'banned'>[], current: number, key: NavKey): number {
  const enabled: number[] = []
  users.forEach((u, i) => { if (isUserSelectable(u)) enabled.push(i) })
  if (enabled.length === 0) return -1
  if (key === 'Home') return enabled[0]
  if (key === 'End') return enabled[enabled.length - 1]
  const pos = enabled.indexOf(current)
  if (pos === -1) return key === 'ArrowDown' ? enabled[0] : enabled[enabled.length - 1]
  const step = key === 'ArrowDown' ? 1 : enabled.length - 1
  return enabled[(pos + step) % enabled.length]
}

/** Primera opcion elegible (la que queda activa al llegar resultados), o -1. */
export function firstSelectableIndex(users: readonly Pick<DirectSearchUser, 'banned'>[]): number {
  return users.findIndex(isUserSelectable)
}

export type SearchPhase = 'idle' | 'results' | 'empty' | 'error'

export interface SearchView {
  phase: SearchPhase
  /** Hay una consulta nueva esperando (pausa o peticion en vuelo): se muestra un spinner sutil. */
  pending: boolean
  /** Resultados vigentes (los de la ultima respuesta aplicada). */
  users: DirectSearchUser[]
  /** Consulta normalizada a la que corresponde el estado. */
  query: string
}

export const IDLE_VIEW: SearchView = { phase: 'idle', pending: false, users: [], query: '' }

export interface SearchTimers {
  set: (fn: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

const REAL_TIMERS: SearchTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export interface DirectSearchOptions {
  fetch: (query: string) => Promise<SearchUsersResult>
  onView: (view: SearchView) => void
  debounceMs?: number
  timers?: SearchTimers
}

export interface DirectSearch {
  /** Nueva entrada del campo (sin normalizar). */
  input: (raw: string) => void
  /** Vuelve al estado inicial y descarta lo que esta en vuelo. */
  reset: () => void
  /** Deja de emitir (el modal se cerro): nada en vuelo vuelve a tocar la interfaz. */
  dispose: () => void
}

/**
 * Controlador del buscador: debounce, una consulta vigente y descarte de respuestas obsoletas. Cada entrada nueva invalida
 * la peticion anterior (aunque ya este en vuelo) con un contador, igual que requestSeq. Mientras llega la nueva respuesta
 * se conservan los resultados anteriores (con `pending`), para que la lista no parpadee. Un fallo de red es un estado,
 * no una excepcion. Escribir lo mismo (tras normalizar) no repite la peticion, salvo para reintentar tras un error.
 */
export function createDirectSearch(options: DirectSearchOptions): DirectSearch {
  const timers = options.timers ?? REAL_TIMERS
  const debounceMs = options.debounceMs ?? SEARCH_DEBOUNCE_MS
  let seq = 0
  let timer: unknown = null
  let target = ''
  let view: SearchView = IDLE_VIEW
  let disposed = false

  const emit = (next: SearchView): void => {
    view = next
    if (!disposed) options.onView(next)
  }
  const clearTimer = (): void => {
    if (timer !== null) {
      timers.clear(timer)
      timer = null
    }
  }

  const run = async (query: string, mine: number): Promise<void> => {
    let result: SearchUsersResult
    try {
      result = await options.fetch(query)
    } catch {
      result = { ok: false, code: 'NETWORK_ERROR' }
    }
    if (disposed || mine !== seq) return
    if (!result.ok) {
      emit({ phase: 'error', pending: false, users: [], query })
      return
    }
    const users = prepareResults(result.users)
    emit({ phase: users.length > 0 ? 'results' : 'empty', pending: false, users, query })
  }

  return {
    input: (raw) => {
      if (disposed) return
      const query = normalizeDirectQuery(raw)
      const retry = view.phase === 'error' && !view.pending
      if (query === target && !retry) return
      seq += 1
      clearTimer()
      target = query
      if (query === '') {
        emit(IDLE_VIEW)
        return
      }
      emit({ ...view, query, pending: true })
      const mine = seq
      timer = timers.set(() => {
        timer = null
        void run(query, mine)
      }, debounceMs)
    },
    reset: () => {
      seq += 1
      clearTimer()
      target = ''
      emit(IDLE_VIEW)
    },
    dispose: () => {
      disposed = true
      seq += 1
      clearTimer()
    },
  }
}
