import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { DEFAULT_THEME, resolveTheme, type ThemeId, type ThemeInput } from '../lib/themes'
import { cacheTheme, readCachedTheme } from '../lib/themeStorage'
import { isThemeReady } from '../lib/themeScope'
import { BRANDING_WAIT_MS, isBrandingReady } from '../lib/buttonLabel'
import { useProjectBrandingPublic } from '../hooks/useProjectBrandingPublic'
import { usePersistence } from './PersistenceContext'

interface ThemeContextValue {
  /** Tema que se aplica: personal, si no el del proyecto, si no la prop del sitio, si no `crew-dragon`. */
  theme: ThemeId
  /** Tema por defecto efectivo (el que se aplicaria sin eleccion personal): proyecto, prop o `crew-dragon`. */
  defaultTheme: ThemeId
  /** Eleccion personal vigente de este usuario (cache local o cuenta), o null si no hay. */
  personalTheme: ThemeId | null
  /** Ya puede pintarse sin saltar al tema del proyecto (hay eleccion personal, o la marca resolvio, o se agoto la espera). */
  ready: boolean
  /**
   * Aplica la eleccion personal en este dispositivo y la copia a la cache local (`suportum:theme`); con `null` la borra. No habla con el
   * servidor: guardar en la cuenta lo hace `usePersonalTheme`, y la lectura de la cuenta al iniciar sesion usa esta misma funcion.
   */
  applyPersonalTheme: (theme: ThemeInput | null) => void
  /** Acepta tambien el id obsoleto `dark-dragon` (se aplica como `crew-dragon`). Igual que `applyPersonalTheme` con un tema. */
  setTheme: (theme: ThemeInput) => void
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  defaultTheme: DEFAULT_THEME,
  personalTheme: null,
  ready: true,
  applyPersonalTheme: () => {},
  setTheme: () => {},
})

interface ThemeProviderProps {
  children: ReactNode
  /** Tema que pide el sitio (capa mas baja, sobre el defecto). */
  initialTheme?: ThemeInput
  /** URL del backend: sin ella no se lee el tema del proyecto (solo cache personal, prop y defecto). */
  apiUrl?: string
}

export function ThemeProvider({ children, initialTheme, apiUrl = '' }: ThemeProviderProps) {
  const persist = usePersistence()
  // Eleccion personal: arranca con la cache local (`suportum:theme`) para pintar sin esperar red, tambien antes de iniciar sesion.
  const [personalTheme, setPersonalTheme] = useState<ThemeId | null>(() => readCachedTheme(persist))
  // Tema global del proyecto: de la marca publica (la misma peticion y cache que el boton, no se pide dos veces).
  const { theme: projectTheme, isLoading } = useProjectBrandingPublic(apiUrl)
  const [waited, setWaited] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), BRANDING_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])

  const theme = resolveTheme({ personal: personalTheme, project: projectTheme, prop: initialTheme })
  const defaultTheme = resolveTheme({ project: projectTheme, prop: initialTheme })
  const ready = isThemeReady(personalTheme !== null, isBrandingReady(isLoading, waited))

  // Solo se escribe la cache cuando el usuario cambia el tema o se carga su preferencia de la cuenta: montar el widget no deja rastro
  // en el storage de la pagina. Se guarda siempre el id actual aunque llegue el obsoleto.
  const applyPersonalTheme = useCallback((next: ThemeInput | null) => {
    setPersonalTheme(cacheTheme(next, persist))
  }, [persist])

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, defaultTheme, personalTheme, ready, applyPersonalTheme, setTheme: applyPersonalTheme }),
    [theme, defaultTheme, personalTheme, ready, applyPersonalTheme],
  )

  return (
    <ThemeContext.Provider value={value}>
      <div className={`theme-${theme}`}>{children}</div>
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)
