// Texto de los errores del inicio de sesion. Funcion pura. Regla de seguridad: el login no revela si una cuenta existe,
// si esta inactiva ni si fallo la contrasena. Todo fallo de credenciales cae en UNA sola clave generica.

/** Codigos que el login trata como "datos invalidos" (cuenta inexistente, inactiva o contrasena erronea). */
const LOGIN_GENERIC_CODES: readonly string[] = [
  'AUTH_INVALID_CREDENTIALS',
  'USER_NOT_FOUND',
  'USER_INACTIVE',
  'INVALID_CREDENTIALS',
]

/** Clave i18n del error de login para un codigo del servidor (o null si no vino). Nunca el codigo ni texto crudo. */
export function loginErrorKey(code: string | null | undefined): string {
  if (typeof code === 'string' && LOGIN_GENERIC_CODES.includes(code)) return 'errors.AUTH_INVALID_CREDENTIALS'
  return `errors.${code ?? 'INTERNAL_ERROR'}`
}
