// Icono del boton de chat "beacon": burbuja con tres puntos y, al pasar el cursor, una carita que guina. Es el de siempre (f47 solo lo movio
// de `templates/ChatButton.tsx` a un atomo para poder dibujarlo tambien en la vista previa del selector de estilos).
export function ChatIcon({ winking }: { winking: boolean }) {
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
