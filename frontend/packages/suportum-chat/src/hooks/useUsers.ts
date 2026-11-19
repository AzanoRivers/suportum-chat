import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useUserStore, type User } from '../store/userStore'
import { apiClient } from '../lib/api'
import { claimListOwner } from '../store/sessionReset'

// apiUrl is accepted for API consistency with other hooks but the apiClient uses its own base URL
// sync (por defecto true): revalida la lista al montar. Quien solo ejecuta acciones pasa false.
export function useUsers(apiUrl: string, sync = true) {
  const { users, selectedUser, isLoading, fetchUsers, addUser, updateUser, selectUser } =
    useUserStore()
  const role = useAuthStore((s) => s.role)
  const userId = useAuthStore((s) => s.userId)

  useEffect(() => {
    // Solo admin y agent pueden listar usuarios
    if (!sync || role === 'client') return
    // Sin socket de usuarios: se refresca siempre al montar, pero en silencio si ya hay datos.
    claimListOwner(apiUrl)
    void fetchUsers()
  }, [apiUrl, userId, role, sync, fetchUsers])

  const createUser = async (data: {
    email: string
    username: string
    password: string
    role: User['role']
  }): Promise<void> => {
    const res = await apiClient.post<{ user: User }>('/api/v1/users', data)
    addUser(res.user)
  }

  const updateUserData = async (
    userId: string,
    data: Partial<{ username: string; password: string; role: User['role']; is_active: boolean }>,
  ): Promise<void> => {
    const res = await apiClient.patch<{ user: User }>(`/api/v1/users/${userId}`, data)
    updateUser(res.user)
  }

  // days null = permanente. El motivo es obligatorio. Falla con ApiError (CANNOT_BAN_ADMIN, REASON_REQUIRED, ...).
  const banUser = async (userId: string, days: number | null, reason: string): Promise<void> => {
    const res = await apiClient.post<{ user: User }>(
      `/api/v1/users/${userId}/ban`,
      days === null ? { reason } : { days, reason },
    )
    updateUser(res.user)
  }

  const unbanUser = async (userId: string): Promise<void> => {
    const res = await apiClient.delete<{ user: User }>(`/api/v1/users/${userId}/ban`)
    updateUser(res.user)
  }

  const deactivateUser = async (userId: string): Promise<void> => {
    await apiClient.delete<void>(`/api/v1/users/${userId}`)
    // Backend devuelve 204; marcar como inactivo localmente
    const target = users.find((u) => u.id === userId)
    if (target) {
      updateUser({ ...target, is_active: false })
    }
  }

  return {
    users,
    isLoading,
    selectedUser,
    createUser,
    updateUser: updateUserData,
    deactivateUser,
    banUser,
    unbanUser,
    selectUser,
    fetchUsers,
  }
}
