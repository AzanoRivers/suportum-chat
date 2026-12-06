// Microapps de Ajustes por rol: que pantallas ve cada rol, en que orden, y la guardia que impide abrir una ajena.
// Admin: solo lo delicado del proyecto. Client y agent: solo lo personal de este dispositivo. Logica pura, sin textos
// (cada pantalla tiene su clave i18n `settings.screens.<id>`).

export type SettingsScreenId =
  | 'key'
  | 'appearance'
  | 'identity'
  | 'currency'
  | 'roles'
  | 'integrations'
  | 'account'
  | 'danger'
  | 'personalAppearance'
  | 'chat'
  | 'profile'

export const ADMIN_SCREENS: readonly SettingsScreenId[] = ['key', 'appearance', 'identity', 'currency', 'roles', 'integrations', 'account', 'danger']
export const PERSONAL_SCREENS: readonly SettingsScreenId[] = ['personalAppearance', 'chat', 'profile']

/** Pantallas del rol, en orden. Un rol desconocido o sin sesion no ve ninguna. */
export function screensForRole(role: string | null | undefined): readonly SettingsScreenId[] {
  if (role === 'admin') return ADMIN_SCREENS
  if (role === 'client' || role === 'agent') return PERSONAL_SCREENS
  return []
}

/** Pantalla abierta valida para el rol, o null (volver a la cuadricula). Una pantalla de otro rol nunca se abre. */
export function resolveScreen(role: string | null | undefined, screen: SettingsScreenId | null): SettingsScreenId | null {
  return screen !== null && screensForRole(role).includes(screen) ? screen : null
}
