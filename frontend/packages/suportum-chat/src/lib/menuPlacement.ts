// Lado hacia el que abre un menu desplegable: abajo por defecto; arriba si abajo no cabe dentro del
// contenedor con scroll (que recortaria el menu) y arriba si hay sitio. Pura, para probarla sola.

export type MenuSide = 'down' | 'up'

export function pickMenuSide(opts: {
  buttonTop: number
  buttonBottom: number
  boundsTop: number
  boundsBottom: number
  menuHeight: number
}): MenuSide {
  const below = opts.boundsBottom - opts.buttonBottom
  const above = opts.buttonTop - opts.boundsTop
  if (below >= opts.menuHeight) return 'down'
  if (above >= opts.menuHeight) return 'up'
  return above > below ? 'up' : 'down'
}
