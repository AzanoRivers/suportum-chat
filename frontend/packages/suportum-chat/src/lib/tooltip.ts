// Logica pura del tooltip del home (hover sostenido sobre un icono). El hook useHoverTooltip la usa y las pruebas la
// cubren sin DOM. Solo el cursor con hover real programa el tooltip; el foco por teclado funciona en cualquier dispositivo.

import { pickMenuSide, type MenuSide } from './menuPlacement.ts'

/** Espera del cursor quieto sobre un icono antes de mostrar el tooltip. */
export const TOOLTIP_DELAY_MS = 500
/** Espera corta cuando se acaba de cerrar otro tooltip (patron habitual: ya se esta explorando los iconos). */
export const TOOLTIP_SWITCH_DELAY_MS = 250
/** Ventana tras cerrar un tooltip en la que se aplica la espera corta. */
export const TOOLTIP_GRACE_MS = 400
/** Duracion del fundido de salida (igual que la animacion en tooltip.css). */
export const TOOLTIP_FADE_MS = 120
export const TOOLTIP_MAX_WIDTH_PX = 220
export const TOOLTIP_EST_HEIGHT_PX = 64
/** Separacion icono a panel: es el largo del trazo conector (igual que --tip-link en tooltip.css). */
export const TOOLTIP_GAP_PX = 10
/** Relleno horizontal total del panel y aprox. de ancho de caracter y alto de linea en mono 0.7rem (estimacion conservadora). */
export const TOOLTIP_PAD_X_PX = 26
export const TOOLTIP_CHAR_PX = 7
export const TOOLTIP_LINE_PX = 15
export const TOOLTIP_PAD_Y_PX = 16

/** Contenido del tooltip: nombre del app (primera linea, mayusculas por CSS) y descripcion. */
export interface TooltipContent {
  title: string
  text: string
  /** Sufijo del titulo, por ejemplo "(Support)" en las apps solo de personal de soporte. */
  suffix?: string
  /** Color del app para borde, titulo y conector. Sin el, el acento del tema. */
  color?: string
}

/** Altura estimada del panel segun el texto, sin medir el DOM (solo decide arriba o abajo, por eso puede ser conservadora). */
export function estimateTooltipHeight(content: Pick<TooltipContent, 'title' | 'text' | 'suffix'>, width: number = TOOLTIP_MAX_WIDTH_PX): number {
  const perLine = Math.max(1, Math.floor((width - TOOLTIP_PAD_X_PX) / TOOLTIP_CHAR_PX))
  const textLines = Math.max(1, Math.ceil(content.text.length / perLine))
  const titleLines = Math.max(1, Math.ceil((content.title.length + 3 + (content.suffix ? content.suffix.length + 1 : 0)) / perLine))
  return TOOLTIP_PAD_Y_PX + (textLines + titleLines) * TOOLTIP_LINE_PX
}
export const TOOLTIP_EDGE_MARGIN_PX = 6
/** Id estable de la burbuja (role="tooltip"); el boton lo referencia con aria-describedby solo mientras esta visible. */
export const TOOLTIP_ID = 'suportum-app-tooltip'
export const HOVER_QUERY = '(hover: hover) and (pointer: fine)'

type MatchMediaFn = (query: string) => { matches: boolean }

/** true si el dispositivo tiene hover real. Segura si matchMedia no existe o falla. */
export function isHoverCapable(mm?: MatchMediaFn | null): boolean {
  try {
    const fn = mm === undefined ? (typeof window !== 'undefined' ? window.matchMedia?.bind(window) : null) : mm
    if (!fn) return false
    return fn(HOVER_QUERY).matches === true
  } catch {
    return false
  }
}

export type TooltipSource = 'pointer' | 'focus'

/** Decide si se programa el tooltip. Tactil, sin texto, deshabilitado o foco con raton: no. */
export function shouldScheduleTooltip(opts: {
  content: TooltipContent | null | undefined
  disabled: boolean
  source: TooltipSource
  pointerType?: string
  hoverCapable: boolean
  focusVisible?: boolean
}): boolean {
  if (!opts.content || !opts.content.text || opts.disabled) return false
  if (opts.source === 'focus') return opts.focusVisible === true
  return opts.pointerType === 'mouse' && opts.hoverCapable
}

// Estado compartido minimo: marca de tiempo del ultimo tooltip cerrado.
let lastClosedAt: number | null = null

export function markTooltipClosed(now: number): void {
  lastClosedAt = now
}

export function resetTooltipClock(): void {
  lastClosedAt = null
}

export function getLastTooltipClosedAt(): number | null {
  return lastClosedAt
}

/** Retraso a aplicar: corto si otro tooltip se cerro hace poco, completo si no. */
export function tooltipDelayFor(now: number, closedAt: number | null, delayMs: number = TOOLTIP_DELAY_MS): number {
  if (closedAt === null) return delayMs
  const elapsed = now - closedAt
  if (elapsed >= 0 && elapsed <= TOOLTIP_GRACE_MS) return Math.min(TOOLTIP_SWITCH_DELAY_MS, delayMs)
  return delayMs
}

export interface Rect { left: number; right: number; top: number; bottom: number }

export interface TooltipPosition {
  /** Centro horizontal de la burbuja, relativo a los limites. */
  x: number
  /** Borde del ancla donde se pega la burbuja (debajo del icono o encima), relativo a los limites. */
  y: number
  side: MenuSide
  /** Desplazamiento del conector respecto al centro del panel (el clamp lo separa del icono). */
  arrowX: number
}

/** Posicion contra los limites del widget: abajo del icono por defecto, arriba si no cabe, con clamp horizontal. Pura. */
export function computeTooltipPosition(anchor: Rect, bounds: Rect, opts?: {
  width?: number
  height?: number
  gap?: number
  margin?: number
}): TooltipPosition {
  const width = opts?.width ?? TOOLTIP_MAX_WIDTH_PX
  const height = opts?.height ?? TOOLTIP_EST_HEIGHT_PX
  const gap = opts?.gap ?? TOOLTIP_GAP_PX
  const margin = opts?.margin ?? TOOLTIP_EDGE_MARGIN_PX
  const side = pickMenuSide({
    buttonTop: anchor.top,
    buttonBottom: anchor.bottom,
    boundsTop: bounds.top,
    boundsBottom: bounds.bottom,
    menuHeight: height + gap,
  })
  const centerAbs = (anchor.left + anchor.right) / 2
  const half = width / 2
  const minC = bounds.left + margin + half
  const maxC = bounds.right - margin - half
  // Si el widget es mas estrecho que la burbuja, se centra en los limites
  const clamped = minC > maxC ? (bounds.left + bounds.right) / 2 : Math.min(Math.max(centerAbs, minC), maxC)
  const yAbs = side === 'down' ? anchor.bottom + gap : anchor.top - gap
  return {
    x: clamped - bounds.left,
    y: yAbs - bounds.top,
    side,
    arrowX: centerAbs - clamped,
  }
}

/** Claves de i18n a probar para el tooltip de un app, en orden: staff (agent o admin) prefiere la variante `<id>Staff`. */
export function tipKeysForRole(id: string, role: string | null | undefined): string[] {
  const base = `launcher.tips.${id}`
  return role === 'agent' || role === 'admin' ? [`${base}Staff`, base] : [base]
}
