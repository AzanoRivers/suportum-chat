import { useCallback, useRef, useState } from 'react'
import { apiClient, ApiError } from '../lib/api'
import { savePersonalTheme } from '../lib/personalTheme'
import { useTheme } from '../providers/ThemeProvider'
import type { ThemeId } from '../lib/themes'

const PREFERENCES_PATH = '/api/v1/auth/me/preferences'

async function sendAccountTheme(value: ThemeId | null): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    await apiClient.patch<unknown>(PREFERENCES_PATH, { theme: value })
    return { ok: true }
  } catch (err) {
    return { ok: false, code: err instanceof ApiError ? err.code : 'NETWORK_ERROR' }
  }
}

/**
 * Tema personal del usuario de la sesion (cualquier rol). Elegir lo aplica al instante, lo copia a la cache local y lo guarda en la
 * cuenta (`PATCH /auth/me/preferences`), sin boton Guardar. Si el servidor falla, vuelve al tema anterior y `error` trae el codigo (el
 * texto lo resuelve quien lo muestra con i18n). `reset` borra la eleccion personal de la cuenta y de la cache: rige el tema del
 * proyecto. Nunca lanza.
 */
export function usePersonalTheme(): {
  personal: ThemeId | null
  choose: (theme: ThemeId) => void
  reset: () => void
  error: string | null
} {
  const { personalTheme, applyPersonalTheme } = useTheme()
  const [error, setError] = useState<string | null>(null)
  const current = useRef(personalTheme)
  current.current = personalTheme

  const run = useCallback(async (next: ThemeId | null) => {
    if (next === current.current) return
    setError(null)
    const result = await savePersonalTheme(next, current.current, applyPersonalTheme, sendAccountTheme)
    if (!result.ok && result.reverted) setError(result.code)
  }, [applyPersonalTheme])

  const choose = useCallback((theme: ThemeId) => { void run(theme) }, [run])
  const reset = useCallback(() => { void run(null) }, [run])

  return { personal: personalTheme, choose, reset, error }
}
