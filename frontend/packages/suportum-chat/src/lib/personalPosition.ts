// Eleccion personal de la esquina del boton de chat (f38). Vive solo en el almacenamiento propio del widget (`suportum:position`,
// via safeStorage: respeta `persist={false}`) y nada viaja al servidor. Se lee de forma sincrona (el boton se muestra antes del
// login) y se escribe solo cuando el usuario cambia. Con la persistencia apagada la eleccion vive en memoria mientras la pagina
// este abierta, para que el selector siga moviendo el boton. Nunca lanza.
import { parsePosition } from './buttonPosition.ts'
import { readStorage, removeStorage, STORAGE_KEYS, writeStorage } from './safeStorage.ts'
import type { Position } from './projectResponse.ts'

let memory: Position | null = null
let touched = false
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of [...listeners]) listener()
}

/** Lee la eleccion guardada en este dispositivo. Null si no hay, si el valor no es una esquina valida o si no se puede leer. */
export function readPersonalPosition(persist?: boolean): Position | null {
  const stored = readStorage(STORAGE_KEYS.position, persist)
  return stored.ok ? parsePosition(stored.value) : null
}

/** Eleccion personal vigente: la de esta sesion si el usuario ya cambio algo, si no la guardada en el dispositivo. */
export function getPersonalPosition(persist?: boolean): Position | null {
  return touched ? memory : readPersonalPosition(persist)
}

/** El usuario elige una esquina: se guarda (si hay persistencia) y el boton se mueve al instante. Una esquina invalida no hace nada. */
export function setPersonalPosition(value: unknown, persist?: boolean): void {
  const next = parsePosition(value)
  if (next === null) return
  memory = next
  touched = true
  writeStorage(STORAGE_KEYS.position, next, persist)
  notify()
}

/** El usuario vuelve a la posicion del proyecto: borra la eleccion personal. */
export function clearPersonalPosition(persist?: boolean): void {
  memory = null
  touched = true
  removeStorage(STORAGE_KEYS.position, persist)
  notify()
}

/** Avisa de cada cambio de la eleccion personal. Devuelve la funcion que retira el aviso. */
export function subscribePersonalPosition(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Olvida la sesion y los avisos (solo para pruebas). No toca el almacenamiento. */
export function resetPersonalPosition(): void {
  memory = null
  touched = false
  listeners.clear()
}
