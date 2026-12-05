// Color de las notas (f30). Funciones puras, sin React ni stores y sin textos: validacion y normalizacion del hex, conversion
// HSL <-> hex, luminancia y contraste WCAG, el texto claro u oscuro que se lee sobre un color y la geometria del selector
// (circulo cromatico y luminosidad). Nunca lanzan. Contrato: backend/features/29-feature-note-color.md (`#rrggbb` o null).

/** Formato exacto que acepta el servidor: `#` y 6 digitos hex. Nada de nombres de color, `rgb()` ni CSS. */
const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/

export function isValidHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_PATTERN.test(value)
}

/** Hex en minusculas (`#FFAA00` da `#ffaa00`), o null si no es un `#rrggbb` valido (se admiten espacios en los bordes). */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return HEX_PATTERN.test(text) ? text.toLowerCase() : null
}

export interface Rgb {
  r: number
  g: number
  b: number
}

/** Canales 0 a 255 de un hex valido, o null. */
export function hexToRgb(hex: string): Rgb | null {
  const clean = normalizeHex(hex)
  if (clean === null) return null
  return {
    r: parseInt(clean.slice(1, 3), 16),
    g: parseInt(clean.slice(3, 5), 16),
    b: parseInt(clean.slice(5, 7), 16),
  }
}

function channelToHex(value: number): string {
  const n = Math.max(0, Math.min(255, Math.round(Number.isFinite(value) ? value : 0)))
  return n.toString(16).padStart(2, '0')
}

export function rgbToHex({ r, g, b }: Rgb): string {
  return `#${channelToHex(r)}${channelToHex(g)}${channelToHex(b)}`
}

// ── HSL ───────────────────────────────────────────────────────────

export interface Hsl {
  /** 0 a 359.99 */
  h: number
  /** 0 a 100 */
  s: number
  /** 0 a 100 */
  l: number
}

/** Tono en grados normalizado a [0, 360). Un valor no finito vale 0. */
export function clampHue(h: number): number {
  if (!Number.isFinite(h)) return 0
  return ((h % 360) + 360) % 360
}

function clampPercent(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0
}

/** HSL (h en grados, s y l en 0 a 100) a hex `#rrggbb` en minusculas. */
export function hslToHex(h: number, s: number, l: number): string {
  const hue = clampHue(h)
  const sat = clampPercent(s) / 100
  const light = clampPercent(l) / 100
  const k = (n: number) => (n + hue / 30) % 12
  const a = sat * Math.min(light, 1 - light)
  const f = (n: number) => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return rgbToHex({ r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 })
}

/** Hex valido a HSL, o null. */
export function hexToHsl(hex: string): Hsl | null {
  const rgb = hexToRgb(hex)
  if (rgb === null) return null
  const r = rgb.r / 255
  const g = rgb.g / 255
  const b = rgb.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l: l * 100 }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h: number
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return { h: clampHue(h * 60), s: s * 100, l: l * 100 }
}

// ── Luminancia y contraste (WCAG 2.x) ──────────────────────────────

function linear(channel: number): number {
  const c = channel / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** Luminancia relativa 0 (negro) a 1 (blanco). Un hex invalido se trata como negro. */
export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex)
  if (rgb === null) return 0
  return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b)
}

/** Relacion de contraste WCAG entre dos colores, de 1 a 21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

/** Minimo de contraste WCAG AA para texto normal. */
export const WCAG_AA_NORMAL = 4.5

export const INK_LIGHT = '#ffffff'
export const INK_DARK = '#000000'

/**
 * Texto que se lee sobre un color: blanco o negro, el de mayor contraste. Con esos dos extremos el mejor siempre supera 4.5
 * (el peor caso ronda 4.58), asi que cumple AA para cualquier fondo. Un hex invalido da texto claro.
 */
export function textOnColor(hex: string): typeof INK_LIGHT | typeof INK_DARK {
  if (normalizeHex(hex) === null) return INK_LIGHT
  return contrastRatio(hex, INK_DARK) >= contrastRatio(hex, INK_LIGHT) ? INK_DARK : INK_LIGHT
}

// ── Color de la nota sobre la superficie del tema ──────────────────

export type NoteTheme = 'dark-dragon' | 'light-clean'

/** Cuanto del color de la nota entra en el fondo suave de la tarjeta (el CSS lo recibe como --note-tint). */
export const NOTE_TINT_PERCENT = 30

/**
 * `--color-bg-surface` de cada tema (styles/tokens.css y styles/themes/light-clean.css). El fondo de la tarjeta es el color de la
 * nota mezclado con esta superficie, asi que el texto se calcula sobre esa mezcla y no sobre el color puro. Una prueba compara
 * estos valores con los tokens para que no se desfasen.
 */
export const NOTE_SURFACE: Readonly<Record<NoteTheme, string>> = {
  'dark-dragon': '#0a1e72',
  'light-clean': '#ffffff',
}

/** Mezcla `fg` sobre `bg` con la fraccion de `fg` (0 a 1), como `color-mix(in srgb, fg X%, bg)`. Hex invalido: devuelve `bg`. */
export function blendHex(fg: string, bg: string, fraction: number): string {
  const a = hexToRgb(fg)
  const b = hexToRgb(bg)
  if (a === null || b === null) return bg
  const t = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0))
  return rgbToHex({ r: a.r * t + b.r * (1 - t), g: a.g * t + b.g * (1 - t), b: a.b * t + b.b * (1 - t) })
}

/** Fondo suave real de la tarjeta (el color de la nota sobre la superficie del tema). */
export function noteBackground(hex: string, theme: NoteTheme): string {
  return blendHex(hex, NOTE_SURFACE[theme], NOTE_TINT_PERCENT / 100)
}

/** Texto (claro u oscuro, AA garantizado) sobre el fondo suave de la nota en ese tema. */
export function noteInk(hex: string, theme: NoteTheme): string {
  return textOnColor(noteBackground(hex, theme))
}

/**
 * Custom properties que publica una nota con color (la unica excepcion permitida de `style`): el color, el texto y la mezcla.
 * Null si la nota no tiene color valido: conserva el estilo actual.
 */
export function noteColorVars(color: string | null, theme: NoteTheme): Record<string, string> | null {
  const hex = normalizeHex(color)
  if (hex === null) return null
  return { '--note-color': hex, '--note-ink': noteInk(hex, theme), '--note-tint': `${NOTE_TINT_PERCENT}%` }
}

// ── Selector: circulo cromatico y luminosidad ──────────────────────

/** Saturacion fija alta de la rueda. */
export const WHEEL_SATURATION = 90
/** Rango de luminosidad que ofrece el control (sin llegar a negro ni blanco puros: ahi el color se pierde). */
export const LIGHTNESS_MIN = 15
export const LIGHTNESS_MAX = 85
export const DEFAULT_LIGHTNESS = 55
/** Saltos del teclado: tono en grados, luminosidad en puntos. Con Mayus se multiplican por SHIFT_FACTOR. */
export const HUE_STEP = 5
export const LIGHTNESS_STEP = 2
export const SHIFT_FACTOR = 6

/** Los ~8 colores rapidos (ids para el nombre accesible en i18n: notes.color.names.<id>). */
export const QUICK_COLORS: ReadonlyArray<{ id: string; hex: string }> = [
  { id: 'red', hex: '#ef4444' },
  { id: 'orange', hex: '#f97316' },
  { id: 'yellow', hex: '#facc15' },
  { id: 'green', hex: '#22c55e' },
  { id: 'teal', hex: '#14b8a6' },
  { id: 'blue', hex: '#3b82f6' },
  { id: 'purple', hex: '#a855f7' },
  { id: 'pink', hex: '#ec4899' },
]

/**
 * Tono (0 desde arriba, creciendo en sentido horario) del punto (dx, dy) respecto al centro del circulo, en pixeles de pantalla
 * (y crece hacia abajo). El centro exacto da 0.
 */
export function pointerToHue(dx: number, dy: number): number {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return 0
  return clampHue((Math.atan2(dx, -dy) * 180) / Math.PI)
}

/** Posicion (en porcentaje de 0 a 100 del lado) del indicador de un tono sobre el anillo de radio `radius` (0 a 50). */
export function hueToPoint(h: number, radius: number): { x: number; y: number } {
  const rad = (clampHue(h) * Math.PI) / 180
  return { x: 50 + radius * Math.sin(rad), y: 50 - radius * Math.cos(rad) }
}

export function clampLightness(l: number): number {
  if (!Number.isFinite(l)) return DEFAULT_LIGHTNESS
  return Math.max(LIGHTNESS_MIN, Math.min(LIGHTNESS_MAX, l))
}

/** Posicion del puntero sobre la barra (0 a 1) a luminosidad. */
export function ratioToLightness(ratio: number): number {
  const r = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0
  return clampLightness(LIGHTNESS_MIN + r * (LIGHTNESS_MAX - LIGHTNESS_MIN))
}

/** Luminosidad a posicion en la barra (0 a 1). */
export function lightnessToRatio(l: number): number {
  return (clampLightness(l) - LIGHTNESS_MIN) / (LIGHTNESS_MAX - LIGHTNESS_MIN)
}

/** Estado del selector: tono y luminosidad. La saturacion es fija. */
export interface PickerState {
  h: number
  l: number
}

export const DEFAULT_PICKER: PickerState = { h: 210, l: DEFAULT_LIGHTNESS }

/** Estado del selector que corresponde a un hex (o el de partida si no hay color). */
export function pickerFromHex(hex: string | null): PickerState {
  const hsl = hex === null ? null : hexToHsl(hex)
  if (hsl === null) return DEFAULT_PICKER
  // Un gris (sin tono) conserva el tono de partida: asi la rueda no salta a rojo.
  return { h: hsl.s < 1 ? DEFAULT_PICKER.h : hsl.h, l: clampLightness(hsl.l) }
}

export function pickerToHex({ h, l }: PickerState): string {
  return hslToHex(h, WHEEL_SATURATION, clampLightness(l))
}

export type PickerTarget = 'hue' | 'lightness'

/** Efecto de una tecla sobre el selector: nuevo estado, o null si la tecla no aplica a ese control. */
export function pickerKey(state: PickerState, target: PickerTarget, key: string, shift: boolean): PickerState | null {
  const factor = shift ? SHIFT_FACTOR : 1
  if (target === 'hue') {
    if (key === 'ArrowRight' || key === 'ArrowUp') return { ...state, h: clampHue(state.h + HUE_STEP * factor) }
    if (key === 'ArrowLeft' || key === 'ArrowDown') return { ...state, h: clampHue(state.h - HUE_STEP * factor) }
    if (key === 'PageUp') return { ...state, h: clampHue(state.h + 30) }
    if (key === 'PageDown') return { ...state, h: clampHue(state.h - 30) }
    if (key === 'Home') return { ...state, h: 0 }
    return null
  }
  if (key === 'ArrowRight' || key === 'ArrowUp') return { ...state, l: clampLightness(state.l + LIGHTNESS_STEP * factor) }
  if (key === 'ArrowLeft' || key === 'ArrowDown') return { ...state, l: clampLightness(state.l - LIGHTNESS_STEP * factor) }
  if (key === 'PageUp') return { ...state, l: clampLightness(state.l + 10) }
  if (key === 'PageDown') return { ...state, l: clampLightness(state.l - 10) }
  if (key === 'Home') return { ...state, l: LIGHTNESS_MIN }
  if (key === 'End') return { ...state, l: LIGHTNESS_MAX }
  return null
}
