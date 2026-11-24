import { isEntranceArmFresh } from './launcherEntrance.ts'

// Señal de un solo uso: el componente que inicia el cambio de auth
// (login, registro, logout) la activa antes de mutar el store.
// WidgetShell la consume en el useEffect que reacciona al cambio de token.
let _pending = false
// Marca de tiempo (ms) de la ultima peticion: el home la lee al montarse para decidir si entra con glitch.
let _armedAt = 0

export const requestAuthAnimation = (): void => {
  _pending = true
  _armedAt = Date.now()
}

export const consumeAuthAnimation = (): boolean => {
  const v = _pending
  _pending = false
  return v
}

// Lectura sin efectos (segura en render y en StrictMode): true si hubo login o registro reciente.
export const peekLauncherEntrance = (now: number = Date.now()): boolean =>
  isEntranceArmFresh(_armedAt, now)

// El home la llama una vez montado para que un remonte posterior (volver de otra vista) no repita el glitch.
export const clearLauncherEntrance = (): void => {
  _armedAt = 0
}
