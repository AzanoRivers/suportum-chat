// Logica pura de la lista de Usuarios: filtrar por rol, estado y bloqueados, y contar filtros aplicados.
// Solo importa tipos del store, asi las pruebas de node la cargan sola.
import type { User } from '../store/userStore'
import { buildSearchText, filterBySearchIndex } from './searchText.ts'

export type RoleFilter = 'all' | User['role']
export type StatusFilter = 'all' | 'active' | 'inactive'

export interface UserFilters {
  role: RoleFilter
  status: StatusFilter
  /** Solo las personas con un bloqueo vigente. */
  onlyBanned: boolean
}

export const ROLE_FILTERS: readonly RoleFilter[] = ['all', 'client', 'agent', 'admin']
export const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'active', 'inactive']

export const DEFAULT_USER_FILTERS: Readonly<UserFilters> = { role: 'all', status: 'all', onlyBanned: false }

type FilterableUser = Pick<User, 'role' | 'is_active' | 'banned'>

/** Bloqueo vigente: el servidor ya aplica el vencimiento, solo cuenta `banned === true`. */
export function isBanned(user: Pick<User, 'banned'>): boolean {
  return user.banned === true
}

/** Aplica los tres filtros a la vez. No muta el arreglo recibido. */
export function filterUsers<T extends FilterableUser>(users: readonly T[], filters: UserFilters): T[] {
  return users.filter((u) => {
    if (filters.role !== 'all' && u.role !== filters.role) return false
    if (filters.status === 'active' && !u.is_active) return false
    if (filters.status === 'inactive' && u.is_active) return false
    if (filters.onlyBanned && !isBanned(u)) return false
    return true
  })
}

/** Cuantas personas tienen un bloqueo vigente (contador del filtro de bloqueados). */
export function countBanned(users: readonly Pick<User, 'banned'>[]): number {
  return users.reduce((n, u) => (isBanned(u) ? n + 1 : n), 0)
}

/** Cuantos filtros restringen la lista: rol distinto de todos, estado distinto de todos, solo bloqueados. */
export function appliedUserFilterCount(filters: UserFilters): number {
  return (filters.role !== 'all' ? 1 : 0) + (filters.status !== 'all' ? 1 : 0) + (filters.onlyBanned ? 1 : 0)
}

/** Estado visual de una tarjeta: el bloqueo manda sobre activo/inactivo. */
export type UserVisualState = 'banned' | 'inactive' | 'active'

export function userVisualState(user: Pick<User, 'is_active' | 'banned'>): UserVisualState {
  if (isBanned(user)) return 'banned'
  return user.is_active ? 'active' : 'inactive'
}

/** Texto buscable de una persona: usuario y correo. */
export function userSearchText(user: Pick<User, 'username' | 'email'>): string {
  return buildSearchText([user.username, user.email])
}

/** Indice paralelo a la lista: un texto buscable por persona. Se recalcula solo cuando cambia la lista. */
export function buildUserSearchIndex(users: readonly Pick<User, 'username' | 'email'>[]): string[] {
  return users.map(userSearchText)
}

/** Busqueda por todas las palabras (AND) sobre un indice ya calculado. Cadena vacia = sin filtro. */
export function searchUsers<T>(users: readonly T[], index: readonly string[], query: unknown): readonly T[] {
  return filterBySearchIndex(users, index, query)
}
