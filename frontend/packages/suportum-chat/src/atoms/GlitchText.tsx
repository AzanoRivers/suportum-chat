interface GlitchTextProps {
  /** Texto a mostrar. Debe ser un string: las capas de color copian este mismo texto. */
  children: string
  className?: string
}

/**
 * Texto con las capas rojo y cian del efecto glitch (receta `suportum-glitch-layers`).
 * Pone solo el `data-text` que las capas necesitan. El destello corre al montarse; para repetirlo
 * con un mensaje nuevo, darle una `key` distinta al padre o a este componente.
 * Se combina con `suportum-glitch-in` en el contenedor si ademas debe aparecer con destello.
 */
export function GlitchText({ children, className = '' }: GlitchTextProps) {
  return (
    <span
      className={`suportum-glitch-layers${className ? ` ${className}` : ''}`}
      data-text={children}
    >
      {children}
    </span>
  )
}
