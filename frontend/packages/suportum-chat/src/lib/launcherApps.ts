// Ids de las apps que implementa cada vista del escritorio (ClientView, AgentView, AdminView), en su orden de
// declaracion. Cada vista tipa su registro con estos ids, asi que no puede faltar ni sobrar ninguna. La politica real
// de que ve cada rol la fija la maquina de directos (lib/machines/directMachine.ts, appsForRole): las vistas ordenan y
// filtran contra ella, y las pruebas verifican que ambas listas coinciden.

export const CLIENT_APP_IDS = ['chat', 'support', 'orders', 'inbox', 'profile'] as const
export const AGENT_APP_IDS = ['chat', 'support', 'tickets', 'orders', 'inbox', 'profile'] as const
export const ADMIN_APP_IDS = ['chat', 'support', 'tickets', 'orders', 'users', 'inbox', 'settings'] as const

export const VIEW_APP_IDS: Readonly<Record<'client' | 'agent' | 'admin', readonly string[]>> = {
  client: CLIENT_APP_IDS,
  agent: AGENT_APP_IDS,
  admin: ADMIN_APP_IDS,
}
