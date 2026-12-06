import { useRoleName } from '../hooks/useRoleName'
import type { User } from '../store/userStore'

interface RoleBadgeProps {
  role: User['role']
  /** Texto a mostrar en lugar del nombre del proyecto (la vista previa de Ajustes muestra lo que se esta escribiendo). */
  label?: string
  /** Clase extra para ajustar el tamano segun el sitio (la franja compacta del Home). */
  className?: string
}

/** Insignia de color de un rol (Cliente, Agente, Admin). El texto es el nombre del proyecto o, sin personalizar, el de por defecto. */
export function RoleBadge({ role, label, className }: RoleBadgeProps) {
  const roleName = useRoleName()
  return (
    <span className={['badge', `badge--role-${role}`, className ?? ''].filter(Boolean).join(' ')}>
      {label ?? roleName(role)}
    </span>
  )
}
