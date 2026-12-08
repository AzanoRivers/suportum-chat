import { useAuthStore } from './authStore'
import { useChatStore } from './chatStore'
import { useCurrencyStore } from './currencyStore'
import { useInboxStore } from './inboxStore'
import { useInboxViewStore } from './inboxViewStore'
import { useNoteStore } from './noteStore'
import { useNoteViewStore } from './noteViewStore'
import { useOrderStore } from './orderStore'
import { useOrderViewStore } from './orderViewStore'
import { useRoleNamesStore } from './roleNamesStore'
import { useServerKeyStore } from './serverKeyStore'
import { useSupportStore } from './supportStore'
import { useTicketStore } from './ticketStore'
import { useUserStore } from './userStore'
import { useUserViewStore } from './userViewStore'
import { useWalletStore } from './walletStore'
import { useWalletViewStore } from './walletViewStore'
import { createOwnerTracker, ownerKey, ownerSwitched } from '../lib/sessionOwner'
import { resetPersonalThemeSync } from '../lib/personalTheme'

const tracker = createOwnerTracker()

// Los chats de Soporte llevan su propio dueno (useSupport, usuario + proyecto + apiKey): aqui solo se
// descartan al cerrar sesion, no al cambiar el dueno, para no pisar la carga que useSupport ya lanzo.
function resetStaffStores(): void {
  useTicketStore.getState().reset()
  useOrderStore.getState().reset()
  useUserStore.getState().reset()
  // Las claves de servidor (solo metadatos) son del admin que cierra sesion.
  useServerKeyStore.getState().reset()
  // Los chats directos (Buzon) son del usuario: se descartan con la sesion y al cambiar de dueno.
  useInboxStore.getState().reset()
  // Las notas son personales y privadas: se descartan con la sesion y al cambiar de dueno.
  useNoteStore.getState().reset()
  // Y su vista (busqueda, color, orden y pagina) tambien: el filtro de color y la busqueda hablan de las notas de otro dueno.
  useNoteViewStore.getState().reset()
  // El wallet (saldos y movimientos) es del usuario: se descarta con la sesion y al cambiar de dueno.
  useWalletStore.getState().reset()
  // La moneda del chat es del proyecto de la sesion que cierra.
  useCurrencyStore.getState().reset()
}

/** Logout: descarta todas las listas (tickets, pedidos, usuarios, chats de Soporte, Buzon), las vistas de Usuarios, Ordenes y Buzon y olvida al dueno. */
export function clearListOwner(): void {
  tracker.clear()
  // El estado del guardado del tema personal (ultimo valor de la cuenta, version, guardados en curso) es de la sesion que cierra.
  resetPersonalThemeSync()
  useChatStore.getState().reset()
  resetStaffStores()
  useSupportStore.getState().reset(null)
  // La vista de Usuarios (filtros y panel) tambien es de la sesion que cierra.
  useUserViewStore.getState().reset()
  useInboxViewStore.getState().reset()
  // Igual la vista de Ordenes (filtros, orden y panel).
  useOrderViewStore.getState().reset()
  // Y la del Wallet (filtros y cuenta que se miraba).
  useWalletViewStore.getState().reset()
  // Los nombres de rol son del proyecto de la sesion que cierra (no se descartan al cambiar de dueno: se recargan con el usuario).
  useRoleNamesStore.getState().reset()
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
  if (ownerSwitched(prev, next)) {
    useChatStore.getState().reset()
    // Otro usuario: su tema personal no hereda el estado de guardado del anterior.
    resetPersonalThemeSync()
  }
}
