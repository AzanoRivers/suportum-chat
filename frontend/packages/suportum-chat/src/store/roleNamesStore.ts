import { create } from 'zustand'
import { NO_ROLE_NAMES, sameRoleNames, type RoleNames } from '../lib/roleNames.ts'
import { createFetchGate } from '../lib/requestSeq.ts'

// Nombres personalizados de los roles del proyecto (f34), solo en memoria. Se cargan con GET /projects/role-names al iniciar
// sesion, se recargan al llegar `roles:updated` y se descartan al cerrar sesion (sessionReset). Mientras cargan, o si la
// carga falla, `names` es NO_ROLE_NAMES: la interfaz usa los nombres por defecto y nunca se bloquea. Aqui no hay red: las
// peticiones viven en lib/roleNamesApi.ts, que usa `roleNamesGate` para tener una sola en vuelo y descartar respuestas viejas.
interface RoleNamesState {
  names: RoleNames
  loaded: boolean
  failed: boolean
  /** Respuesta del servidor (GET, PUT o DELETE): reemplaza los nombres. */
  setNames: (names: RoleNames) => void
  setFailed: () => void
  /** Descarta todo (cierre de sesion) e invalida lo que esta en vuelo. */
  reset: () => void
}

export const roleNamesGate = createFetchGate()

const initial = () => ({ names: NO_ROLE_NAMES, loaded: false, failed: false })

export const useRoleNamesStore = create<RoleNamesState>((set) => ({
  ...initial(),
  setNames: (names) => set((s) => (s.loaded && !s.failed && sameRoleNames(s.names, names) ? s : { names, loaded: true, failed: false })),
  setFailed: () => set({ failed: true }),
  reset: () => {
    roleNamesGate.invalidate()
    set(initial())
  },
}))
