import { createContext } from 'react'
import type { ButtonStyle } from '../lib/buttonStyles'
import type { Position } from '../lib/projectResponse'

/** Lo que el selector de estilos necesita saber del boton real para dibujar sus vistas previas y marcar el estilo por defecto. */
export interface ChatButtonInfo {
  /** Estilo por defecto EFECTIVO: el del proyecto si el admin eligio uno, si no `beacon` (sin la eleccion personal). */
  defaultStyle: ButtonStyle
  /** Texto del boton (etiqueta del proyecto, prop del sitio o el de siempre): `pill` lo muestra. */
  label: string
  /** Esquina efectiva del boton: la cola de `bubble` apunta hacia ella. */
  position: Position
}

/** La provee el widget (f47). Sin proveedor rigen los valores de siempre. */
export const ChatButtonContext = createContext<ChatButtonInfo>({ defaultStyle: 'beacon', label: 'Support', position: 'bottom-right' })
