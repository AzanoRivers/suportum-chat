// Registro de temas (f35): fuente unica de los ids, las etiquetas, el esquema de color y los colores de vista previa.
// Agregar un tema = 1 archivo `styles/themes/<id>.css`, 1 import en `styles/globals.css`, 1 entrada aqui y 1 etiqueta en i18n
// (`settings.themes.<id>`). Funciones puras, sin React ni textos, que nunca lanzan.

export interface ThemeDefinition {
  id: string
  /** Clave i18n de la etiqueta visible del tema. */
  labelKey: string
  /** Esquema de color nativo (controles del navegador): debe coincidir con el `color-scheme` de su archivo CSS. */
  colorScheme: 'dark' | 'light'
  /** Colores de la vista previa (ThemeCard). Son los reales del tema: fondo, superficie, acento y texto. */
  preview: { bg: string; surface: string; accent: string; text: string }
  /**
   * `--color-bg-surface` del tema. El fondo de una nota es su color mezclado con esta superficie (lib/noteColor.ts); una prueba
   * la compara con el token del archivo CSS para que no se desfasen.
   */
  noteSurface: string
}

/** Tema actual (antes `dark-dragon`). */
export const THEME_CREW_DRAGON = 'crew-dragon'
export const THEME_LIGHT_CLEAN = 'light-clean'
// f42: temas portados de CartumCMS.
export const THEME_DARK = 'dark'
export const THEME_CYBER_SOFT = 'cyber-soft'
export const THEME_DUSK = 'dusk'
export const THEME_MATRIX = 'matrix'
export const THEME_CYBER_HUMAN = 'cyber-human'
export const THEME_STRANGER_THINGS = 'stranger-things'
export const THEME_LIGHT = 'light'
export const THEME_LE_ART = 'le-art'

/** Id obsoleto de Crew Dragon: se sigue aceptando en el storage, en los ajustes del proyecto y en la prop `theme`. */
export const LEGACY_THEME_ALIASES: Readonly<Record<string, ThemeId>> = {
  'dark-dragon': THEME_CREW_DRAGON,
}

export type ThemeId =
  | typeof THEME_CREW_DRAGON
  | typeof THEME_LIGHT_CLEAN
  | typeof THEME_DARK
  | typeof THEME_CYBER_SOFT
  | typeof THEME_DUSK
  | typeof THEME_MATRIX
  | typeof THEME_CYBER_HUMAN
  | typeof THEME_STRANGER_THINGS
  | typeof THEME_LIGHT
  | typeof THEME_LE_ART

/** Lo que puede llegar de fuera: un id actual o el id obsoleto (marcado como obsoleto en README y CHANGELOG). */
export type ThemeInput = ThemeId | 'dark-dragon'

export const THEMES: Readonly<Record<ThemeId, ThemeDefinition>> = {
  'crew-dragon': {
    id: 'crew-dragon',
    labelKey: 'settings.themes.crew-dragon',
    colorScheme: 'dark',
    preview: { bg: '#030B3A', surface: '#0A1E72', accent: '#4FC3FF', text: '#ffffff' },
    noteSurface: '#0a1e72',
  },
  'light-clean': {
    id: 'light-clean',
    labelKey: 'settings.themes.light-clean',
    colorScheme: 'light',
    preview: { bg: '#f8f8fc', surface: '#ffffff', accent: '#0066cc', text: '#1a1a2e' },
    noteSurface: '#ffffff',
  },
  'dark': {
    id: 'dark',
    labelKey: 'settings.themes.dark',
    colorScheme: 'dark',
    preview: { bg: '#21212c', surface: '#2c2c3a', accent: '#6366f1', text: '#e2e8f0' },
    noteSurface: '#2c2c3a',
  },
  'cyber-soft': {
    id: 'cyber-soft',
    labelKey: 'settings.themes.cyber-soft',
    colorScheme: 'dark',
    preview: { bg: '#212936', surface: '#2b3346', accent: '#818cf8', text: '#c9d1d9' },
    noteSurface: '#2b3346',
  },
  'dusk': {
    id: 'dusk',
    labelKey: 'settings.themes.dusk',
    colorScheme: 'dark',
    preview: { bg: '#1f2d42', surface: '#273652', accent: '#818cf8', text: '#dce8f5' },
    noteSurface: '#273652',
  },
  'matrix': {
    id: 'matrix',
    labelKey: 'settings.themes.matrix',
    colorScheme: 'dark',
    preview: { bg: '#1a321a', surface: '#244224', accent: '#00c41e', text: '#e0fce0' },
    noteSurface: '#244224',
  },
  'cyber-human': {
    id: 'cyber-human',
    labelKey: 'settings.themes.cyber-human',
    colorScheme: 'dark',
    preview: { bg: '#251740', surface: '#2e1c54', accent: '#e040fb', text: '#f0e6ff' },
    noteSurface: '#2e1c54',
  },
  'stranger-things': {
    id: 'stranger-things',
    labelKey: 'settings.themes.stranger-things',
    colorScheme: 'dark',
    preview: { bg: '#211b3c', surface: '#29234d', accent: '#e84820', text: '#f0ead8' },
    noteSurface: '#29234d',
  },
  'light': {
    id: 'light',
    labelKey: 'settings.themes.light',
    colorScheme: 'light',
    preview: { bg: '#f8fafc', surface: '#ffffff', accent: '#6366f1', text: '#0f172a' },
    noteSurface: '#ffffff',
  },
  'le-art': {
    id: 'le-art',
    labelKey: 'settings.themes.le-art',
    colorScheme: 'light',
    preview: { bg: '#f6f1fb', surface: '#fdfbff', accent: '#a855f7', text: '#2a1f3d' },
    noteSurface: '#fdfbff',
  },
}

/** Ids en el orden en que se muestran. */
export const THEME_IDS: readonly ThemeId[] = [
  'crew-dragon',
  'light-clean',
  'dark',
  'cyber-soft',
  'dusk',
  'matrix',
  'cyber-human',
  'stranger-things',
  'light',
  'le-art',
]

export const DEFAULT_THEME: ThemeId = THEME_CREW_DRAGON

/**
 * Es el tema por defecto EFECTIVO para quien mira (f46): su tarjeta del selector lleva la insignia de verificado (f43). Sin segundo
 * argumento es `DEFAULT_THEME`; con el tema por defecto efectivo (el del proyecto, o el de la prop, o `DEFAULT_THEME`) marca ese.
 */
export function isDefaultTheme(id: ThemeId, effectiveDefault: ThemeId = DEFAULT_THEME): boolean {
  return id === effectiveDefault
}

/** Es un id actual del registro (no acepta el alias obsoleto: para eso esta `normalizeTheme`). */
export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value)
}

/**
 * Id actual de cualquier valor externo (storage, ajuste del proyecto, prop `theme`). El alias obsoleto `dark-dragon` da
 * `crew-dragon`; un id actual se devuelve igual; lo desconocido, nulo o de otro tipo cae al tema por defecto.
 */
export function normalizeTheme(value: unknown): ThemeId {
  if (typeof value !== 'string') return DEFAULT_THEME
  const text = value.trim()
  if (isThemeId(text)) return text
  const alias = Object.prototype.hasOwnProperty.call(LEGACY_THEME_ALIASES, text) ? LEGACY_THEME_ALIASES[text] : undefined
  return alias ?? DEFAULT_THEME
}

/** Como `normalizeTheme` pero devuelve null si el valor no es un tema reconocible (para decidir si hay algo que aplicar). */
export function parseTheme(value: unknown): ThemeId | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (isThemeId(text)) return text
  return Object.prototype.hasOwnProperty.call(LEGACY_THEME_ALIASES, text) ? LEGACY_THEME_ALIASES[text] : null
}

/** Capas del tema que se aplica (f46). Cada una puede venir vacia, invalida o de otro tipo: cuenta como "no hay". */
export interface ThemeLayers {
  /** Eleccion personal de la cuenta (o su cache local). */
  personal?: unknown
  /** Tema global del proyecto (`theme` de `GET /setup/branding`). */
  project?: unknown
  /** Prop `theme` del sitio. */
  prop?: unknown
}

/**
 * Tema que se aplica, de mayor a menor: 1) personal, 2) proyecto, 3) prop del sitio, 4) `DEFAULT_THEME`. El id obsoleto `dark-dragon`
 * vale como `crew-dragon` en cualquier capa. Pura, nunca lanza.
 */
export function resolveTheme(layers: ThemeLayers | null = {}): ThemeId {
  const l = layers ?? {}
  return parseTheme(l.personal) ?? parseTheme(l.project) ?? parseTheme(l.prop) ?? DEFAULT_THEME
}
