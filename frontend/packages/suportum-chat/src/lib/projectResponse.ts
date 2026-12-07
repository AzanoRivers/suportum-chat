// Lectura defensiva de la respuesta de `GET/PATCH /api/v1/projects/me`. El backend devuelve el proyecto PLANO (id, name,
// api_key, settings, enforce_domain...), pero antes el cliente esperaba `{ project: {...} }`: leer `res.project` daba
// `undefined`, el proyecto nunca cargaba y la clave del widget no se veia. Aqui se aceptan las dos formas.
// Ninguna funcion lanza. Logica pura, sin textos.

export type { ThemeId, ThemeInput } from './themes'
import type { ThemeInput } from './themes'
import type { HomeTitle } from './homeTitle'
import type { ButtonStyle } from './buttonStyles'
export type Position = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'

export interface ProjectSettings {
  /** Id actual o el obsoleto `dark-dragon` (los proyectos viejos lo conservan: se lee con `normalizeTheme`). */
  theme?: ThemeInput
  position?: Position
  button_label?: string
  /** Estilo por defecto del boton de chat (f47). Ausente = `beacon`. */
  button_style?: ButtonStyle
  /** Titulo del inicio por idioma (`null` en un idioma = texto por defecto). */
  home_title?: HomeTitle | null
  language?: string
  logo_url?: string | null
}

export interface Project {
  id: string
  name: string
  api_key: string
  /** Validar el dominio del sitio al conectar el chat. Activo por defecto (ausente = activo). */
  enforce_domain?: boolean
  settings: ProjectSettings
  created_at?: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/**
 * Devuelve el proyecto de la respuesta (plana o envuelta en `project`), o null si no trae un `id` y un `api_key` validos.
 * `settings` ausente o raro queda como objeto vacio.
 */
export function parseProjectResponse(data: unknown): Project | null {
  const root = asRecord(data)
  if (!root) return null
  const record = asRecord(root.project) ?? root
  const id = typeof record.id === 'string' ? record.id : ''
  const apiKey = typeof record.api_key === 'string' ? record.api_key : ''
  if (id === '' || apiKey === '') return null
  const settings = asRecord(record.settings) ?? {}
  const project: Project = {
    id,
    name: typeof record.name === 'string' ? record.name : '',
    api_key: apiKey,
    settings: settings as ProjectSettings,
  }
  if (typeof record.enforce_domain === 'boolean') project.enforce_domain = record.enforce_domain
  if (typeof record.created_at === 'string') project.created_at = record.created_at
  return project
}
