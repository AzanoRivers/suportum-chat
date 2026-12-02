import { readStoredPageSize } from '../lib/pagination.ts'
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
