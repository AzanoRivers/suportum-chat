import { useCallback, useSyncExternalStore } from 'react'
import { usePersistence } from '../providers/PersistenceContext'
import {
  clearPersonalPosition,
  getPersonalPosition,
  setPersonalPosition,
  subscribePersonalPosition,
} from '../lib/personalPosition'
import type { Position } from '../lib/projectResponse'

/**
 * Eleccion personal de la esquina del boton en este dispositivo (null si no hay). Se lee de forma sincrona y se actualiza al instante
 * cuando el usuario la cambia o la borra. Respeta la `persist` del widget. Nada viaja al servidor.
 */
export function usePersonalPosition(): { personal: Position | null; choose: (value: Position) => void; reset: () => void } {
  const persist = usePersistence()
  const personal = useSyncExternalStore(
    subscribePersonalPosition,
    () => getPersonalPosition(persist),
    () => null,
  )
  const choose = useCallback((value: Position) => setPersonalPosition(value, persist), [persist])
  const reset = useCallback(() => clearPersonalPosition(persist), [persist])
  return { personal, choose, reset }
}
