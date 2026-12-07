import { createContext } from 'react'
import type { Position } from '../lib/projectResponse'

/**
 * Esquina del boton de chat SIN la eleccion personal de este dispositivo: la posicion del proyecto, si no la prop del sitio, si no
 * abajo a la derecha (f38). La provee el widget; las preferencias personales la muestran y a ella vuelve "Usar la del proyecto".
 */
export const DefaultPositionContext = createContext<Position>('bottom-right')
