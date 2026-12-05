import { readStoredPageSize } from '../lib/pagination.ts'
import { readStorage, STORAGE_KEYS } from '../lib/safeStorage.ts'
import { parseSoundPref } from '../lib/soundPref.ts'
import { setChatSoundEnabled } from '../lib/chatAlert'
import { useInboxViewStore } from './inboxViewStore'
import { useOrderViewStore } from './orderViewStore'
import { useTicketViewStore } from './ticketViewStore'
import { useUserViewStore } from './userViewStore'

// Aplica la preferencia guardada de tamano de pagina a todas las listas al montar el widget. Los stores arrancan con
// el defecto (importar el paquete no lee el storage de la pagina). Con la persistencia apagada devuelve el defecto.
export function hydratePageSizes(): void {
  const pageSize = readStoredPageSize()
  useInboxViewStore.setState({ pageSize })
  useTicketViewStore.setState({ pageSize })
  useUserViewStore.setState({ pageSize })
  useOrderViewStore.setState({ pageSize })
}

// Aplica la preferencia guardada de sonido de mensajes (por defecto activo). Con la persistencia apagada queda activo.
export function hydrateChatSound(): void {
  const stored = readStorage(STORAGE_KEYS.sound)
  setChatSoundEnabled(parseSoundPref(stored.ok ? stored.value : null))
}
