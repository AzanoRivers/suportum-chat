import { createContext, useContext, useState, type ReactNode } from 'react'
import { en } from './en'
import { es } from './es'
import { LEGACY_KEYS, STORAGE_KEYS, readStorageMigrating, writeStorage } from '../lib/safeStorage'
import { usePersistence } from '../providers/PersistenceContext'
import { useRoleNamesStore } from '../store/roleNamesStore'
import { fillRoleTokens, localizedNames } from '../lib/roleNames'

export type Locale = 'en' | 'es'

type Translations = typeof en

const LOCALES: Record<Locale, Translations> = { en, es }

export function detectBrowserLocale(): Locale {
  if (typeof navigator === 'undefined') return 'en'
  const languages = navigator.languages && navigator.languages.length > 0
    ? navigator.languages
    : [navigator.language]
  const hasSpanish = languages.some((lang) => lang?.toLowerCase().startsWith('es'))
  return hasSpanish ? 'es' : 'en'
}

function resolve(obj: Record<string, unknown>, path: string): string {
  const keys = path.split('.')
  let result: unknown = obj
  for (const key of keys) {
    if (result && typeof result === 'object') {
      result = (result as Record<string, unknown>)[key]
    } else {
      return path
    }
  }
  return typeof result === 'string' ? result : path
}

/**
 * Texto por defecto de una clave en un idioma concreto, sin importar el idioma activo (los marcadores de rol no se rellenan).
 * La pantalla de Roles lo usa para mostrar el nombre por defecto de cada idioma. Una clave inexistente devuelve la clave.
 */
export function translateIn(locale: Locale, key: string): string {
  return resolve(LOCALES[locale] as unknown as Record<string, unknown>, key)
}

interface I18nContextValue {
  locale: Locale
  setLocale: (locale: Locale) => void
  t: (key: string) => string
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  setLocale: () => {},
  t: (key) => key,
})

interface I18nProviderProps {
  children: ReactNode
  initialLocale?: Locale
}

export function I18nProvider({ children, initialLocale }: I18nProviderProps) {
  const persist = usePersistence()
  const [locale, setLocaleState] = useState<Locale>(() => {
    if (initialLocale) return initialLocale
    const stored = readStorageMigrating(STORAGE_KEYS.locale, LEGACY_KEYS.locale, persist)
    if (stored.ok && (stored.value === 'en' || stored.value === 'es')) return stored.value
    return detectBrowserLocale()
  })

  // Solo se escribe cuando el usuario cambia el idioma: montar el widget no deja rastro en el storage de la pagina.
  const setLocale = (next: Locale) => {
    setLocaleState(next)
    writeStorage(STORAGE_KEYS.locale, next, persist)
  }

  // Los nombres de rol personalizados del proyecto (f34, por idioma en f39): las frases con marcadores `{role.client}` salen con
  // los del idioma activo. Al cambiar los nombres o el idioma el proveedor se vuelve a pintar y todo consumidor de `t` con el.
  const roleNames = useRoleNamesStore((s) => s.names)
  const local = localizedNames(roleNames, locale)
  const raw = (key: string): string => resolve(LOCALES[locale] as unknown as Record<string, unknown>, key)
  const t = (key: string): string => fillRoleTokens(raw(key), local, raw)

  return (
    <I18nContext.Provider value={{ locale, setLocale, t }}>
      {children}
    </I18nContext.Provider>
  )
}

export const useI18n = () => useContext(I18nContext)

export { en, es }
