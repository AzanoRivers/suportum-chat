// Reconexion del socket al cambiar la clave del proyecto (api_key). El namespace del socket ES la clave: tras regenerarla
// la anterior deja de existir, asi que el socket abierto debe recrearse con la nueva sin recargar la pagina ni perder la sesion.
// Logica pura (sin socket.io): la usan lib/socket.ts y lib/activeKey.

/** Hay que recrear el socket si ya existe uno y fue abierto con otra clave. Sin socket, se crea el primero normal. */
export function shouldRecreateSocket(currentKey: string | null, nextKey: string): boolean {
  return currentKey !== null && currentKey !== nextKey
}

/** Clave efectiva: la vigente tras regenerar (override) manda sobre la del integrador (prop) hasta que la sesion termina. */
export function resolveApiKey(propKey: string, override: string | null): string {
  return override !== null && override !== '' ? override : propKey
}
