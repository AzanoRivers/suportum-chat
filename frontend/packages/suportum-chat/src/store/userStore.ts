import { create } from 'zustand'
import { apiClient } from '../lib/api'
import { beginLoad, loadFailed, loadSucceeded } from '../lib/listLoad'
import { replaceById, upsertById } from '../lib/listOps'
import { createFetchGate } from '../lib/requestSeq'

export interface User {
  id: string
  email: string
  username: string
  role: 'client' | 'agent' | 'admin'
  is_active: boolean
  created_at: string
  updated_at: string
  /** Bloqueado para enviar mensajes (/ban). El servidor ya aplica el vencimiento. */
  banned?: boolean
  /** Vencimiento del bloqueo (ISO), o null si es permanente. */
  banned_until?: string | null
  banned_at?: string | null
  /** Nombre de usuario del admin que lo bloqueo. */
  banned_by_username?: string | null
  /** Motivo del bloqueo vigente. */
  banned_reason?: string | null
  /** Veces que se la ha bloqueado, aunque hoy no lo este: si es mayor a 0 hay historial que ver. */
  ban_count?: number | null
}

interface UserState {
  users: User[]
  selectedUser: User | null
  isLoading: boolean
  hasLoaded: boolean
  failed: boolean
  fetchUsers: () => Promise<boolean>
  addUser: (user: User) => void
  updateUser: (user: User) => void
  selectUser: (user: User | null) => void
  /** Descarta todo (cambio de sesion). */
  reset: () => void
}

const gate = createFetchGate()

export const useUserStore = create<UserState>((set) => ({
  users: [],
  selectedUser: null,
  isLoading: false,
  hasLoaded: false,
  failed: false,

  // Una sola peticion en vuelo; la respuesta de una sesion anterior (reset) se descarta.
  fetchUsers: () =>
    gate.run(async (isCurrent) => {
      // Con datos ya cargados el refresco es silencioso (la lista no parpadea).
      set((s) => beginLoad(s))
      try {
        const data = await apiClient.get<{ users: User[] }>('/api/v1/users')
        if (!isCurrent()) return false
        set({ users: data.users, ...loadSucceeded() })
        return true
      } catch {
        if (!isCurrent()) return false
        set(loadFailed())
        return false
      }
    }),

  addUser: (user) =>
    set((s) => ({ users: upsertById(s.users, user) })),

  updateUser: (user) =>
    set((s) => ({
      users: replaceById(s.users, user),
      selectedUser: s.selectedUser?.id === user.id ? user : s.selectedUser,
    })),

  selectUser: (user) => set({ selectedUser: user }),

  reset: () => {
    gate.invalidate()
    set({ users: [], selectedUser: null, isLoading: false, hasLoaded: false, failed: false })
  },
}))
