import type { ReactNode } from 'react'

interface HoloFrameProps {
  children: ReactNode
  className?: string
  role?: 'status' | 'alert'
}

/**
 * Marco tipo holograma: borde neon, lineas de escaneo, barrido de luz, leve parpadeo y flotacion suave. Todo el movimiento esta
 * en CSS (atoms/holo-frame.css) y se apaga con prefers-reduced-motion. Sin logica ni textos: el contenido lo pone quien lo usa.
 */
export function HoloFrame({ children, className, role }: HoloFrameProps) {
  return (
    <div className={['holo-frame', className].filter(Boolean).join(' ')} role={role}>
      {children}
    </div>
  )
}
