import { useContext, type KeyboardEvent, type Ref } from 'react'
import { BadgeCheck, Check } from 'lucide-react'
import { useI18n } from '../i18n'
import { ChatButtonContext } from '../atoms/ChatButtonContext'
import { ChatButtonFace } from '../atoms/ChatButtonFace'
import { ChatIcon } from '../atoms/ChatIcon'
import { buttonStyleLabelKey, chatButtonModifier, isDefaultButtonStyle, type ButtonStyle } from '../lib/buttonStyles'
import { cornerAxes } from '../lib/buttonPosition'
import type { Position } from '../lib/projectResponse'

interface ButtonStyleCardProps {
  styleId: ButtonStyle
  isActive: boolean
  onSelect: () => void
  /** Roving tabindex del grupo: solo la tarjeta activa entra con Tab (0), las demas se alcanzan con flechas (-1). */
  tabIndex?: number
  /** Flechas, Inicio y Fin los resuelve el grupo (`ButtonStylePicker`). Enter y espacio los resuelve la tarjeta. */
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
  ref?: Ref<HTMLDivElement>
}

// Vista previa EN VIVO del estilo: el mismo marcado y el mismo CSS del boton real (templates/ChatButton.tsx), a escala, con los colores
// del tema activo (la tarjeta vive dentro del tema). `beacon` repite el HTML de siempre; los demas usan `ChatButtonFace`. Es decorativa
// (`aria-hidden`): el nombre accesible es el de la tarjeta. Las animaciones infinitas quedan pausadas (ver `--cbs-play` en
// styles/molecules/button-style-card.css) salvo en la tarjeta activa y con el puntero encima.
function StylePreview({ styleId, label, position }: { styleId: ButtonStyle; label: string; position: Position }) {
  if (styleId === 'beacon') {
    return (
      <span aria-hidden="true" className="cbs--preview">
        <span className="beacon" />
        <span className="chat-btn-ring" />
        <span className="chat-btn chat-btn--normal w-14 h-14 rounded-full flex items-center justify-center">
          <ChatIcon winking={false} />
        </span>
      </span>
    )
  }
  return (
    <span aria-hidden="true" className={`${chatButtonModifier(styleId)} cbs--preview ${cornerAxes(position)}`}>
      <span className="cbs__btn">
        <ChatButtonFace variant={styleId} label={label} />
      </span>
    </span>
  )
}

// Tarjeta de un estilo del boton. Es un radio: `role="radio"` con `aria-checked`, dentro de un `radiogroup` (ButtonStylePicker). La activa
// lleva el check y el anillo de acento. La del estilo por defecto EFECTIVO (el del proyecto si el admin eligio uno, si no `beacon`) lleva
// ademas la insignia de verificado junto al nombre, como `ThemeCard` con el tema por defecto.
export function ButtonStyleCard({ styleId, isActive, onSelect, tabIndex = 0, onKeyDown, ref }: ButtonStyleCardProps) {
  const { t } = useI18n()
  const { defaultStyle, label, position } = useContext(ChatButtonContext)
  const isDefault = isDefaultButtonStyle(styleId, defaultStyle)

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect()
      return
    }
    onKeyDown?.(e)
  }

  return (
    <div
      ref={ref}
      role="radio"
      aria-checked={isActive}
      tabIndex={tabIndex}
      onClick={onSelect}
      onKeyDown={handleKeyDown}
      className={['cbs-card cursor-pointer rounded-sm overflow-hidden focus-visible:outline-none border-2', isActive ? 'cbs-card--active' : 'cbs-card--inactive'].join(' ')}
    >
      <div className="cbs-card__stage">
        <StylePreview styleId={styleId} label={label} position={position} />
      </div>
      <div className="cbs-card__label px-2 py-1.5 flex items-center justify-between gap-1">
        <span className="cbs-card__title">
          <span className="cbs-card__name">{t(buttonStyleLabelKey(styleId))}</span>
          {isDefault && (
            <span className="cbs-card__default" title={t('settings.buttonStyles.default')}>
              <BadgeCheck size={14} strokeWidth={2.5} aria-hidden="true" />
              <span className="sr-only">{t('settings.buttonStyles.default')}</span>
            </span>
          )}
        </span>
        {isActive && <Check size={14} strokeWidth={3} className="cbs-card__check" aria-hidden="true" />}
      </div>
    </div>
  )
}
