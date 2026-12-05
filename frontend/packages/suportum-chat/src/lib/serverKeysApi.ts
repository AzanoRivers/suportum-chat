// Cliente REST de las claves de servidor (/api/v1/integrations/keys, solo admin). Ninguna funcion lanza: cada una devuelve un
// resultado explicito con el codigo de error del servidor (para resolverlo con i18n) o NETWORK_ERROR. La clave en claro solo
// sale en el valor de `createServerKey` y jamas se guarda en un store, en el almacenamiento, en un log ni en la URL.
// Esta UI NUNCA llama al endpoint de ingreso de ordenes (/integrations/orders): ese es server a server.
import { apiClient, ApiError } from './api'
import { parseServerKey, parseServerKeys, type ServerKey } from './serverKeys'
import { useAuthStore } from '../store/authStore'
import { serverKeyGate, useServerKeyStore } from '../store/serverKeyStore'

export type CreateKeyResult = { ok: true; secret: string; key: ServerKey } | { ok: false; code: string }
export type RevokeKeyResult = { ok: true } | { ok: false; code: string }

const BASE = '/api/v1/integrations/keys'

function codeOf(err: unknown): string {
  return err instanceof ApiError ? err.code : 'NETWORK_ERROR'
}

/**
 * Pide la lista. Una sola peticion en vuelo y la respuesta de una sesion anterior (reset) se descarta. Con datos ya
 * cargados el refresco es silencioso. Devuelve si se aplico.
 */
export function fetchServerKeys(): Promise<boolean> {
  return serverKeyGate.run(async (isCurrent) => {
    useServerKeyStore.getState().startLoad()
    try {
      const data = await apiClient.get<unknown>(BASE)
      if (!isCurrent()) return false
      useServerKeyStore.getState().setKeys(parseServerKeys(data))
      return true
    } catch {
      if (!isCurrent()) return false
      useServerKeyStore.getState().setFailed()
      return false
    }
  })
}

/**
 * Crea una clave. Al terminar bien guarda en el store solo los metadatos (parseServerKey descarta el campo `key`) y entrega
 * la clave completa unicamente en el resultado, para el dialogo de una sola vista.
 */
export async function createServerKey(label: string, allowedIps: readonly string[]): Promise<CreateKeyResult> {
  // La sesion (usuario y proyecto, no el token que se renueva) se captura antes del post: si cambia mientras la peticion
  // vuela, el resultado se descarta y ningun metadato queda en el store de otra sesion.
  const before = useAuthStore.getState()
  const sameSession = (): boolean => {
    const now = useAuthStore.getState()
    return now.token !== null && now.userId === before.userId && now.projectId === before.projectId
  }
  try {
    const body: { label: string; allowed_ips?: string[] } = { label }
    if (allowedIps.length > 0) body.allowed_ips = [...allowedIps]
    const res = await apiClient.post<unknown>(BASE, body)
    const record = res !== null && typeof res === 'object' ? (res as Record<string, unknown>) : {}
    const secret = typeof record.key === 'string' ? record.key : ''
    const key = parseServerKey({ ...record, allowed_ips: record.allowed_ips ?? allowedIps })
    if (!sameSession()) return { ok: false, code: 'AUTH_SESSION_REVOKED' }
    if (secret === '' || key === null) return { ok: false, code: 'INTERNAL_ERROR' }
    useServerKeyStore.getState().upsertKey(key)
    return { ok: true, secret, key }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}

/** Revoca una clave (204). Al terminar bien la marca como revocada en el store. */
export async function revokeServerKey(id: string): Promise<RevokeKeyResult> {
  try {
    await apiClient.delete<void>(`${BASE}/${encodeURIComponent(id)}`)
    useServerKeyStore.getState().markRevoked(id, new Date().toISOString())
    return { ok: true }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}
