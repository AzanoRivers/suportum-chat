import { useState, useEffect } from 'react'
import { cornerClasses } from '../lib/buttonPosition'
import { DEFAULT_BUTTON_STYLE, chatButtonModifier, type ButtonStyle } from '../lib/buttonStyles'
import { ChatIcon } from '../atoms/ChatIcon'
import { ChatButtonFace } from '../atoms/ChatButtonFace'

type Position = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'

interface ChatButtonProps {
  onClick: () => void
  label?: string
  position?: Position
  /** Aparece despues de esperar la marca: entra con un glitch en la esquina elegida. Se lee solo al montar. */
  arrive?: boolean
  /** Estilo del boton (f47). `beacon` (defecto) es el boton de siempre, con su HTML y sus clases intactos. */
  buttonStyle?: ButtonStyle
}

export function ChatButton({
  onClick,
  label = 'Support',
  position = 'bottom-right',
  arrive = false,
  buttonStyle = DEFAULT_BUTTON_STYLE,
}: ChatButtonProps) {
  const [arriving] = useState(arrive)
  const [isWinking, setIsWinking] = useState(false)

  // Detecta touch-only una vez (sin dependencia de window en SSR)
  const [isMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia('(hover: none)').matches
  })

  const isBeacon = buttonStyle === 'beacon'

  // Mobile: ciclo autónomo. wink 1.5s, pausa 3s, repite (solo el guiño de beacon: los demas estilos no lo tienen)
  useEffect(() => {
    if (!isMobile || !isBeacon) return

    let alive = true
    let t1: ReturnType<typeof setTimeout>
    let t2: ReturnType<typeof setTimeout>

    const cycle = () => {
      if (!alive) return
      setIsWinking(true)
      t1 = setTimeout(() => {
        if (!alive) return
        setIsWinking(false)
        t2 = setTimeout(cycle, 3000)
      }, 1500)
    }

    // Primer guiño al segundo de montar
    t2 = setTimeout(cycle, 1000)

    return () => {
      alive = false
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [isMobile, isBeacon])

  if (!isBeacon) {
    // Estilos nuevos (f47): el contenedor lleva el modificador `cbs cbs--<id>`; la cara y los efectos salen de chat-button-styles.css.
    return (
      <div className={`chat-btn-wrap fixed z-(--suportum-z-root) ${cornerClasses(position)}${arriving ? ' chat-btn-wrap--arrive' : ''} ${chatButtonModifier(buttonStyle)}`}>
        <button type="button" onClick={onClick} aria-label={label} className="cbs__btn">
          <ChatButtonFace variant={buttonStyle} label={label} />
        </button>
      </div>
    )
  }

  const handleMouseEnter = () => { if (!isMobile) setIsWinking(true) }
  const handleMouseLeave = () => { if (!isMobile) setIsWinking(false) }

  return (
    <div className={`chat-btn-wrap fixed z-(--suportum-z-root) ${cornerClasses(position)}${arriving ? ' chat-btn-wrap--arrive' : ''}`}>
      {/* Beacon pulse ring */}
      <span aria-hidden="true" className="beacon" />
      {/* Anillo exterior segmentado */}
      <span aria-hidden="true" className="chat-btn-ring" />

      <button
        type="button"
        onClick={onClick}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        aria-label={label}
        className={[
          'chat-btn',
          isWinking ? 'chat-btn--winking' : 'chat-btn--normal',
          'w-14 h-14 rounded-full',
          'flex items-center justify-center',
          'cursor-pointer',
          'min-h-11 min-w-11',
        ].join(' ')}
      >
        <ChatIcon winking={isWinking} />
      </button>
    </div>
  )
}
