// Codigos de error de los chats directos que el servidor envia (REST: `{error:{code}}`, socket: `error {code}`) y su
// clave de texto en i18n (`errors.<CODIGO>`). El servidor nunca manda texto: la interfaz lo resuelve aqui.

/** Errores de envio por socket (`error {code}`) que el chat muestra sobre el compositor. */
export const DIRECT_SOCKET_ERROR_CODES: readonly string[] = [
  'DIRECT_CLOSED', 'DIRECT_HIDDEN', 'TARGET_INACTIVE', 'USER_INACTIVE', 'USER_BANNED', 'FORBIDDEN_ROOM',
]

/** Todos los codigos del Buzon (REST, socket y comandos) que deben tener texto en los dos idiomas. */
export const DIRECT_ERROR_CODES: readonly string[] = [
  ...DIRECT_SOCKET_ERROR_CODES,
  'CANNOT_CHAT_SELF', 'NOT_A_DIRECT_CHAT', 'TARGET_NOT_PARTICIPANT', 'DIRECT_NOT_CLOSED', 'CANNOT_BAN_ADMIN', 'INVALID_ARGS',
  'USER_NOT_FOUND', 'TARGET_BANNED', 'FORBIDDEN', 'NOT_FOUND', 'VALIDATION_ERROR', 'RATE_LIMITED', 'NETWORK_ERROR',
  'INTERNAL_ERROR',
]

const KNOWN: ReadonlySet<string> = new Set(DIRECT_ERROR_CODES)

/** Clave i18n del texto de un codigo. Un codigo desconocido cae al error generico. */
export function directErrorKey(code: unknown): string {
  return typeof code === 'string' && KNOWN.has(code) ? `errors.${code}` : 'errors.INTERNAL_ERROR'
}

/** True si el codigo es uno de los errores de envio que el chat debe mostrar. */
export function isDirectSocketError(code: unknown): code is string {
  return typeof code === 'string' && DIRECT_SOCKET_ERROR_CODES.includes(code)
}
