// Texto de los errores del inicio de sesion. Funcion pura. Regla de seguridad: el login no revela si una cuenta existe,
// si esta inactiva ni si fallo la contrasena. Todo fallo de credenciales cae en UNA sola clave generica.

/** Codigos que el login trata como "datos invalidos" (cuenta inexistente, inactiva o contrasena erronea). */
const LOGIN_GENERIC_CODES: readonly string[] = [
  'AUTH_INVALID_CREDENTIALS',
  'USER_NOT_FOUND',
  'USER_INACTIVE',
  'INVALID_CREDENTIALS',
]

/** Codigos de "dato ya usado" que el alta inicial (setup) trata como uno solo: nunca dice cual dato choco. */
const SETUP_DATA_IN_USE_CODES: readonly string[] = ['DATA_IN_USE', 'EMAIL_TAKEN', 'USERNAME_TAKEN']

/** Clave i18n del error del setup para un codigo del servidor. Correo o usuario repetido: un unico texto generico. */
export function setupErrorKey(code: string | null | undefined): string {
  if (typeof code === 'string' && SETUP_DATA_IN_USE_CODES.includes(code)) return 'errors.DATA_IN_USE'
  return `errors.${code ?? 'INTERNAL_ERROR'}`
}

/** Clave i18n del error de login para un codigo del servidor (o null si no vino). Nunca el codigo ni texto crudo. */
export function loginErrorKey(code: string | null | undefined): string {
  if (typeof code === 'string' && LOGIN_GENERIC_CODES.includes(code)) return 'errors.AUTH_INVALID_CREDENTIALS'
  return `errors.${code ?? 'INTERNAL_ERROR'}`
}
