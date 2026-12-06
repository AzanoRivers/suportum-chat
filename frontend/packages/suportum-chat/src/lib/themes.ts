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

/** Id obsoleto de Crew Dragon: se sigue aceptando en el storage, en los ajustes del proyecto y en la prop `theme`. */
export const LEGACY_THEME_ALIASES: Readonly<Record<string, ThemeId>> = {
  'dark-dragon': THEME_CREW_DRAGON,
}

export type ThemeId = typeof THEME_CREW_DRAGON | typeof THEME_LIGHT_CLEAN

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
}

/** Ids en el orden en que se muestran. */
export const THEME_IDS: readonly ThemeId[] = ['crew-dragon', 'light-clean']

export const DEFAULT_THEME: ThemeId = THEME_CREW_DRAGON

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
