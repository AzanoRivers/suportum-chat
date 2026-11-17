// Reintento ante errores de red: hasta RETRY_ATTEMPTS intentos repartidos en RETRY_TOTAL_MS (3 intentos en 3 s).
// Antes el boton de "intentar de nuevo" probaba una sola vez y respondia casi al instante, sin dar tiempo a que
// la red o el servidor se recuperaran ni mostrar que estaba haciendo algo.
export const RETRY_ATTEMPTS = 3
export const RETRY_TOTAL_MS = 3000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Ejecuta `attempt` hasta `attempts` veces mientras `isNetworkFailure` diga que fallo la red. Los intentos
 * arrancan en 0 s, 1 s y 2 s (reparto parejo de `totalMs`). Corta en cuanto alguno responde algo distinto de un
 * fallo de red: un exito, o un error del servidor, que repetir no arregla. Si todos fallan espera hasta cumplir
 * `totalMs`, para que el loader se vea el tiempo completo. Nunca lanza: devuelve el resultado del ultimo intento.
 */
export async function retryOnNetworkError<T>(
  attempt: () => Promise<T>,
  isNetworkFailure: (result: T) => boolean,
  attempts: number = RETRY_ATTEMPTS,
  totalMs: number = RETRY_TOTAL_MS,
): Promise<T> {
  const startedAt = Date.now()
  const slotMs = totalMs / attempts

  let result = await attempt()
  for (let i = 1; i < attempts && isNetworkFailure(result); i++) {
    await sleep(Math.max(0, startedAt + i * slotMs - Date.now()))
    result = await attempt()
  }
  if (isNetworkFailure(result)) {
    await sleep(Math.max(0, startedAt + totalMs - Date.now()))
  }
  return result
}
