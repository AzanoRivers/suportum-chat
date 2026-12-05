import { useCallback, useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useServerKeyStore } from '../store/serverKeyStore'
import { claimListOwner } from '../store/sessionReset'
import { createServerKey, fetchServerKeys, revokeServerKey } from '../lib/serverKeysApi'

/**
 * Claves de servidor del proyecto (solo admin): lista, crear y revocar. Ningun metodo lanza: los resultados viajan como
 * valor (ver lib/serverKeysApi.ts). La clave en claro solo sale por el valor de `create` y jamas pasa por el store, el
 * almacenamiento ni la URL. `enabled` en false (rol sin permiso) no pide nada.
 */
export function useServerKeys(apiUrl: string, enabled = true) {
  const keys = useServerKeyStore((s) => s.keys)
  const isLoading = useServerKeyStore((s) => s.isLoading)
  const hasLoaded = useServerKeyStore((s) => s.hasLoaded)
  const failed = useServerKeyStore((s) => s.failed)
  const userId = useAuthStore((s) => s.userId)

  useEffect(() => {
    if (!enabled) return
    claimListOwner(apiUrl)
    void fetchServerKeys()
  }, [apiUrl, userId, enabled])

  const reload = useCallback(() => fetchServerKeys(), [])
  const create = useCallback((label: string, allowedIps: readonly string[]) => createServerKey(label, allowedIps), [])
  const revoke = useCallback((id: string) => revokeServerKey(id), [])

  return { keys, isLoading, hasLoaded, failed, reload, create, revoke }
}
