import { useAuthStore } from './authStore'
import { useChatStore } from './chatStore'
import { useOrderStore } from './orderStore'
import { useSupportStore } from './supportStore'
import { useTicketStore } from './ticketStore'
import { useUserStore } from './userStore'
import { createOwnerTracker, ownerKey, ownerSwitched } from '../lib/sessionOwner'

const tracker = createOwnerTracker()

// Los chats de Soporte llevan su propio dueno (useSupport, usuario + proyecto + apiKey): aqui solo se
// descartan al cerrar sesion, no al cambiar el dueno, para no pisar la carga que useSupport ya lanzo.
function resetStaffStores(): void {
  useTicketStore.getState().reset()
  useOrderStore.getState().reset()
  useUserStore.getState().reset()
}

/** Logout: descarta todas las listas (tickets, pedidos, usuarios, chats de Soporte) y olvida al dueno. */
export function clearListOwner(): void {
  tracker.clear()
  useChatStore.getState().reset()
  resetStaffStores()
  useSupportStore.getState().reset(null)
}

/**
 * Los hooks de listas lo llaman antes de pedir datos. Si cambio el usuario, el proyecto o la apiUrl
 * respecto del dueno anterior, se descartan las listas para no mostrar datos de otra sesion.
 */
export function claimListOwner(apiUrl: string): void {
  const { userId, projectId } = useAuthStore.getState()
  const next = ownerKey(userId, projectId, apiUrl)
  const prev = tracker.peek()
  if (!tracker.claim(next)) return
  resetStaffStores()
  // El chat se descarta solo en un cambio real de usuario/proyecto, no al completar la identidad de
  // una sesion externa. Corre en el efecto de un hook de lista, antes de que llegue ningun evento de
  // socket del nuevo usuario, asi que no borra historial recien cargado.
  if (ownerSwitched(prev, next)) useChatStore.getState().reset()
}
