import {
  createContext,
  useContext,
  useState,
  type ReactNode,
} from 'react'
import { LEGACY_KEYS, STORAGE_KEYS, readStorageMigrating, writeStorage } from '../lib/safeStorage'
import { usePersistence } from './PersistenceContext'

type Theme = 'dark-dragon' | 'light-clean'

const DEFAULT_THEME: Theme = 'dark-dragon'

interface ThemeContextValue {
  theme: Theme
  setTheme: (theme: Theme) => void
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  setTheme: () => {},
})

interface ThemeProviderProps {
  children: ReactNode
  initialTheme?: Theme
}

export function ThemeProvider({ children, initialTheme }: ThemeProviderProps) {
  const persist = usePersistence()
  const [theme, setThemeState] = useState<Theme>(() => {
    if (initialTheme) return initialTheme
    const stored = readStorageMigrating(STORAGE_KEYS.theme, LEGACY_KEYS.theme, persist)
    if (stored.ok && (stored.value === 'dark-dragon' || stored.value === 'light-clean')) return stored.value
    return DEFAULT_THEME
  })

  // Solo se escribe cuando el usuario cambia el tema: montar el widget no deja rastro en el storage de la pagina.
  const setTheme = (next: Theme) => {
    setThemeState(next)
    writeStorage(STORAGE_KEYS.theme, next, persist)
  }

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      <div className={`theme-${theme}`}>{children}</div>
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)
