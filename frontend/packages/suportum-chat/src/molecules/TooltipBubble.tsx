import { TOOLTIP_ID } from '../lib/tooltip'
import type { TooltipView } from '../hooks/useHoverTooltip'

interface TooltipBubbleProps {
  tip: TooltipView
}

/** Etiqueta HUD del tooltip: solo presentacion. Posicion y color por custom properties, aspecto y animacion en tooltip.css. */
export function TooltipBubble({ tip }: TooltipBubbleProps) {
  const cls = [
    'app-tooltip',
    `app-tooltip--${tip.side}`,
    tip.phase === 'visible' ? 'app-tooltip--visible' : 'app-tooltip--leaving',
  ].join(' ')
  const vars: Record<string, string> = { '--tip-x': `${tip.x}px`, '--tip-y': `${tip.y}px`, '--tip-arrow': `${tip.arrowX}px` }
  if (tip.color) vars['--app-color'] = tip.color
  return (
    <div id={TOOLTIP_ID} role="tooltip" className={cls} style={vars as React.CSSProperties}>
      <span className="app-tooltip-link" aria-hidden="true" />
      <div key={tip.id} className="app-tooltip-panel">
        <span className="app-tooltip-title">
          {tip.title}
          {tip.suffix && <span className="app-tooltip-suffix">{tip.suffix}</span>}
        </span>
        <span className="app-tooltip-text">{tip.text}</span>
      </div>
    </div>
  )
}
