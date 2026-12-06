import {
  createContext,
  useContext,
  useState,
  type ReactNode,
} from 'react'
import { DEFAULT_THEME, type ThemeId, type ThemeInput } from '../lib/themes'
import { resolveInitialTheme, storeTheme } from '../lib/themeStorage'
import { usePersistence } from './PersistenceContext'

interface ThemeContextValue {
  theme: ThemeId
  /** Acepta tambien el id obsoleto `dark-dragon` (se guarda y se aplica como `crew-dragon`). */
  setTheme: (theme: ThemeInput) => void
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  setTheme: () => {},
})

interface ThemeProviderProps {
  children: ReactNode
  initialTheme?: ThemeInput
}

export function ThemeProvider({ children, initialTheme }: ThemeProviderProps) {
  const persist = usePersistence()
  // La prop manda (el id viejo `dark-dragon` vale como `crew-dragon`); sin prop valida se lee el storage (tambien con el id viejo) y,
  // sin nada valido, el tema por defecto.
  const [theme, setThemeState] = useState<ThemeId>(() => resolveInitialTheme(initialTheme, persist))

  // Solo se escribe cuando el usuario cambia el tema: montar el widget no deja rastro en el storage de la pagina. Se guarda siempre
  // el id actual aunque llegue el obsoleto.
  const setTheme = (next: ThemeInput) => {
    setThemeState(storeTheme(next, persist))
  }

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      <div className={`theme-${theme}`}>{children}</div>
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)
