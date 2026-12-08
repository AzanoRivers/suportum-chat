import type { ButtonStyle } from '../lib/buttonStyles'

interface ChatButtonFaceProps {
  /** Uno de los 8 estilos nuevos de f47. `beacon` (el boton de siempre) no usa esta cara: tiene la suya en `templates/ChatButton.tsx`. */
  variant: Exclude<ButtonStyle, 'beacon'>
  /** Etiqueta del boton: solo `pill` la muestra como texto. */
  label: string
}

// Burbuja de chat de una sola pieza: los tres puntos son huecos (`evenodd`), asi dejan ver el fondo del estilo, sea plano o degradado.
const CHAT_PATH =
  'M2 5.5A3.5 3.5 0 0 1 5.5 2h13A3.5 3.5 0 0 1 22 5.5v10A3.5 3.5 0 0 1 18.5 19H13l-4 3.5A1 1 0 0 1 7.4 22V19H5.5A3.5 3.5 0 0 1 2 15.5v-10z' +
  'M6.65 11a1.35 1.35 0 1 0 2.7 0a1.35 1.35 0 1 0-2.7 0z' +
  'M10.65 11a1.35 1.35 0 1 0 2.7 0a1.35 1.35 0 1 0-2.7 0z' +
  'M14.65 11a1.35 1.35 0 1 0 2.7 0a1.35 1.35 0 1 0-2.7 0z'

// Contenido de un boton con estilo nuevo (f47), compartido por el boton real y por la vista previa del selector. Las capas de efecto
// (`cbs__fx`) y el color salen de `styles/templates/chat-button-styles.css`; aqui solo hay marcado, sin textos propios.
// `hex` y `bubble` llevan ademas una capa de sombra ESTATICA (`cbs__halo`): el `filter: drop-shadow` vive en ella y no en el boton, que
// gira o se balancea (un filtro sobre algo que se anima obliga a Safari a repintarlo en cada cuadro). La capa tiene la silueta fija.
const HAS_STATIC_HALO: ReadonlySet<ChatButtonFaceProps['variant']> = new Set(['hex', 'bubble'])

export function ChatButtonFace({ variant, label }: ChatButtonFaceProps) {
  return (
    <>
      {HAS_STATIC_HALO.has(variant) && (
        <span aria-hidden="true" className="cbs__halo">
          <span className="cbs__halo-shape" />
        </span>
      )}
      <span aria-hidden="true" className="cbs__fx" />
      {variant === 'bubble' ? (
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" className="cbs__icon cbs__icon--dots">
          <circle cx="6.5" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="17.5" cy="12" r="2" />
        </svg>
      ) : (
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" className="cbs__icon">
          <path fillRule="evenodd" clipRule="evenodd" d={CHAT_PATH} />
        </svg>
      )}
      {variant === 'pill' && <span className="cbs__label">{label}</span>}
    </>
  )
}
