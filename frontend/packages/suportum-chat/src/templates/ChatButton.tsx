import { useState, useEffect } from 'react'
import { cornerClasses } from '../lib/buttonPosition'

type Position = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'

interface ChatButtonProps {
  onClick: () => void
  label?: string
  position?: Position
  /** Aparece despues de esperar la marca: entra con un glitch en la esquina elegida. Se lee solo al montar. */
  arrive?: boolean
}

function ChatIcon({ winking }: { winking: boolean }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="chat-icon">
      {/* Burbuja principal */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M2 5.5A3.5 3.5 0 0 1 5.5 2h13A3.5 3.5 0 0 1 22 5.5v10A3.5 3.5 0 0 1 18.5 19H13l-4 3.5A1 1 0 0 1 7.4 22V19H5.5A3.5 3.5 0 0 1 2 15.5v-10z"
        className="chat-icon__bubble"
      />
      {/* Tres dots: estado normal */}
      <g className={['chat-icon-group', winking ? 'chat-icon-group--hidden' : 'chat-icon-group--visible'].join(' ')}>
        <circle cx="8"  cy="11" r="1.35" className="chat-icon__mark" />
        <circle cx="12" cy="11" r="1.35" className="chat-icon__mark" />
        <circle cx="16" cy="11" r="1.35" className="chat-icon__mark" />
      </g>
      {/* Cara guiño: estado wink */}
      <g className={['chat-icon-group', winking ? 'chat-icon-group--visible' : 'chat-icon-group--hidden'].join(' ')}>
        {/* Ojo izquierdo abierto */}
        <circle cx="8.5" cy="9.5" r="1.2" className="chat-icon__mark" />
        {/* Ojo derecho guiñado (arco ~) */}
        <path
          d="M 13.5 9.5 Q 15.5 7.6 17.5 9.5"
          className="chat-icon__stroke"
          strokeWidth="1.5"
          strokeLinecap="round"
          fill="none"
        />
        {/* Sonrisa */}
        <path
          d="M 8 13 Q 12 16.2 16 13"
          className="chat-icon__stroke"
          strokeWidth="1.4"
          strokeLinecap="round"
          fill="none"
        />
      </g>
    </svg>
  )
}

export function ChatButton({
  onClick,
  label = 'Support',
  position = 'bottom-right',
  arrive = false,
}: ChatButtonProps) {
  const [arriving] = useState(arrive)
  const [isWinking, setIsWinking] = useState(false)

  // Detecta touch-only una vez (sin dependencia de window en SSR)
  const [isMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia('(hover: none)').matches
  })

  // Mobile: ciclo autónomo. wink 1.5s, pausa 3s, repite
  useEffect(() => {
    if (!isMobile) return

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
  }, [isMobile])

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
