import { useCallback, useEffect, useState } from 'react'
import { apiClient, ApiError, fetchMaintenanceStatus } from '../lib/api'
import { buildMaintenanceBody, parseMaintenanceStatus, type MaintenanceStatus } from '../lib/maintenance'
import { applyMaintenanceStatus } from '../store/maintenanceStore'

const MAINTENANCE_PATH = '/api/v1/projects/maintenance'

export type SaveResult = { ok: true } | { ok: false; code: string }

/**
 * Estado del mantenimiento para la pantalla "Danger zone" (solo admin). Se carga de `GET /projects/maintenance-status` (publico,
 * pide la clave del proyecto) y se guarda con `PUT /projects/maintenance`. Nunca lanza: un fallo de carga deja `loadFailed` y
 * `reload` reintenta; un fallo de guardado devuelve el codigo del servidor. Al guardar bien actualiza tambien el store global
 * (la franja "Mantenimiento activo" del admin).
 */
export function useMaintenanceAdmin(apiUrl: string, apiKey: string) {
  const [status, setStatus] = useState<MaintenanceStatus | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setIsLoading(true)
    setLoadFailed(false)
    void fetchMaintenanceStatus(apiUrl, apiKey).then((result) => {
      if (cancelled) return
      if (result === null) setLoadFailed(true)
      else {
        setStatus(result)
        applyMaintenanceStatus(result)
      }
      setIsLoading(false)
    })
    return () => { cancelled = true }
  }, [apiUrl, apiKey, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  const save = useCallback(async (enabled: boolean, message: string): Promise<SaveResult> => {
    setIsSaving(true)
    try {
      const res = await apiClient.put<unknown>(MAINTENANCE_PATH, buildMaintenanceBody(enabled, message))
      // El servidor responde el estado; si viniera sin cuerpo util se usa lo enviado.
      const next = parseMaintenanceStatus(res) ?? {
        maintenance: enabled,
        message: enabled ? buildMaintenanceBody(enabled, message).message ?? null : null,
      }
      setStatus(next)
      applyMaintenanceStatus(next)
      return { ok: true }
    } catch (err) {
      return { ok: false, code: err instanceof ApiError ? err.code : 'INTERNAL_ERROR' }
    } finally {
      setIsSaving(false)
    }
  }, [])

  return { status, isLoading, loadFailed, isSaving, reload, save }
}
