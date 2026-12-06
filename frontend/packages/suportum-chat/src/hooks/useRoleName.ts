import { useI18n } from '../i18n'
import { useRoleNamesStore } from '../store/roleNamesStore'
import { roleName, type RoleId } from '../lib/roleNames'

/**
 * Helper central de los nombres de rol visibles: devuelve una funcion `(role, { plural })` que da el nombre personalizado del
 * proyecto o, si no hay, el texto por defecto localizado. Todo lugar que muestre "Cliente", "Agente" o "Admin" como rol pasa
 * por aqui (o por RoleBadge, que lo usa). Las frases largas usan los marcadores `{role.client}` en i18n, que `t` ya rellena.
 */
export function useRoleName(): (role: RoleId, options?: { plural?: boolean }) => string {
  const { t } = useI18n()
  const names = useRoleNamesStore((s) => s.names)
  return (role, options) => roleName(role, names, t, options)
}
