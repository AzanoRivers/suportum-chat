// Acciones disponibles sobre un mensaje segun el rol. Funcion pura: el backend sigue siendo la
// autoridad (on_message_delete rechaza a no admin con FORBIDDEN), esto solo evita ofrecer lo que fallaria.

export type MessageAction = 'delete'

export function getMessageActions(role: string | null | undefined): MessageAction[] {
  return role === 'admin' ? ['delete'] : []
}

export function canDeleteMessage(role: string | null | undefined): boolean {
  return getMessageActions(role).includes('delete')
}
