import { useCallback, useEffect, useState } from 'react'
import { apiClient, ApiError } from '../lib/api'
import { runRotate, type RotateResult } from '../lib/projectKey'
import { readEnforceDomain, runOptimisticToggle, type ToggleResult } from '../lib/domainGuard'
import { parseProjectResponse, type Project, type ProjectSettings } from '../lib/projectResponse'
import { useActiveKeyStore } from '../store/activeKeyStore'
import { useBrandingKey } from '../providers/BrandingKeyContext'
import { setCachedButtonLabel, setCachedButtonStyle, setCachedHomeTitle, setCachedLogoUrl, setCachedPosition, setCachedTheme } from '../lib/brandingStore'

export type { Project, ProjectSettings }

const PROJECT_PATH = '/api/v1/projects/me'

/**
 * Proyecto del admin (`/projects/me`). Nunca lanza. La respuesta del backend es el proyecto plano (ver lib/projectResponse):
 * si no se puede leer o la peticion falla, `loadFailed` queda activo y `reload` reintenta (nada falla en silencio).
 */
export function useProjectSettings(apiUrl: string) {
  // Misma clave que usa la marca publica de este widget: los `setCachedX` caen en la entrada correcta de la cache.
  const brandingKey = useBrandingKey()
  const [project, setProject] = useState<Project | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setIsLoading(true)
    setLoadFailed(false)
    apiClient
      .get<unknown>(PROJECT_PATH)
      .then((res) => {
        if (cancelled) return
        const parsed = parseProjectResponse(res)
        if (!parsed) {
          setLoadFailed(true)
          return
        }
        setProject(parsed)
        // Tema global del proyecto (f46): solo la cache de marca. No se toca la eleccion personal de nadie, ni la del propio admin.
        setCachedTheme(apiUrl, brandingKey, parsed.settings?.theme)
        // Estilo del boton (f47): igual que el tema, solo la cache de marca (la eleccion personal vive en el dispositivo).
        setCachedButtonStyle(apiUrl, brandingKey, parsed.settings?.button_style)
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true)
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  /** Guarda nombre y/o ajustes. Nunca lanza: devuelve el resultado con el codigo de error del servidor. */
  const updateSettings = async (data: {
    name?: string
    settings?: Partial<ProjectSettings>
  }): Promise<{ ok: true } | { ok: false; code: string }> => {
    setIsSaving(true)
    setError(null)
    try {
      const res = await apiClient.patch<unknown>(PROJECT_PATH, data)
      const parsed = parseProjectResponse(res)
      if (parsed) setProject(parsed)
      // Tema global: lo ven al instante quienes no tengan eleccion personal (el servidor manda sobre lo enviado). Nunca escribe `suportum:theme`.
      if (data.settings && 'theme' in data.settings) {
        setCachedTheme(apiUrl, brandingKey, parsed ? parsed.settings?.theme : data.settings.theme)
      }
      // Etiqueta del boton: el boton flotante cambia sin recargar la pagina (el servidor manda sobre lo enviado).
      if (data.settings && 'button_label' in data.settings) {
        setCachedButtonLabel(apiUrl, brandingKey, parsed ? parsed.settings?.button_label : data.settings.button_label)
      }
      // Posicion por defecto del boton: se mueve en vivo para quien no eligio la suya.
      if (data.settings && 'position' in data.settings) {
        setCachedPosition(apiUrl, brandingKey, parsed ? parsed.settings?.position : data.settings.position)
      }
      // Estilo por defecto del boton: cambia en vivo para quien no eligio el suyo (el servidor manda sobre lo enviado).
      if (data.settings && 'button_style' in data.settings) {
        setCachedButtonStyle(apiUrl, brandingKey, parsed ? parsed.settings?.button_style : data.settings.button_style)
      }
      // Titulo del inicio: la cabecera cambia sin recargar (el servidor manda sobre lo enviado).
      if (data.settings && 'home_title' in data.settings) {
        setCachedHomeTitle(apiUrl, brandingKey, parsed ? parsed.settings?.home_title : data.settings.home_title)
      }
      // Logo: la cabecera, la carga y el login lo muestran (o dejan de mostrarlo) sin recargar (el servidor manda sobre lo enviado).
      if (data.settings && 'logo_url' in data.settings) {
        setCachedLogoUrl(apiUrl, brandingKey, parsed ? parsed.settings?.logo_url : data.settings.logo_url)
      }
      return { ok: true }
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'INTERNAL_ERROR'
      setError(code)
      return { ok: false, code }
    } finally {
      setIsSaving(false)
    }
  }

  /**
   * Regenera la clave publica (`POST /projects/me/rotate-key`, devuelve `{ api_key, warning }`). Nunca lanza. Al terminar bien
   * la clave nueva reemplaza a la anterior en el estado local y pasa a ser la clave efectiva del widget (activeKeyStore):
   * los sockets se reabren en el namespace nuevo sin recargar la pagina ni perder la sesion. No se persiste en ningun almacenamiento.
   */
  const rotateApiKey = async (): Promise<RotateResult> => {
    const result = await runRotate(() => apiClient.post<unknown>(`${PROJECT_PATH}/rotate-key`, {}))
    if (result.ok) {
      setProject((current) => (current ? { ...current, api_key: result.apiKey } : current))
      useActiveKeyStore.getState().setOverride(result.apiKey)
    }
    return result
  }

  const enforceDomain = readEnforceDomain(project)

  /**
   * Activa o apaga la validacion de dominio (`PATCH /projects/me` con `{ enforce_domain }`). Optimista: el interruptor cambia
   * al instante y vuelve atras si el servidor falla. Nunca lanza. No se persiste en ningun almacenamiento.
   */
  const setEnforceDomain = async (next: boolean): Promise<ToggleResult> =>
    runOptimisticToggle(
      enforceDomain,
      next,
      (value) => setProject((current) => (current ? { ...current, enforce_domain: value } : current)),
      async (value) => {
        try {
          await apiClient.patch<unknown>(PROJECT_PATH, { enforce_domain: value })
          return { ok: true }
        } catch (err) {
          return { ok: false, code: err instanceof ApiError ? err.code : 'NETWORK_ERROR' }
        }
      },
    )

  return {
    project, isLoading, loadFailed, reload, isSaving, error,
    updateSettings, rotateApiKey, enforceDomain, setEnforceDomain,
  }
}

export type ProjectSettingsApi = ReturnType<typeof useProjectSettings>
