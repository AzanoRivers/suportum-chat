import { create } from 'zustand'
import { useAuthStore } from './authStore.ts'
import { MAINTENANCE_IDLE, maintenanceReduce, type MaintenanceEvent, type MaintenanceState, type MaintenanceStatus } from '../lib/maintenance.ts'

interface MaintenanceStore extends MaintenanceState {
  dispatch: (event: MaintenanceEvent) => void
}

/** Estado del modo mantenimiento (f28, maquina pura en lib/maintenance.ts). Lo ven el shell, la ventana y los Ajustes del admin. */
export const useMaintenanceStore = create<MaintenanceStore>((set) => ({
  ...MAINTENANCE_IDLE,
  dispatch: (event) => set((s) => {
    const next = maintenanceReduce(s, event)
    return next === s ? s : { enabled: next.enabled, message: next.message, open: next.open }
  }),
}))

/** Al abrir el widget el servidor dijo que hay mantenimiento: abre la ventana sobre el login. No cierra ninguna sesion. */
export function noticeMaintenance(message: string | null = null): void {
  useMaintenanceStore.getState().dispatch({ type: 'initial', message })
}

/** Un login valido de un no admin recibio 503 MAINTENANCE: la ventana vuelve a abrirse sobre el login. */
export function loginBlockedByMaintenance(message: string | null = null): void {
  useMaintenanceStore.getState().dispatch({ type: 'login_503', message })
}

/**
 * Punto unico para "el servidor expulso a esta sesion por mantenimiento" (503 MAINTENANCE en una llamada, handshake rechazado,
 * `maintenance:started`). Abre la ventana y, si quien lo recibe no es admin, cierra su sesion local: FloatingWidget reacciona al
 * token nulo cerrando el socket y llamando a clearListOwner (sessionReset), y el widget vuelve al login con la ventana encima.
 * Solo toca la sesion de ESTE widget; nunca borra datos de otras cuentas.
 */
export function enterMaintenance(message: string | null = null): void {
  const auth = useAuthStore.getState()
  if (auth.role === 'admin' && auth.token) {
    // El admin nunca es expulsado: solo se sabe que hay mantenimiento (franja).
    useMaintenanceStore.getState().dispatch({ type: 'status', status: { maintenance: true, message } })
    return
  }
  useMaintenanceStore.getState().dispatch({ type: 'expelled', message })
  if (auth.token) auth.clearSession()
}

/** El usuario pulso Ok: la ventana se cierra y queda el login. */
export function dismissMaintenance(): void {
  useMaintenanceStore.getState().dispatch({ type: 'ok' })
}

/** El mantenimiento termino (`maintenance:ended`). */
export function leaveMaintenance(): void {
  useMaintenanceStore.getState().dispatch({ type: 'ended' })
}

/** Estado consultado al servidor (mensaje del admin o fin del mantenimiento). No abre la ventana. */
export function applyMaintenanceStatus(status: MaintenanceStatus): void {
  useMaintenanceStore.getState().dispatch({ type: 'status', status })
}
