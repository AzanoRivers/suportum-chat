// Eleccion personal del estilo del boton de chat (f47). Vive solo en el almacenamiento propio del widget (`suportum:button-style`,
// via safeStorage: respeta `persist={false}`) y nada viaja al servidor. Se lee de forma sincrona (el boton se muestra antes del
// login) y se escribe solo cuando el usuario cambia. Con la persistencia apagada la eleccion vive en memoria mientras la pagina
// este abierta, para que el selector siga cambiando el boton. Nunca lanza.
import { parseButtonStyle, type ButtonStyle } from './buttonStyles.ts'
import { readStorage, removeStorage, STORAGE_KEYS, writeStorage } from './safeStorage.ts'

let memory: ButtonStyle | null = null
let touched = false
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of [...listeners]) listener()
}

/** Lee la eleccion guardada en este dispositivo. Null si no hay, si el valor no es un estilo valido o si no se puede leer. */
export function readPersonalButtonStyle(persist?: boolean): ButtonStyle | null {
  const stored = readStorage(STORAGE_KEYS.buttonStyle, persist)
  return stored.ok ? parseButtonStyle(stored.value) : null
}

/** Eleccion personal vigente: la de esta sesion si el usuario ya cambio algo, si no la guardada en el dispositivo. */
export function getPersonalButtonStyle(persist?: boolean): ButtonStyle | null {
  return touched ? memory : readPersonalButtonStyle(persist)
}

/** El usuario elige un estilo: se guarda (si hay persistencia) y el boton cambia al instante. Un estilo invalido no hace nada. */
export function setPersonalButtonStyle(value: unknown, persist?: boolean): void {
  const next = parseButtonStyle(value)
  if (next === null) return
  memory = next
  touched = true
  writeStorage(STORAGE_KEYS.buttonStyle, next, persist)
  notify()
}

/** El usuario vuelve al estilo del proyecto: borra la eleccion personal. */
export function clearPersonalButtonStyle(persist?: boolean): void {
  memory = null
  touched = true
  removeStorage(STORAGE_KEYS.buttonStyle, persist)
  notify()
}

/** Avisa de cada cambio de la eleccion personal. Devuelve la funcion que retira el aviso. */
export function subscribePersonalButtonStyle(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Olvida la sesion y los avisos (solo para pruebas). No toca el almacenamiento. */
export function resetPersonalButtonStyle(): void {
  memory = null
  touched = false
  listeners.clear()
}
