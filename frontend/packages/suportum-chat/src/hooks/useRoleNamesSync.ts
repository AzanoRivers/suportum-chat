import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { getSocket } from '../lib/socket'
import { fetchRoleNames } from '../lib/roleNamesApi'
import { attachRoleNamesListeners } from '../lib/roleNamesSync'

/**
 * Mantiene al dia los nombres de rol del proyecto (f34). Montada en FloatingWidget junto a useDirectSync: con la sesion
 * verificada los pide en silencio (mientras tanto, o si falla, la interfaz usa los nombres por defecto), los vuelve a pedir
 * al llegar `roles:updated` por el socket y al reconectar. Al cerrar sesion el reset de sessionReset los descarta.
 */
export function useRoleNamesSync(apiKey: string): void {
  const token = useAuthStore((s) => s.token)
  const isVerified = useAuthStore((s) => s.isVerified)
  const userId = useAuthStore((s) => s.userId)

  useEffect(() => {
    if (!token || !apiKey || !isVerified) return
    void fetchRoleNames()
    const socket = getSocket(token, apiKey)
    return attachRoleNamesListeners(socket, (force) => { void fetchRoleNames({ force }) })
  }, [token, apiKey, isVerified, userId])
}
