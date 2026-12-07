import { useI18n } from '../i18n'
import { useRoleNamesStore } from '../store/roleNamesStore'
import { localizedNames, roleName, type RoleId } from '../lib/roleNames'

/**
 * Helper central de los nombres de rol visibles: devuelve una funcion `(role, { plural })` que da el nombre personalizado del
 * proyecto en el idioma activo o, si ese idioma no tiene, el texto por defecto de ese idioma. Todo lugar que muestre "Cliente", "Agente" o "Admin" como rol pasa
 * por aqui (o por RoleBadge, que lo usa). Las frases largas usan los marcadores `{role.client}` en i18n, que `t` ya rellena.
 */
export function useRoleName(): (role: RoleId, options?: { plural?: boolean }) => string {
  const { t, locale } = useI18n()
  const names = useRoleNamesStore((s) => s.names)
  const local = localizedNames(names, locale)
  return (role, options) => roleName(role, local, t, options)
}
