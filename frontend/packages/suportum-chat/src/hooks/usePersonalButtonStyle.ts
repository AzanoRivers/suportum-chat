import { useCallback, useSyncExternalStore } from 'react'
import { usePersistence } from '../providers/PersistenceContext'
import {
  clearPersonalButtonStyle,
  getPersonalButtonStyle,
  setPersonalButtonStyle,
  subscribePersonalButtonStyle,
} from '../lib/personalButtonStyle'
import type { ButtonStyle } from '../lib/buttonStyles'

/**
 * Eleccion personal del estilo del boton en este dispositivo (null si no hay). Se lee de forma sincrona y se actualiza al instante
 * cuando el usuario la cambia o la borra. Respeta la `persist` del widget. Nada viaja al servidor.
 */
export function usePersonalButtonStyle(): { personal: ButtonStyle | null; choose: (value: ButtonStyle) => void; reset: () => void } {
  const persist = usePersistence()
  const personal = useSyncExternalStore(
    subscribePersonalButtonStyle,
    () => getPersonalButtonStyle(persist),
    () => null,
  )
  const choose = useCallback((value: ButtonStyle) => setPersonalButtonStyle(value, persist), [persist])
  const reset = useCallback(() => clearPersonalButtonStyle(persist), [persist])
  return { personal, choose, reset }
}
