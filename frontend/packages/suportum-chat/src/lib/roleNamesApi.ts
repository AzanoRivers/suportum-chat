// Cliente REST de los nombres de rol (/api/v1/projects/role-names, contrato b31). Ninguna funcion lanza: cada una devuelve un
// resultado explicito con el codigo de error del servidor (para resolverlo con i18n) o NETWORK_ERROR. Al terminar bien aplican
// la respuesta al store, asi la interfaz cambia sin esperar al evento de socket.
import { apiClient, ApiError } from './api'
import { NO_ROLE_NAMES, ROLE_NAMES_PATH, parseRoleNames, type RoleNamesPatch } from './roleNames'
import { roleNamesGate, useRoleNamesStore } from '../store/roleNamesStore'

export type RoleNamesResult = { ok: true } | { ok: false; code: string }

function codeOf(err: unknown): string {
  return err instanceof ApiError ? err.code : 'NETWORK_ERROR'
}

/**
 * Pide los nombres al servidor y los aplica. Una sola peticion en vuelo. Con `force` se descarta la que estuviera en vuelo y se
 * lanza otra (llego un `roles:updated` y la respuesta pendiente podria ser anterior al cambio). Devuelve si se aplicaron.
 */
export function fetchRoleNames(options: { force?: boolean } = {}): Promise<boolean> {
  if (options.force === true) roleNamesGate.invalidate()
  return roleNamesGate.run(async (isCurrent) => {
    try {
      const parsed = parseRoleNames(await apiClient.get<unknown>(ROLE_NAMES_PATH))
      if (!isCurrent()) return false
      if (parsed === null) {
        useRoleNamesStore.getState().setFailed()
        return false
      }
      useRoleNamesStore.getState().setNames(parsed)
      return true
    } catch {
      if (isCurrent()) useRoleNamesStore.getState().setFailed()
      return false
    }
  })
}

/** `PUT /projects/role-names` (solo admin). El cuerpo `{ rol: { idioma: nombre } }` lleva solo lo que cambio; `null` vuelve al defecto. */
export async function saveRoleNames(patch: RoleNamesPatch): Promise<RoleNamesResult> {
  try {
    const res = await apiClient.put<unknown>(ROLE_NAMES_PATH, patch)
    const parsed = parseRoleNames(res)
    // Una respuesta inesperada tras un exito: se vuelve a pedir el estado real en vez de suponer.
    if (parsed === null) void fetchRoleNames({ force: true })
    else {
      roleNamesGate.invalidate()
      useRoleNamesStore.getState().setNames(parsed)
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}

/** `DELETE /projects/role-names` (solo admin, 204): los tres roles vuelven al nombre por defecto en todos los idiomas. */
export async function resetRoleNames(): Promise<RoleNamesResult> {
  try {
    await apiClient.delete<unknown>(ROLE_NAMES_PATH)
    roleNamesGate.invalidate()
    useRoleNamesStore.getState().setNames(NO_ROLE_NAMES)
    return { ok: true }
  } catch (err) {
    return { ok: false, code: codeOf(err) }
  }
}
